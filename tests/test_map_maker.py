"""
Checks the map maker's checks find the problems that would break the game, and that the tile
list (maps-src/tiles.json) is sound and its lists are up to date.

    python tests/test_map_maker.py

Standard library only. Works on copies of the maps in memory; never changes maps-src/.
"""
import copy
import os
import sys
import re
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import map_maker as mm  # noqa: E402

META, SOLID = mm.tile_meta()
MAPS = {k: mm.normalise(k, m, META, SOLID) for k, m in mm.load_maps().items()}


def texts(maps):
    return [p["text"] for p in mm.check(maps, META, SOLID) if not p["text"].startswith("Note:")]


def obj(m, name):
    return [o for o in mm.objects(m) if o.get("name") == name][0]


def spawn_square(m, sp):
    """The data index of the square a spawn puts the player on (spawns can sit on half squares)."""
    x, y = mm.object_squares(sp)[0]
    return y * m["width"] + x


class Checks(unittest.TestCase):
    def setUp(self):
        self.maps = copy.deepcopy(MAPS)

    def test_the_game_s_maps_are_fine(self):
        self.assertEqual(texts(self.maps), [])

    def test_a_warp_to_a_missing_map_or_spawn(self):
        warp = obj(self.maps["farm"], "door_house")
        mm.set_prop(warp, "spawn", "nowhere", "string")
        self.assertTrue(any("no spawn called nowhere" in t for t in texts(self.maps)))
        mm.set_prop(warp, "target", "moon", "string")
        self.assertTrue(any("doesn't exist (moon)" in t for t in texts(self.maps)))

    def test_a_spawn_in_a_wall(self):
        sp = obj(self.maps["farm"], "from_house")
        water = META["names"]["water"] + 1
        m = self.maps["farm"]
        mm.layer(m, "ground")["data"][spawn_square(m, sp)] = water
        self.assertTrue(any("can't stand on" in t for t in texts(self.maps)))
        # ...unless the collision layer opens that square
        m["layers"].append({"name": "collision", "type": "tilelayer", "data": [0] * (m["width"] * m["height"])})
        mm.layer(m, "collision")["data"][spawn_square(m, sp)] = mm.COLLISION_FIRSTGID + 1
        self.assertEqual(texts(self.maps), [])

    def test_wide_spawns_must_be_walkable_all_along(self):
        sp = obj(self.maps["farm"], "from_village")
        m = self.maps["farm"]
        sp["x"], sp["y"], sp["height"] = 5 * 16, 5 * 16, 48     # three squares tall, somewhere walkable
        water = META["names"]["water"] + 1
        mm.layer(m, "ground")["data"][(sp["y"] // 16 + 2) * m["width"] + sp["x"] // 16] = water
        self.assertTrue(any("Part of the spawn from_village" in t for t in texts(self.maps)))

    def test_a_wide_warp_to_a_narrow_spawn_is_a_note(self):
        obj(self.maps["village"], "from_farm")["height"] = 16
        notes = [p["text"] for p in mm.check(self.maps, META, SOLID) if p["text"].startswith("Note:")]
        self.assertTrue(any("exit_village is 3 squares wide" in t for t in notes))

    def test_edges_layer(self):
        m = self.maps["farm"]
        n = m["width"] * m["height"]
        m["layers"].append({"name": "edges", "type": "tilelayer", "data": [0] * n})
        mm.layer(m, "edges")["data"][5] = mm.EDGES_FIRSTGID + 1 + 4 * 2
        m = mm.normalise("farm", m, META, SOLID)
        self.assertIn("edges", [t["name"] for t in m["tilesets"]])
        self.assertEqual(texts(self.maps), [])
        mm.layer(m, "edges")["data"][6] = 7
        self.assertTrue(any("isn't an edge" in t for t in texts(self.maps)))

    def test_chapters_map_versions_and_objects(self):
        import copy
        v = copy.deepcopy(self.maps["village"])
        v["properties"] = [p for p in v.get("properties", []) if p["name"] != "id"]
        self.maps["village@3"] = v
        self.assertEqual(texts(self.maps), [])
        self.assertNotIn("village@3", [a["key"] for a in __import__("json").loads(
            mm.maps_js(self.maps).split("FarmSim.MapList = ")[1].rstrip(";\n"))])
        # A version must keep the spawns that warps arrive at
        spawn = obj(self.maps["farm"], "exit_village")
        target_spawn = mm.prop(spawn, "spawn")
        mm.objects(v)[:] = [o for o in mm.objects(v) if o.get("name") != target_spawn]
        self.assertTrue(any("village@3 (the version for chapter 3 on) doesn't have" in t for t in texts(self.maps)))
        del self.maps["village@3"]
        # Warps lead to the map's own name, never a version
        mm.set_prop(spawn, "target", "village@3", "string")
        self.assertTrue(any("the game picks its version" in t for t in texts(self.maps)))
        mm.set_prop(spawn, "target", "village", "string")
        # Objects' chapters, and event layers by chapter
        door = obj(self.maps["farm"], "door_house")
        mm.set_prop(door, "chapter", "2+", "string")
        self.assertEqual(texts(self.maps), [])
        mm.set_prop(door, "chapter", "9", "string")
        self.assertTrue(any("isn't like 3, 3+ or 2-4" in t for t in texts(self.maps)))
        mm.set_prop(door, "chapter", "", "string")
        m = self.maps["farm"]
        m["layers"].append({"name": "school", "type": "tilelayer", "data": [0] * (m["width"] * m["height"]),
                            "properties": [{"name": "when", "type": "string", "value": "chapter:3+"},
                                           {"name": "target", "type": "string", "value": "details"}]})
        self.assertEqual(texts(self.maps), [])
        mm.layer(m, "school")["properties"][0]["value"] = "chapter:9"
        self.assertTrue(any("condition the game doesn't understand" in t for t in texts(self.maps)))

    def test_fields(self):
        import copy
        farm = self.maps["farm"]
        land = [o for o in mm.objects(farm) if mm.obj_type(o) == "farmland"][0]
        mm.set_prop(land, "fallow", "5-6", "string")
        new = copy.deepcopy(land)
        new["id"] = 999
        new["properties"] = [{"name": "field", "type": "int", "value": 1}, {"name": "chapter", "type": "string", "value": "3+"}]
        new["x"], new["y"], new["width"], new["height"] = 16, 16, 48, 32
        mm.objects(farm).append(new)
        self.assertEqual(texts(self.maps), [])
        # Fields are numbered without gaps
        new["properties"][0]["value"] = 2
        self.assertTrue(any("there's no field 1" in t for t in texts(self.maps)))
        new["properties"][0]["value"] = 0
        self.assertTrue(any("both field 0" in t for t in texts(self.maps)))
        new["properties"][0]["value"] = 1
        # The same field is the same on every version of the farm
        v = copy.deepcopy(farm)
        v["properties"] = [p for p in v.get("properties", []) if p["name"] != "id"]
        self.maps["farm@4"] = v
        self.assertEqual(texts(self.maps), [])
        [o for o in mm.objects(v) if o.get("id") == 999][0]["width"] = 64
        self.assertTrue(any("Field 1 must be the same size" in t for t in texts(self.maps)))
        del self.maps["farm@4"]
        mm.set_prop(land, "fallow", "nine", "string")
        self.assertTrue(any("is fallow in chapter nine" in t for t in texts(self.maps)))
        mm.set_prop(land, "fallow", "", "string")
        # Farmland only on the farm
        mm.objects(self.maps["village"]).append(copy.deepcopy(land))
        self.assertTrue(any("Farmland only works on the farm" in t for t in texts(self.maps)))

    def test_chapter_count_matches_the_game(self):
        with open(os.path.join(mm.ROOT, "src", "data", "chapters.js"), encoding="utf-8") as f:
            text = f.read()
        self.assertEqual(len(re.findall(r"\{ n: \d+, key:", text)), mm.CHAPTERS)

    def test_warp_directions(self):
        warp = obj(self.maps["farm"], "door_house")
        mm.set_prop(warp, "direction", "up", "string")
        self.assertEqual(texts(self.maps), [])
        mm.set_prop(warp, "direction", "north", "string")
        self.assertTrue(any("taken walking north" in t for t in texts(self.maps)))

    def test_flipped_tiles_are_still_the_same_tile(self):
        sp = obj(self.maps["farm"], "from_house")
        m = self.maps["farm"]
        water = META["names"]["water"] + 1
        mm.layer(m, "ground")["data"][spawn_square(m, sp)] = 0x80000000 + 0x20000000 + water
        self.assertTrue(any("can't stand on" in t for t in texts(self.maps)), "turned water still blocks")

    def test_a_tile_that_isn_t_in_the_list(self):
        m = self.maps["farm"]
        mm.layer(m, "details")["data"][0] = META["tileCount"] + 1
        self.assertTrue(any("isn't in the tile list" in t for t in texts(self.maps)))

    def test_layers_shown_only_sometimes_need_a_condition_the_game_knows(self):
        m = self.maps["farm"]
        l = {"name": "puddles", "type": "tilelayer", "data": [0] * (m["width"] * m["height"]), "properties": []}
        mm.set_prop(l, "when", "rain", "string")
        mm.set_prop(l, "target", "ground", "string")
        m["layers"].append(l)
        self.assertEqual(texts(self.maps), [])
        for when in ("season:harmattan,warm", "tide:0-1", "rain&night", "dry"):
            mm.set_prop(l, "when", when, "string")
            self.assertEqual(texts(self.maps), [], when)
        mm.set_prop(l, "when", "sometimes", "string")
        self.assertTrue(any("doesn't understand" in t for t in texts(self.maps)))
        mm.set_prop(l, "when", "rain", "string")
        mm.set_prop(l, "target", "sky", "string")
        self.assertTrue(any("must say which layer" in t for t in texts(self.maps)))

    def test_props(self):
        m = self.maps["farm"]
        mango = {"id": 1, "name": "mango", "type": "prop", "x": 32, "y": 32, "width": 48, "height": 64, "properties": []}
        mm.props_of(m).append(mango)
        self.assertEqual(texts(self.maps), [])
        # Its trunk blocks its square (the solid square [1, 3]), and flipped, still the middle one
        d = [p for p in mm.load_catalog()["props"] if p["name"] == "mango"][0]
        self.assertEqual(mm.prop_squares(mango, d), {(3, 5)})
        mm.set_prop(mango, "flip", True, "bool")
        self.assertEqual(mm.prop_squares(mango, d), {(3, 5)})
        # A half square across: the box's middle is on the line, so it blocks the next square
        mango["x"] = 40
        self.assertEqual(mm.prop_squares(mango, d), {(4, 5)})
        self.assertEqual(texts(self.maps), [])
        mango["x"] = 33
        self.assertTrue(any("isn't on a half square" in t for t in texts(self.maps)))
        mango["x"] = 32
        mango["name"] = "nothing"
        self.assertTrue(any("nothing" in t for t in texts(self.maps)))

    def test_older_layers_are_renamed(self):
        w, h = 2, 1
        m = {"width": w, "height": h, "layers": [
            {"name": "ground", "type": "tilelayer", "data": [1, 1]},
            {"name": "decor", "type": "tilelayer", "data": [5, 0]},
            {"name": "decor2", "type": "tilelayer", "data": [0, 6], "offsetx": 8},
            {"name": "above", "type": "tilelayer", "data": [0, 0]},
            {"name": "wet", "type": "tilelayer", "data": [0, 0], "properties": [
                {"name": "when", "type": "string", "value": "rain"}, {"name": "target", "type": "string", "value": "decor"}]}]}
        mm.migrate_layers(m)
        names = [l["name"] for l in m["layers"]]
        self.assertEqual(names, ["ground", "details", "overhead", "wet"])
        self.assertEqual(mm.layer(m, "details")["data"], [5, 6])
        self.assertEqual(mm.prop(mm.layer(m, "wet"), "target"), "details")

    def test_a_spawn_the_tide_covers(self):
        m = self.maps["farm"]
        sp = obj(m, "from_house")
        tide = {"name": "tide", "type": "tilelayer", "data": [0] * (m["width"] * m["height"])}
        tide["data"][spawn_square(m, sp)] = mm.TIDE_FIRSTGID + 4
        m["layers"].append(tide)
        # Under shallow water: fine (the player can stand in it)
        self.assertFalse(any("open sea" in t for t in texts(self.maps)))
        # In the middle of a sandbar 9 squares across: wading deep at low tide, then too deep (a note:
        # players only arrive while it's shallow)
        mm.objects(m).append({"id": 998, "name": "", "type": "sandbar", "x": 16, "y": 5 * 16, "width": 9 * 16, "height": 9 * 16,
                              "properties": [{"name": "covered", "type": "int", "value": 2}]})
        mm.set_prop(m, "tideStyle", "blue", "string")
        self.assertEqual(mm.water_looks(m, META, 1)[(5, 9)], mm.LOOK_WADING)
        self.assertEqual(mm.water_looks(m, META, 2)[(5, 9)], mm.LOOK_SWIMMING)
        self.assertEqual(mm.water_looks(m, META, 4)[(5, 9)], mm.LOOK_SWIMMING, "never deeper than its distance from the shore")
        self.assertEqual(mm.water_looks(m, META, 4)[(1, 5)], mm.LOOK_SHALLOWS, "by the shore it's as shallow as anywhere")
        notes = [p["text"] for p in mm.check(self.maps, META, SOLID)]
        self.assertTrue(any("Note: the spawn from_house is on a sandbar, too deep to wade from tide level 2" in t for t in notes), notes)

    def test_tide_heights_follow_the_shape(self):
        m = self.maps["farm"]
        w = m["width"]
        meta = mm.plan(mm.load_catalog())["meta"]
        sand, sea = meta["tide"]["sand"][0] + 1, meta["tide"]["sea"][0] + 1
        g = mm.layer(m, "ground")["data"]
        for i in range(len(g)):
            g[i] = sea if i // w >= 10 else sand
        mm.set_prop(m, "tideStyle", "green", "string")
        h, bar, painted = mm.tide_heights(m, meta)
        self.assertEqual([h.get((3, y), 0) for y in range(4, 11)], [0, 0, 5, 4, 3, 2, 0])
        self.assertIn((3, 10), painted)
        # 1 square of shallows, then wading, swimming and the open sea, 3 squares each
        looks = mm.water_looks(m, meta, 0)
        self.assertEqual([looks[(3, y)] for y in (10, 11, 13, 14, 16, 17)], [1, 2, 2, 3, 3, 4])
        # Two squares a level
        mm.set_prop(m, "tideStep", 2, "int")
        self.assertEqual(mm.tide_heights(m, meta)[0].get((3, 2)), 5)

    def test_animated_objects_must_exist(self):
        m = self.maps["farm"]
        mm.objects(m).append({"id": 999, "name": "fish", "type": "anim", "x": 32, "y": 32, "width": 16, "height": 16,
                              "properties": [{"name": "sprite", "type": "string", "value": "nothing"}]})
        self.assertTrue(any("isn't in the tile list's objects" in t for t in texts(self.maps)))
        mm.set_prop(mm.objects(m)[-1], "sprite", "fish_school", "string")
        self.assertEqual(texts(self.maps), [])


    def test_ids_must_be_unique_and_fit_the_save(self):
        mm.set_prop(self.maps["village"], "id", 1, "int")
        self.assertTrue(any("also farm's" in t for t in texts(self.maps)))
        mm.set_prop(self.maps["village"], "id", 64, "int")
        self.assertTrue(any("from 0 to 63" in t for t in texts(self.maps)))

    def test_rooms_mustn_t_overlap_and_things_must_be_in_a_room(self):
        house = self.maps["house"]
        room = obj(house, "home")
        room["width"] = 32
        self.assertTrue(any("isn't in any room" in t for t in texts(self.maps)))
        room["width"] = house["width"] * 16
        extra = dict(room, id=999, name="other")
        mm.objects(house).append(extra)
        self.assertTrue(any("overlap" in t for t in texts(self.maps)))

    def test_maps_can_t_be_bigger_than_the_save_allows(self):
        self.maps["village"]["width"] = 256
        self.assertTrue(any("at most 255" in t for t in texts(self.maps)))

    def test_where_a_new_game_starts_must_exist(self):
        obj(self.maps["house"], "bed_spawn")["name"] = "moved"
        self.assertTrue(any("bed_spawn" in t for t in texts(self.maps)))


class TileList(unittest.TestCase):
    def setUp(self):
        self.cat = copy.deepcopy(mm.load_catalog())

    def test_the_tile_list_is_fine_and_up_to_date(self):
        self.assertEqual(mm.catalog_problems(self.cat), [])
        meta = mm.plan(self.cat)["meta"]
        self.assertEqual(meta["planHash"], META["planHash"], "tileset.json is up to date")
        self.assertEqual(META.get("drawnHash"), META["planHash"], "assets/tiles.png was drawn from this plan")

    def test_the_plan_keeps_the_list_s_numbers_and_adds_autotile_pieces(self):
        p = mm.plan(self.cat)
        meta = p["meta"]
        for i, t in enumerate(self.cat["tiles"]):
            self.assertEqual(meta["names"][t["name"]], i)
        pieces, table = mm.autotile_pieces()
        self.assertEqual(len(pieces), 47)
        for name, a in meta["autotiles"].items():
            block = self.cat["tiles"][a["base"]]["autotile"].get("kind") == "block"
            self.assertEqual(len(set(a["table"])), 13 if block else 47, name)
            self.assertTrue(all(i >= meta["tileCount"] for i in a["table"]))
        # The shore's looks: shallowest first, the deeper ones joined as the same
        looks = meta["tide"]["looks"]["blue"]
        self.assertEqual([self.cat["tiles"][i]["name"] for i in looks], ["tide_blue_" + k for k in mm.TIDE_LOOKS])
        self.assertEqual(meta["autotiles"]["tide_blue_shallows"]["joins"], ["tide_blue_wading", "tide_blue_swimming", "tide_blue_open"])
        self.assertNotIn("water", meta["autotiles"]["tide_blue_wet"])
        self.assertTrue(meta["autotiles"]["tide_green_open"]["water"])
        # Block pieces: an edge, an outer corner, an inner corner, the inside
        self.assertEqual(mm.block_piece(255 & ~1 & ~2 & ~128), 1)
        self.assertEqual(mm.block_piece(255 & ~1 & ~64 & ~2 & ~128 & ~32), 0)
        self.assertEqual(mm.block_piece(255 & ~8), 12)
        self.assertEqual(mm.block_piece(255), 4)
        # Adding a tile at the end doesn't renumber the others
        self.cat["tiles"].append({"name": "extra", "src": "own/tiles.png", "x": 0, "y": 0})
        self.assertEqual(mm.plan(self.cat)["meta"]["names"]["extra"], len(self.cat["tiles"]) - 1)

    def test_autotile_quarters(self):
        # Surrounded on all sides: the middle (filler) quarters; alone: the four outside corners
        self.assertEqual(mm.autotile_quarters(255), [[2, 4], [1, 4], [2, 3], [1, 3]])
        self.assertEqual(mm.autotile_quarters(0), [[0, 2], [3, 2], [0, 5], [3, 5]])
        # Neighbours N, E, S, W but not the corners: the inside-corner tile
        self.assertEqual(mm.autotile_quarters(1 | 4 | 16 | 64), [[2, 0], [3, 0], [2, 1], [3, 1]])

    def test_mistakes_in_the_tile_list(self):
        self.cat["tiles"].append(dict(self.cat["tiles"][1]))
        self.cat["seasons"]["harmattan"]["nothing"] = "grass"
        self.cat["shore"]["north"] = "no_such_object"
        self.cat["tiles"] = [t for t in self.cat["tiles"] if t["name"] != "heap"]
        probs = " ".join(mm.catalog_problems(self.cat))
        self.assertIn("Two tiles are called grass", probs)
        self.assertIn("both must be tiles", probs)
        self.assertIn("isn't an animated object", probs)
        self.assertIn("needs a tile called heap", probs)

    def test_props_in_the_tile_list(self):
        meta = mm.plan(self.cat)["meta"]
        hut = meta["props"]["hut"]
        self.assertEqual((hut["w"], hut["h"], hut["kind"]), (4, 6, "stand"))
        self.assertTrue(all(len(lay) == 24 for lay in hut["layers"]))
        self.assertEqual(hut["layers"][1][0], meta["names"]["hut_0_0"])
        p = [x for x in self.cat["props"] if x["name"] == "hut"][0]
        p["solid"].append([9, 9])
        p["kind"] = "floating"
        p["layers"][0][0] = "nothing"
        probs = " ".join(mm.catalog_problems(self.cat))
        self.assertIn("solid square outside it", probs)
        self.assertIn("isn't one of", probs)
        self.assertIn("uses nothing, which isn't a tile", probs)

    def test_rows(self):
        meta = mm.plan(self.cat)["meta"]
        n = meta["names"]
        self.assertEqual(meta["rows"][str(n["heap"])], {"group": "heap", "left": n["heap_left"], "mid": n["heap_mid"], "right": n["heap_right"]})
        self.assertEqual(meta["rows"][str(n["heap_wet"])]["group"], "heap")
        heap = [t for t in self.cat["tiles"] if t["name"] == "heap"][0]
        heap["row"]["mid"] = "nothing"
        self.assertIn("The row heap has a mid piece (nothing) that isn't a tile.", mm.catalog_problems(self.cat))

class Looks(unittest.TestCase):
    """The Looks page's save: villagers' looks (only what they wear), colour lists and set outfits."""

    def setUp(self):
        import shutil
        import tempfile
        self.dir = tempfile.mkdtemp()
        self.old = (mm.APPEARANCE_JS, mm.NPCS_JS)
        mm.APPEARANCE_JS = shutil.copy(self.old[0], self.dir)
        mm.NPCS_JS = shutil.copy(self.old[1], self.dir)

    def tearDown(self):
        mm.APPEARANCE_JS, mm.NPCS_JS = self.old

    def test_look_text(self):
        lk = {"body": "f", "skin": "s1", "hair": "bun", "hairColor": "black", "face": "none", "head": "none", "headColor": "red",
              "top": "shirt", "topColor": "orange", "shoes": "none", "shoesColor": "brown"}
        self.assertEqual(mm.look_text(lk, "x"), "{ body: 'f', skin: 's1', hair: 'bun', hairColor: 'black', top: 'shirt', topColor: 'orange' }")
        with self.assertRaises(AssertionError):
            mm.look_text({"body": "f"}, "x")

    def test_save(self):
        cloth = [{"id": 0, "key": "red", "ramps": [[[1, 2, 3], [4, 5, 6], [7, 8, 9]]]},
                 {"id": 3, "key": "gara_blue", "ramps": [[[1, 2, 3], [4, 5, 6], [7, 8, 9]], [[9, 9, 9], [8, 8, 8], [7, 7, 7]]]}]
        small = [{"id": 0, "key": "black", "ramps": [[[1, 1, 1], [2, 2, 2], [3, 3, 3]]]}]
        outfits = [{"key": "modern_m", "body": "m", "kind": "modern", "parts": {"top": "shirt", "topColor": "red"}}]
        kadi = {"body": "f", "skin": "s2", "hair": "bun", "hairColor": "grey", "top": "dress", "topColor": "gara_blue"}
        mm.save_looks({"kadi": kadi}, {"kadi": {"5": kadi}}, cloth, small, outfits)
        text = open(mm.APPEARANCE_JS, encoding="utf-8").read()
        self.assertIn("      { id: 3, key: 'gara_blue', ramps: [[[1, 2, 3], [4, 5, 6], [7, 8, 9]], [[9, 9, 9], [8, 8, 8], [7, 7, 7]]] }\n    ], 15),", text)
        self.assertIn("smallColors: FS.makeRegistry('SmallColors', [\n      { id: 0, key: 'black'", text)
        self.assertIn("      { key: 'modern_m', body: 'm', kind: 'modern', parts: { top: 'shirt', topColor: 'red' } }\n    ],", text)
        self.assertIn("faces: FS.makeRegistry('Faces'", text, "the rest is kept")
        npcs = open(mm.NPCS_JS, encoding="utf-8").read()
        self.assertIn("look: { body: 'f', skin: 's2', hair: 'bun', hairColor: 'grey', top: 'dress', topColor: 'gara_blue' },\n      looks: { 5: {", npcs)
        # Too many colours, a colour with 4 sets
        with self.assertRaises(AssertionError):
            mm.save_looks({}, None, None, small * 9, None)
        with self.assertRaises(AssertionError):
            mm.save_looks({}, None, [dict(cloth[0], ramps=cloth[0]["ramps"] * 4)], None, None)


if __name__ == "__main__":
    unittest.main()
