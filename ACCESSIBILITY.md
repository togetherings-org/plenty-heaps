# Accessibility

What Plenty Heaps does so that everyone can play it, and what it doesn't do yet. If something stops you from playing,
please [open an issue](../../issues/new/choose) and say what you use (a keyboard, a screen reader, a phone ...):
we'd like to fix it.

## From Edugame Kit

Plenty Heaps turns the kit's header off (`"header": false`), so the farm has the whole screen, and will have a menu
of its own. The kit's Options (themes, text size, language) aren't shown in the game. Its website's front page has
the kit's header with How to play (the game's keys) and About.

## What Plenty Heaps does

- **Keyboard:** the arrow keys or W A S D move, and Space, Z, or Enter use a tool, talk, harvest, ship, and sleep.
- **Touch:** an arrow pad and a ✔ button on screen.

## Known gaps

- **Screen readers:** the farm is drawn on a canvas, so a screen reader can't read it.
- **Text size and themes:** none yet (the game's own menu will need them).
- **Motion:** the game's animations don't stop when the device asks for less motion.
- **Language:** English only for now.

## Not checked yet

- **Colour and contrast:** the pixel art's colours, in particular what must be told apart (crops, tiles, and tools).
- **Time:** how the game's days pass while you play, and whether anything is lost by being slow.

Edugame Kit's [docs/ACCESSIBILITY.md](https://github.com/togetherings-org/edugame-kit/blob/main/docs/ACCESSIBILITY.md)
explains each of these and how to check them.
