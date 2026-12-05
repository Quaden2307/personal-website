# Flight simulator

The simulator behind `/fly`: a small plane flying through Zhangjiajie's sandstone pillars. It is plain TypeScript on three.js (`WebGPURenderer`, with its automatic WebGL 2 fallback). React is only used for the page around the canvas.

## Layout

| Folder | What lives there |
| --- | --- |
| `sim/core/` | Start-up, the renderer, the frame loop, URL options, debug hooks, and `types.ts`, the contract every other part is written against |
| `sim/flight/` | The flight model and the vehicles |
| `sim/input/` | Keyboard, mouse and trackpad |
| `sim/camera/` | The chase camera |
| `sim/worlds/<id>/` | One folder per world. `greybox` is a plain test valley; `zhangjiajie` is the real setting |
| `sim/atmosphere/` | Sky, sun, haze, mist and the post-processing chain |
| `tools/worldgen/` | Offline scripts that generate the scenery into `public/sim/` |
| `tools/sim-verify/` | Still-frame checks |
| `public/sim/<world>/` | Generated models and textures, loaded at run time |

## Conventions

- Units are metres, seconds and radians. +X is east, +Y is up, +Z is south. A heading of 0 flies north.
- Import three.js from `three/webgpu` and shader nodes from `three/tsl`. Do not import plain `three` under `sim/`.
- Nothing calls `Math.random()`. Random numbers come from `ctx.rng(label)`, which is derived from the seed, so any frame can be reproduced.
- A world adds everything it shows to the scene itself, lights and sky included, and exposes a distance field if the plane can collide with it. See `WorldModule` in `sim/core/types.ts`.
- Reference photos are stock images. They are never committed.

## URL options

| Query | Meaning |
| --- | --- |
| `world=<id>` | Which world to load |
| `seed=<integer>` | Seed for everything random |
| `t=<seconds>` | Freeze the world clock at this time |
| `bm=<name>` | Start at a named camera bookmark, with flight paused |
| `q=low\|medium\|high\|ultra` | Force a quality tier |
| `debug=1` | Show the debug overlay and expose `window.__sim` (always on in development) |
| `gl=1` | Use the WebGL 2 backend even where WebGPU is available |
