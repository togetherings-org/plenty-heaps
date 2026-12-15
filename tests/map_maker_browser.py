"""
Uses the map maker in a browser, on a copy of the game (your maps are never changed):
paints a flipped tile, puts down a prop, adds a layer shown only in the rain and a tide, adds an interior to the
village with the dialog, saves, then plays the new room and walks out of its door back to the
village, and plays the village (with its new tide) with the WebGL and the Canvas renderers.

    pip install playwright && python -m playwright install chromium
    python tests/map_maker_browser.py [screenshots-folder]
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = shutil.ignore_patterns(".git", "art-src", "node_modules", "dist", "_site", "screenshots", "kolibri-screenshots")


def main():
    shots = sys.argv[1] if len(sys.argv) > 1 else None
    if shots:
        os.makedirs(shots, exist_ok=True)
    work = tempfile.mkdtemp(prefix="map-maker-test-")
    root = os.path.join(work, "game")
    shutil.copytree(HERE, root, ignore=SKIP)
    port = 8391
    server = subprocess.Popen([sys.executable, "-u", os.path.join(root, "tools", "map_maker.py"), "--no-browser",
                               "--port", str(port)], stdout=subprocess.PIPE, universal_newlines=True)
    server.stdout.readline()
    base = "http://127.0.0.1:%d/" % port
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1400, "height": 860})
            page.on("pageerror", lambda e: errors.append("map maker: %s" % e))
            page.on("console", lambda m: m.type == "error" and errors.append("map maker console: " + m.text))
            page.goto(base)
            page.wait_for_function("window.mapMaker && window.mapMaker.current === 'farm'")
            assert "No problems found" in page.locator("#problems").inner_text()

            # Paint a rock, flipped left-right (X), on the Details layer
            page.keyboard.press("2")             # the Details layer
            idx, cols = page.evaluate("[mapMaker.project.tiles.names.rock, mapMaker.project.tiles.columns]")
            box = page.locator("#palette").bounding_box()
            z = (box["width"] - 2) / (cols * 16)      # the palette is scaled to fit its panel (inside a 1px border)

            def tile_at(i):
                # Where the palette shows a tile (it's grouped by category: paletteLayout), scrolled into view
                x, y = page.evaluate("""i => { const p = paletteLayout().pos[i], c = document.getElementById('palette');
                  c.parentElement.scrollTop = Math.max(0, p[1] * 32 * c.clientHeight / c.height - 60); return p; }""", i)
                b = page.locator("#palette").bounding_box()
                return b["x"] + 1 + (x + 0.5) * 16 * z, b["y"] + 1 + (y + 0.5) * 16 * z
            page.mouse.click(*tile_at(idx))
            page.keyboard.press("x")
            view = page.locator("#view").bounding_box()
            page.mouse.click(view["x"] + view["width"] / 2 + 64, view["y"] + view["height"] / 2)
            assert page.locator("#status").inner_text().startswith("Not saved yet") or "flipped" in page.locator("#status").inner_text()

            # A layer shown only in the rain, with a sand puddle on it
            page.click("#layers >> text=New…")
            page.locator("#dialog input").nth(0).fill("puddles")
            page.locator("#dialog input").nth(1).fill("rain")
            page.locator("#dialog button[value=ok]").click()
            page.wait_for_function("document.querySelector('#layers select').value === 'puddles'")
            page.wait_for_timeout(200)     # the header may have changed size: measure again
            sand, = page.evaluate("[mapMaker.project.tiles.names.sand]")
            box, view = page.locator("#palette").bounding_box(), page.locator("#view").bounding_box()
            page.mouse.click(*tile_at(sand))
            page.mouse.click(view["x"] + view["width"] / 2 + 32, view["y"] + view["height"] / 2 + 32)
            page.wait_for_function("mapMaker.project.maps.farm.layers.some(l => l.name === 'puddles' && l.data.indexOf(%d) !== -1)" % (sand + 1), timeout=5000)
            # The palette follows the mouse all the way down (a tile near the end of the list)
            last = page.evaluate("mapMaker.project.tiles.names.heap_wet_right")
            page.locator("#palette").scroll_into_view_if_needed()
            box = page.locator("#palette").bounding_box()
            page.mouse.click(*tile_at(last))
            assert page.evaluate("mapMaker.brush.layers.current[0]") == last, "the palette picked the tile under the mouse"

            # The map follows the mouse all the way down, even after the toolbars changed height
            v = page.evaluate("[mapMaker.view.ox, mapMaker.view.oy, mapMaker.view.zoom * 16]")
            view = page.locator("#view").bounding_box()
            far = int((view["height"] - v[1]) / v[2]) - 1
            page.mouse.move(view["x"] + v[0] + 3.5 * v[2], view["y"] + v[1] + (far + 0.5) * v[2])
            page.wait_for_timeout(100)
            drawn = page.evaluate("document.getElementById('view').height / devicePixelRatio")
            assert abs(drawn - view["height"]) < 1, "the canvas is as tall as it's shown (%s, %s)" % (drawn, view["height"])
            assert ("farm 3, %d " % far) in page.locator("#where").inner_text() + " ", page.locator("#where").inner_text()

            # Edges: a wall along the bottom of square (12, 18), a one-way edge on the right of (14, 18)
            page.keyboard.press("w")
            v = page.evaluate("[mapMaker.view.ox, mapMaker.view.oy, mapMaker.view.zoom * 16]")
            view = page.locator("#view").bounding_box()
            page.mouse.click(view["x"] + v[0] + 12.5 * v[2], view["y"] + v[1] + 18.92 * v[2])
            page.keyboard.down("Shift")
            page.mouse.click(view["x"] + v[0] + 14.92 * v[2], view["y"] + v[1] + 18.5 * v[2])
            page.keyboard.up("Shift")
            edges = page.evaluate("""() => { const m = mapMaker.project.maps.farm, l = m.layers.find(l => l.name === 'edges');
              return [l.data[19 * m.width + 12] - mapMaker.project.edgesFirstgid, l.data[18 * m.width + 15] - mapMaker.project.edgesFirstgid]; }""")
            assert edges == [1, 4 * 2], edges
            # Props: choose the mango tree in the prop list, put it down with the Props tool (its
            # bottom middle under the mouse, in half squares), Shift+click puts a second one on top,
            # Alt+click removes it, X flips the chosen one
            page.keyboard.press("p")
            page.locator("#prop-list button", has_text="mango").click()
            assert page.evaluate("[tool, chosenPropName]") == ["props", "mango"]
            page.mouse.click(view["x"] + v[0] + 3.7 * v[2], view["y"] + v[1] + 5.7 * v[2])
            got = page.evaluate("placedProps(mapMaker.project.maps.farm).map(o => [o.name, o.x, o.y])")
            assert got == [["mango", 32, 32]], got
            page.keyboard.down("Shift")
            page.mouse.click(view["x"] + v[0] + 3.7 * v[2], view["y"] + v[1] + 5.7 * v[2])
            page.keyboard.up("Shift")
            assert page.evaluate("placedProps(mapMaker.project.maps.farm).length") == 2
            page.keyboard.down("Alt")
            page.mouse.click(view["x"] + v[0] + 3.7 * v[2], view["y"] + v[1] + 5.7 * v[2])
            page.keyboard.up("Alt")
            assert page.evaluate("placedProps(mapMaker.project.maps.farm).length") == 1
            page.mouse.click(view["x"] + v[0] + 3.7 * v[2], view["y"] + v[1] + 5.7 * v[2])
            page.keyboard.press("x")
            page.keyboard.press("]")
            got = page.evaluate("[prop(chosenProp, 'flip', false), prop(chosenProp, 'nudge', 0), propBlocked(mapMaker.project.maps.farm).has('3,5')]")
            assert got == [True, 1, True], got
            # Right-click lists it
            page.mouse.click(view["x"] + v[0] + 3.7 * v[2], view["y"] + v[1] + 5.7 * v[2], button="right")
            assert "mango" in page.locator("#here-menu").inner_text()
            page.keyboard.press("Escape")

            # Objects in half-square steps
            page.keyboard.press("o")
            page.mouse.click(view["x"] + v[0] + 2.6 * v[2], view["y"] + v[1] + 14.2 * v[2])
            o = page.evaluate("(() => { const o = objects(mapMaker.project.maps.farm).slice(-1)[0]; return [o.type, o.x, o.y]; })()")
            assert o[1:] == [2.5 * 16, 14 * 16], o
            page.evaluate("objects(mapMaker.project.maps.farm).pop(); requestDraw()")

            # A new spawn keeps the name typed for it, even when the map is clicked straight after
            page.keyboard.press("o")
            page.mouse.click(view["x"] + v[0] + 10.5 * v[2], view["y"] + v[1] + 10.5 * v[2])
            page.locator("#inspector input").first.fill("meadow")
            page.mouse.click(view["x"] + v[0] + 6.5 * v[2], view["y"] + v[1] + 12.5 * v[2])
            names = page.evaluate("objects(mapMaker.project.maps.farm).map(o => o.name)")
            assert "meadow" in names, names
            # Right-click (with any tool) shows what's there: the tiles on each layer and the objects,
            # and choosing an object from it picks it
            page.keyboard.press("b")
            page.mouse.click(view["x"] + v[0] + 10.5 * v[2], view["y"] + v[1] + 10.5 * v[2], button="right")
            menu = page.locator("#here-menu")
            assert "Ground" in menu.inner_text() and "spawn meadow" in menu.inner_text(), menu.inner_text()
            menu.locator(".here-item", has_text="spawn meadow").click()
            assert page.evaluate("chosenObject && chosenObject.name") == "meadow"
            assert page.locator("#here-menu").count() == 0

            # The farm's exit is only taken walking right (played below)
            page.evaluate("""() => { const w = objects(mapMaker.project.maps.farm).find(o => o.name === 'exit_village'); setProp(w, 'direction', 'right'); }""")
            if shots:
                page.screenshot(path=os.path.join(shots, "map-maker-1.png"))

            # The village gets a sea and a tide: ocean on the bottom rows, tide heights above them
            page.locator(".maps li", has_text="village").click()
            page.evaluate("""() => {
              const P = mapMaker.project, m = P.maps.village, w = m.width, h = m.height;
              const ground = m.layers.find(l => l.name === 'ground'), ocean = P.tiles.names.ocean + 1;
              for (let y = h - 3; y < h; y++) for (let x = 0; x < w; x++) ground.data[y * w + x] = ocean;
            }""")
            page.keyboard.press("h")
            page.evaluate("""() => {
              const P = mapMaker.project, m = P.maps.village, w = m.width, h = m.height;
              const tide = { name: 'tide', type: 'tilelayer', data: new Array(w * h).fill(0) };
              for (let x = 0; x < w; x++) { tide.data[(h - 4) * w + x] = P.tideFirstgid + 1; tide.data[(h - 5) * w + x] = P.tideFirstgid + 3; }
              m.layers.push(tide);
            }""")
            page.keyboard.press("v")
            page.evaluate("mapMaker.setPreview('tide', 4)")
            if shots:
                page.screenshot(path=os.path.join(shots, "map-maker-1-tide.png"))
            page.keyboard.press("v")

            # The Looks page draws every look with the game's own recolouring
            looks = browser.new_page(viewport={"width": 1400, "height": 860})
            looks.on("pageerror", lambda e: errors.append("looks: %s" % e))
            looks.goto(base + "tools/map-maker/looks.html")
            looks.wait_for_function("window.looks", timeout=10000)
            assert looks.locator("#skins figure").count() == 8, "a figure per skin tone"
            assert looks.locator("#bodies figure").count() == 6, "men, women, small children, children, teenagers"
            assert looks.locator("#outfits figure").count() == 4, "Traditional and Modern for each body"
            # A woman in a gara dress and boots: the sheet has the dress colour on the body, the boots on the feet
            got = looks.evaluate("""(() => {
              looks.look = { body: 'f', skin: 's3', hair: 'bun', hairColor: 'black', face: 'blush', top: 'gara_dress', topColor: 'plum',
                             shoes: 'boots', shoesColor: 'gold' };
              const c = looks.sheet(looks.look).getContext('2d'), px = (x, y) => Array.from(c.getImageData(x, y, 1, 1).data.slice(0, 3));
              const A = FarmSim.Appearance;
              const feet = [];
              for (let x = 0; x < 16; x++) for (let y = 27; y < 32; y++) feet.push(String(px(x, y)));
              return [String(px(16 + 4, 23 - 1)), A.clothColors.get('plum').ramps[0].concat(A.clothColors.get('plum').ramps[1]).map(String),
                      A.smallColors.get('gold').ramps[0].some(c => feet.indexOf(String(c)) >= 0)];
            })()""")
            assert got[0] in got[1] and got[2], got
            # Editing a colour: the look follows; renaming it renames it in the looks
            looks.locator("#color-edit button.swatch[title=plum]").click()
            looks.locator("#color-edit .colors button.slot").nth(1).click()
            looks.locator("#color-edit .palette button[title='#ff5654']").click()
            assert looks.evaluate("FarmSim.Appearance.clothColors.get('plum').ramps[0][1]") == [255, 86, 84]
            looks.locator("#color-edit input").first.fill("wine")
            looks.locator("#color-edit input").first.dispatch_event("change")
            assert looks.evaluate("[looks.look.topColor, FarmSim.Appearance.clothColors.has('wine')]") == ["wine", True]
            if shots:
                looks.screenshot(path=os.path.join(shots, "map-maker-looks.png"), full_page=True)
            looks.close()

            # The creation screen: a new game starts there; Clothes offers Traditional and Modern for the body
            create = browser.new_page(viewport={"width": 1280, "height": 720})
            create.on("pageerror", lambda e: errors.append("create: %s" % e))
            create.goto(base + "index.html")
            create.wait_for_function("window.FarmSim && FarmSim.game && FarmSim.game.scene.isActive('Create')", timeout=20000)
            scene = "FarmSim.game.scene.getScene('Create')"
            labels = create.evaluate(scene + ".rows.map(r => r.field || 'done')")
            assert labels == ["body", "skin", "hair", "hairColor", "face", "outfit", "done"], labels
            create.locator("canvas").click(position={"x": 5, "y": 5})
            create.evaluate(scene + ".set(" + scene + ".rows[5], 'traditional')")
            create.evaluate(scene + ".set(" + scene + ".rows[0], 'f')")
            got = create.evaluate("(() => { const s = " + scene + "; return [s.look.body, s.look.top, s.look.bottom, FarmSim.Appearance.outfitOf(s.look).key]; })()")
            assert got == ["f", "none", "gara_lappa", "traditional_f"], got
            if shots:
                create.screenshot(path=os.path.join(shots, "create.png"))
            create.close()

            # An interior for the village: clicking with the Select tool picks the door square, then the dialog
            page.locator(".maps li", has_text="village").click()
            page.keyboard.press("s")
            page.mouse.click(view["x"] + view["width"] / 2, view["y"] + view["height"] / 2)
            page.click("text=Add an interior…")
            page.locator("#dialog input").nth(0).fill("shop")
            page.locator("#dialog button[value=ok]").click()
            page.wait_for_function("mapMaker.current === 'village_inside'")
            if shots:
                page.screenshot(path=os.path.join(shots, "map-maker-2-room.png"))

            # A version of the village for chapter 3 on (it starts as a copy), listed under the village
            page.locator(".maps li", has_text="village").first.click()
            page.click("text=Version for a later chapter…")
            page.locator("#dialog select").select_option("3")
            page.locator("#dialog button[value=ok]").click()
            page.wait_for_function("mapMaker.current === 'village@3'")
            assert page.locator(".maps li.version", has_text="chapter 3+").count() == 1
            # Preview chapter 4
            page.keyboard.press("v")
            page.locator("#preview-bar label", has_text="Chapter").locator("select").select_option("4")
            page.keyboard.press("v")

            page.click("#save")
            page.wait_for_function("document.getElementById('status').textContent.indexOf('Saved') === 0", timeout=10000)
            assert page.locator("#status").inner_text() == "Saved.", page.locator("#problems").inner_text()
            inside = json.load(open(os.path.join(root, "maps-src", "village_inside.tmj")))
            objs = {o["name"]: o for o in [l for l in inside["layers"] if l["name"] == "objects"][0]["objects"]}
            assert set(objs) == {"shop", "shop_in", "shop_exit"}, objs
            farm = json.load(open(os.path.join(root, "maps-src", "farm.tmj")))
            layers = {l["name"]: l for l in farm["layers"]}
            assert 0x80000000 + idx + 1 in layers["details"]["data"], "the flipped rock was saved"
            puddles = layers["puddles"]
            assert {p["name"]: p["value"] for p in puddles["properties"]} == {"when": "rain", "target": "ground"}, puddles["properties"]
            assert sand + 1 in puddles["data"], "the puddle was painted on its layer"
            village = json.load(open(os.path.join(root, "maps-src", "village.tmj")))
            assert any(l["name"] == "tide" for l in village["layers"]), "the tide was saved"
            check = subprocess.run([sys.executable, os.path.join(root, "tools", "map_maker.py"), "--check"],
                                   stdout=subprocess.PIPE, universal_newlines=True)
            assert check.returncode == 0, check.stdout

            v3 = json.load(open(os.path.join(root, "maps-src", "village@3.tmj")))
            assert not any(p["name"] == "id" for p in v3.get("properties", [])), "a version has no id of its own"

            # Play the room, and walk out of its door
            game = browser.new_page(viewport={"width": 1280, "height": 720})
            game.on("pageerror", lambda e: errors.append("game: %s" % e))
            sp = objs["shop_in"]
            game.goto(base + "index.html?at=village_inside,%d,%d" % (sp["x"] // 16, sp["y"] // 16))
            game.wait_for_function("window.FarmSim && FarmSim.currentArea && FarmSim.currentArea.key === 'village_inside'", timeout=20000)
            game.wait_for_timeout(1000)
            room = game.evaluate("FarmSim.game.scene.getScene('World').room.name")
            assert room == "shop", room
            if shots:
                game.screenshot(path=os.path.join(shots, "map-maker-3-play.png"))
            game.locator("canvas").click()
            game.keyboard.down("ArrowDown")
            game.wait_for_timeout(900)
            game.keyboard.up("ArrowDown")
            game.wait_for_function("FarmSim.currentArea.key === 'village'", timeout=5000)

            # The mango tree stands among the characters (sorted by its base line), flipped, and
            # its trunk blocks its square; the door's half-square spawn puts the player half a
            # square across (on the middle of square 5, not 4)
            game.goto(base + "index.html?at=farm,12,18")
            game.wait_for_function("window.FarmSim && FarmSim.currentArea && FarmSim.currentArea.key === 'farm'", timeout=20000)
            game.wait_for_timeout(500)
            got = game.evaluate("""(() => { const w = FarmSim.game.scene.getScene('World'), t = w.propThings[0];
              return [w.propThings.length, t.scaleX, t.depth > 4 && t.depth < 5, !!w.propSquares['3,5'], w.isWalkableTile(3, 5),
                      w.arrivalPoint(w.spawns.from_house, null).x]; })()""")
            assert got == [1, -1, True, True, False, 4.5 * 16 + 8], got

            # The farm's new wall stops the player walking down
            game.goto(base + "index.html?at=farm,12,18")
            game.wait_for_function("window.FarmSim && FarmSim.currentArea && FarmSim.currentArea.key === 'farm'", timeout=20000)
            game.wait_for_timeout(800)
            assert game.evaluate("FarmSim.game.scene.getScene('World').edgeGroup.getLength()") == 2
            game.locator("canvas").click()
            game.keyboard.down("ArrowDown")
            game.wait_for_timeout(700)
            game.keyboard.up("ArrowDown")
            ty = game.evaluate("Math.floor(FarmSim.game.scene.getScene('World').feet().y / 16)")
            assert ty == 18, "the wall held (feet on row %d)" % ty

            # Chapter 4: the village's version for chapter 3 on, and Aunty Kadi's look from chapter 4
            game.goto(base + "index.html?at=village,29,19&chapter=4")
            game.wait_for_function("window.FarmSim && FarmSim.currentArea && FarmSim.currentArea.key === 'village'", timeout=20000)
            game.wait_for_timeout(500)
            got = game.evaluate("""(() => { const w = FarmSim.game.scene.getScene('World');
              return [w.mapKey, w.chapter, w.npcs.map(n => n.texture.key).sort()]; })()""")
            assert got[0] == "village@3" and got[1] == 4 and "char-kadi@4" in got[2], got

            # Leaving the farm by the bottom square of its 3-square-wide warp arrives at the bottom
            # square of the village's 3-square-wide spawn
            game.goto(base + "index.html?at=farm,37,14")
            game.wait_for_function("window.FarmSim && FarmSim.currentArea && FarmSim.currentArea.key === 'farm'", timeout=20000)
            game.wait_for_timeout(800)
            game.locator("canvas").click()
            # Standing on the warp (only taken walking right), walking up: stays on the farm
            game.evaluate("(() => { const w = FarmSim.game.scene.getScene('World'); w.player.x += 32; })()")
            game.wait_for_timeout(200)
            game.keyboard.down("ArrowUp")
            game.wait_for_timeout(150)
            game.keyboard.up("ArrowUp")
            assert game.evaluate("FarmSim.currentArea.key") == "farm"
            game.evaluate("(() => { const w = FarmSim.game.scene.getScene('World'); w.player.y += 8; })()")
            game.keyboard.down("ArrowRight")
            game.wait_for_function("FarmSim.currentArea.key === 'village'", timeout=5000)
            game.keyboard.up("ArrowRight")
            game.wait_for_timeout(600)
            at = game.evaluate("(() => { const f = FarmSim.game.scene.getScene('World').feet(); return [Math.floor(f.x / 16), Math.floor(f.y / 16)]; })()")
            assert at[1] == 14, "arrived on the matching square of the wide spawn: %r" % (at,)

            # The village with its tide, at high water, with both renderers: its waves are running
            for mode in ("", "&canvas"):
                game.goto(base + "index.html?at=village,12,20" + mode)
                game.wait_for_function("window.FarmSim && FarmSim.currentArea && FarmSim.currentArea.key === 'village'", timeout=20000)
                game.wait_for_function("FarmSim.game.scene.getScene('World').conditions", timeout=10000)
                game.evaluate("FarmSim.Session.state.time = 12 * 60 + 40")
                game.wait_for_function("FarmSim.game.scene.getScene('World').conditions.tide === 4", timeout=8000)
                game.wait_for_timeout(300)
                tide = game.evaluate("(() => { const w = FarmSim.game.scene.getScene('World'); return [w.conditions.tide, (w.waves || []).length]; })()")
                assert tide[0] == 4 and tide[1] > 0, (tide, game.evaluate("(() => { const s = FarmSim.Session.state, w = FarmSim.game.scene.getScene('World'); return [s.day, s.chapter, s.time, w.mapKey, JSON.stringify(w.area), FarmSim.Sky.tideLevel(s.day, s.time, w.area)]; })()"))
                if shots:
                    game.screenshot(path=os.path.join(shots, "map-maker-4-tide%s.png" % ("-canvas" if mode else "")))
            browser.close()
    finally:
        server.terminate()
        time.sleep(0.3)
        shutil.rmtree(work, ignore_errors=True)
    if errors:
        sys.exit("Errors:\n" + "\n".join(errors))
    print("The map maker works: painted, added an interior, saved, played it.")


if __name__ == "__main__":
    main()
