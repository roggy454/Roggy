# Roggy Engine

An open-world game engine that runs in the browser. It streams **real 3D models** (glTF, GLB, FBX, OBJ) from GitHub and other model sites at runtime, instead of building the world out of primitive "parts". Everything in it is calculated live: physics, vehicle suspension, animation, traffic, the day–night cycle, and your own scripts.

The demo world is **Port Roggy**, an original island city with downtown towers, a plaza, a park, suburbs and a beach. You can walk around, steal and drive cars, spawn any model from the internet, and change the world while it runs from the built-in script editor.

> Port Roggy is an original world. It is inspired by the open-world city genre, but it is not a copy of any existing game.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
npm run preview    # serve dist/ locally
```

It needs a browser with WebGL 2. It runs on desktop, and on phones and tablets with the on-screen touch controls.

### GitHub Pages

`.github/workflows/pages.yml` builds the site and deploys it to GitHub Pages on every push to `main`. Turn it on once in **Settings → Pages → Build and deployment → Source: GitHub Actions**. The game will then be at `https://<user>.github.io/<repo>/`.

## Controls

| Key | Action |
|---|---|
| <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> / arrows | Walk or drive |
| Mouse (click the game to capture it, <kbd>Esc</kbd> to release) | Look around |
| <kbd>Shift</kbd> / <kbd>Alt</kbd> | Sprint / walk slowly |
| <kbd>Space</kbd> | Jump, or handbrake when driving |
| <kbd>F</kbd> or <kbd>E</kbd> | Get in, steal or leave a vehicle |
| <kbd>H</kbd> <kbd>L</kbd> <kbd>R</kbd> | Horn, headlights, flip the car upright |
| <kbd>V</kbd> / mouse wheel | Camera distance |
| <kbd>B</kbd> <kbd>K</kbd> <kbd>P</kbd> <kbd>?</kbd> | Model browser, script editor, settings, help |
| Gamepad | Sticks to move and look, RT/LT for throttle and brake, A to jump, Y to enter or exit, X for lights |

## Loading models from the internet

Open **Models** (<kbd>B</kbd>):

- **Catalog**: about 40 curated models (characters, cars, animals, street props, buildings) from GitHub, Babylon.js and Poly Haven. Click *Spawn*, *Drive* or *Play as*.
- **GitHub**: type any public repo (`owner/repo`, or a `github.com/.../tree/...` link). Roggy lists every `.glb/.gltf/.fbx/.obj` file in it, and you can spawn any of them.
- **Poly Haven**: search the Poly Haven model library (CC0 photo-scanned props) and spawn the results.
- **URL & files**: paste a direct model link, a GitHub file link or a Sketchfab link. You can also drop your own files onto the page. Sketchfab downloads need your personal API token, which stays in your browser.
- **Loaded**: every model in the scene, with its source, author, license, size and triangle count.

Sources can also be written as short strings, which scripts and the catalog use:

```text
gh:owner/repo@ref/path/to/model.glb      GitHub (raw → jsDelivr CDN → Git LFS fallbacks)
https://github.com/owner/repo/blob/...   GitHub links are converted automatically
polyhaven:asset_id[@1k|2k|4k]            Poly Haven models and their textures
sketchfab:uid  or a sketchfab.com link   Sketchfab download API (needs a token)
https://example.com/model.glb            any direct URL (the server must allow CORS)
```

Every model goes through the same pipeline when it loads:

1. **Download** with progress, trying several mirrors and following Git LFS.
2. **Decode** Draco- and meshopt-compressed geometry, textures, skeletons and animation clips.
3. **Fit**: set its scale from catalog hints or its size, and find which way it faces.
4. **Budget**: simplify it with meshoptimizer to a triangle budget for its type (character, vehicle or prop), then merge and de-duplicate materials so it draws in few calls.
5. **Rig**: cars get their wheel meshes detected automatically and are fitted to a ray-cast vehicle. Characters get their animation clips mapped to idle, walk, run and so on.
6. **Finish** (cars whose catalog entry asks for it, such as the Sports Car): real materials by part, all made by script with no image files. That means clear-coated paint, tinted glass, head and tail lamps that light up (with a separate third brake light), chrome, satin alloy wheels with brake discs and calipers, and tyres. Inside there is grained leather, carbon-fibre weave, carpet and an instrument dial. Brand badges are replaced with a generic one, and the car gets invented Port Roggy number plates.

If every mirror fails, a stand-in shape is used, a notice says so, and the game keeps running.

## Scripting

Open **Scripts** (<kbd>K</kbd>), write JavaScript, and press **Run** (or <kbd>Ctrl</kbd>+<kbd>Enter</kbd>). Scripts run inside the live game, and they can be stopped and edited again without reloading. These names are in scope:

| Name | What it is |
|---|---|
| `spawn(source, opts)` | Load and place any model: `'crate'`, `'gh:…'`, `'polyhaven:…'` or a URL. Returns the entity. Options: `position`, `scale`, `mass`, `anim`, `color`, `distance`. |
| `player` | The player (`position`, `mode`, `vehicle`, `setCharacter(id)`, `enter(vehicle)`, `exit()`) |
| `game` | The game (traffic, pedestrians, city, props) |
| `sky` | Time of day: `sky.hour`, `sky.setHour(h)`, `sky.frozen`, `sky.night` |
| `physics` | Rapier world wrapper (`gravity`, raycasts, bodies) |
| `world`, `engine`, `assets`, `input`, `time`, `THREE` | Engine internals and three.js |
| `log(...)` | Print to the script console |
| `after(s, fn)`, `every(s, fn)`, `on(event, fn)` | Timers and engine events (`spawned`, `model-loaded`, …) |

A script can return `{ update(dt) {}, fixedUpdate(dt) {}, stop() {} }` to run every frame. `await` works at the top level.

```js
// Rain giant rubber ducks (a real glTF model from KhronosGroup on GitHub) around the player
const ducks = [];
every(0.4, async () => {
  const p = player.position;
  ducks.push(await spawn('duck', { position: { x: p.x + Math.random() * 10 - 5, y: p.y + 12, z: p.z + Math.random() * 10 - 5 } }));
  if (ducks.length > 30) ducks.shift().destroy();
});
return { stop() { ducks.forEach((d) => d.destroy()); } };
```

The built-in examples are in [`src/scripts/examples`](src/scripts/examples): a checkpoint race, a GitHub showroom, low gravity, a night drive, a dance party and duck rain.

## Engine

| Part | What it does |
|---|---|
| Rendering | three.js with physically based materials, ACES tone mapping, shadows, bloom and a sky that lights the scene. Quality presets go from Low to Ultra. |
| Physics | Rapier (WASM) at a fixed 60 Hz with interpolation. It covers a ray-cast vehicle with suspension, tyre friction and weight transfer, a character controller, breakable props and debris. |
| Streaming | Models load in the background with per-type triangle budgets. Cars switch between full detail, detail without shadows and a low-poly proxy by distance, and instanced props and trees are culled by chunk. |
| World | The city, roads, buildings with lit windows at night, trees and textures are generated by script. AI traffic follows the road graph, and pedestrians walk the sidewalks and react when you run them down. |
| Day and night | A sun and moon cycle with street lamps, headlights, tail lights and brake lights, and lit windows. |
| Scripting | Hot-reloaded JavaScript with timers, events and a per-frame update. |

The code is in [`src/engine`](src/engine) (the reusable engine), [`src/game`](src/game) (Port Roggy) and [`src/ui`](src/ui) (the HUD, model browser, script editor and touch controls).

## Offline model pack

By default every model streams from its original site. For places with no network access, such as sandboxed pages, kiosks or offline demos, you can bundle the catalog into the build:

```bash
npm run fetch-models     # downloads and optimises pack models into public/models/
npm run build:offline    # the same, then builds dist/ with the pack inside
```

The script applies the engine's load-time work ahead of time. It simplifies each model to its budget, converts textures to WebP and compresses the geometry with meshopt. This takes the pack to about 10 MB for 33 models. When `models/manifest.json` exists, the engine uses the pack first and the internet second. `public/models/` is not committed. Behind an HTTPS proxy, run it with `NODE_USE_ENV_PROXY=1`.

## Credits

The engine code is BSD-3-Clause (see [LICENSE](LICENSE)). It uses [three.js](https://threejs.org) (MIT), [Rapier](https://rapier.rs) (Apache-2.0), [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT), and [glTF Transform](https://gltf-transform.dev) (MIT) for the pack script.

The 3D models are not part of this repository. They are downloaded from their authors' sites at runtime, and they keep their own licenses:

| Model | Kind | Author | License | Offline pack |
|---|---|---|---|---|
| [Soldier](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Soldier.glb) | Character | Mixamo (three.js examples) | Mixamo, free for use in projects | yes |
| [X Bot](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Xbot.glb) | Character | Mixamo (three.js examples) | Mixamo, free for use in projects | yes |
| [HV Girl](https://assets.babylonjs.com/meshes/HVGirl.glb) | Character | Babylon.js | CC-BY 4.0 | yes |
| [Expressive Robot](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/RobotExpressive/RobotExpressive.glb) | Character | Tomás Laulhé | CC0 | yes |
| [Cesium Man](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan) | Character | Cesium | CC-BY 4.0 | yes |
| [Michelle](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Michelle.glb) | Character | Mixamo (three.js examples) | Mixamo, free for use in projects | yes |
| [Fox](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) | Animal | PixelMannen (model), tomkranis (rig) | CC0 + CC-BY 4.0 | yes |
| [Horse](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Horse.glb) | Animal | mirada / ro.me | three.js examples | no |
| [Flamingo](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Flamingo.glb), [Parrot](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Parrot.glb), [Stork](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/Stork.glb) | Birds | mirada / ro.me | three.js examples | no |
| [Concept Car](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) | Vehicle | Eric Chadwick / DGG | CC-BY 4.0 | yes |
| [Sports Car](https://github.com/mrdoob/three.js/blob/r170/examples/models/gltf/ferrari.glb) | Vehicle | vicent091036 (three.js examples) | CC-BY 4.0 | yes |
| [Pickups (red, yellow, green, purple)](https://github.com/KenneyNL/Starter-Kit-Racing/tree/main/models) | Vehicle | Kenney | CC0 | yes |
| [Milk Truck](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMilkTruck) | Vehicle | Cesium | CC-BY 4.0 | yes |
| [Toy Car](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ToyCar) | Vehicle | Guido Odendahl / Eric Chadwick | CC0 | no |
| Street Lamp, Fire Hydrant, Metal Trash Can, Concrete Barrier, Utility Box, Wooden Bench, Trash Bag, Air-con Unit, Covered Car, Cardboard Box, Wooden Crate | Props | [Poly Haven](https://polyhaven.com/models) | CC0 | yes |
| Payphone, Jacaranda Tree | Props | [Poly Haven](https://polyhaven.com/models) | CC0 | no |
| [Traffic Cone](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/TrafficCone) | Prop | hinndia | CC-BY 4.0 | yes |
| [Duck](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Duck) | Prop | Sony | SCEA Shared Source | yes |
| [Boom Box](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/BoomBox) | Prop | Microsoft | CC0 | no |
| [Houses, garage and fountain](https://github.com/KenneyNL/Starter-Kit-City-Builder/tree/main/models) | Buildings | Kenney | CC0 | yes |

Models you load yourself from GitHub, Poly Haven, Sketchfab or a URL keep their own licenses. The **Loaded** tab shows the author and license of each one.
