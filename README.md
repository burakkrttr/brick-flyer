# Brick Flyer

A 3D browser game: sculpt a plane from toy bricks, launch it from a ramp and fly it as far as you can.

- **Easy to start.** A start screen lets you fly the example plane with one click, a simple hangar hides the advanced tools, and a four-step guide builds your first plane with no single bricks.
- **Build freely.** 44 kinds of bricks in many sizes and 14 colours on a 36 x 29 stud plate. Plates are a third of a brick high.
- **Quick-build tools.** Shape a body, a wing or a tail with sliders and a live preview, then keep editing it brick by brick. Layer mode, Move and "Lock loose pieces" make placing easier.
- **Bricks hold only through studs.** Side-by-side pieces are loose; overlap layers, or use struts and braces.
- **The shape decides the flight.** Weight, balance, lift, drag and wing strength are worked out from what you build. Long thin wings glide far; unsupported ones snap.
- **Full 3D flying.** Pitch, roll and yaw, with an optional flight assist.
- **Weather.** Wind, rising air, rain, storms, fog and night, with a forecast before each flight.
- **Challenges.** 18 challenges with bronze, silver and gold medals.
- **Test flight.** Fly in still air on a ramp you own, with nothing counted, and compare with your last test.
- **Engines.** Eleven of them, from a free rubber-band motor to electric motors, ducted fans, ramjets and jets.
- **Progress.** Coins buy taller ramps and stronger engines. Everything else is free.

## Play

Open `index.html` in a modern desktop or mobile browser. No build step and no server code: the game is plain HTML, CSS and JavaScript.

Some browsers block local files from loading scripts. If the page stays blank, serve the folder instead:

```
npx serve .
```

## Controls

| Action | Keys |
|---|---|
| Nose up / down | W / S or arrow up / down |
| Roll left / right | A / D or arrow left / right |
| Yaw left / right | Q / E |
| Engine on / off | Space |
| Camera | C |

In the hangar: click a face to place a brick, drag for a row, right-drag to turn the view, wheel to zoom. The Guide button at the top walks you through a first plane.

## Deploy with GitHub Pages

1. In the repository, open **Settings**, then **Pages**.
2. Under **Build and deployment**, set **Source** to "Deploy from a branch".
3. Choose the `main` branch and the `/ (root)` folder, then save.
4. After a minute or two the game is at `https://<user>.github.io/brick-flyer/`.

The empty `.nojekyll` file tells GitHub Pages to serve the files as they are.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | Page and hangar layout |
| `builder.js` | The 3D hangar editor |
| `core.js` | Game rules and flight physics (no DOM, also runs in Node) |
| `render.js` | Brick meshes and icons |
| `shapes.js`, `shapes.css` | Quick-build tools for body, wing and tail |
| `flight.js`, `flight.css` | The flight view |
| `sound.js` | Synthesised sound (WebAudio) |
| `vendor/three.min.js` | three.js r128 (MIT licence) |

Progress is saved in the browser's local storage, so it stays on the device you play on.
