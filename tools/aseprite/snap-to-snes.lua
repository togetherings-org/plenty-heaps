-- snap-to-snes.lua (an Aseprite script)
-- Moves the foreground and background colours to the nearest Super Nintendo colour (15-bit: 32 levels
-- for each of red, green and blue). Put it in Aseprite's scripts folder (File > Scripts > Open Scripts
-- Folder), then File > Scripts > Rescan, and give it a key in Edit > Keyboard Shortcuts (Scripts).
-- Pick a colour, press the key, paint. tools/snes_colours.py converts whole pictures.

local function level(v)
  local x = math.floor(v * 31 / 255 + 0.5)
  return (x << 3) | (x >> 2)            -- how the SNES's 5 bits show in 0-255 (31 is 255)
end

local function snap(c)
  return Color{ r = level(c.red), g = level(c.green), b = level(c.blue), a = c.alpha }
end

app.fgColor = snap(app.fgColor)
app.bgColor = snap(app.bgColor)
