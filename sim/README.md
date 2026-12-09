# Flight simulator

The simulator behind `/fly`: a small plane, a magic carpet or a Chinese dragon flying through Zhangjiajie's sandstone pillars, and before the flight a short walk to the plane: across a plaza to a ticket booth, up the stairs to the gate, and aboard. It is plain TypeScript on three.js (`WebGPURenderer`, with its automatic WebGL 2 fallback). React is only used for the page around the canvas.

## Layout

| Folder | What lives there |
| --- | --- |
| `sim/index.ts` | The front door: `startSim()` starts the simulator and, unless the page was opened with `bm=` or `fly=0`, a flight, with the walk to the plane before it where the world has one and the page asks for it |
| `sim/core/` | Start-up, the renderer, the frame loop, URL options, debug hooks, and `types.ts`, the contract every other part is written against |
| `sim/flight/` | The flight model (`model.ts`), the vehicles as sets of numbers (`profile.ts`), what they look like (`vehicle-mesh.ts`, the plane in `plane.ts`, the dragon in `dragon/`), how they are lit (`lighting.ts`), the path flown lately (`path.ts`), which the dragon's body follows, and `session.ts`, which ties one flight together |
| `sim/walk/` | The walk to the plane: how the walker moves and what they may stand on (`motion.ts`), the little cone-and-ball people (`figure.ts`), the walker and their shadow (`walker.ts`), the camera behind them (`camera.ts`), where a visitor stands still on the walk, as views for the frame study to time (`views.ts`), and `session.ts`, which runs the visit from the plaza until the plane has taken off and then hands the frame loop to the flight |
| `sim/input/` | Keyboard, mouse, trackpad and touch |
| `sim/camera/` | The chase camera, and looking around with the mouse (`look.ts`) |
| `components/sim/` | The page around the canvas: loading, the start card, the walk's prompts and ticket, speed and height, the pause menu and the tuning panel |
| `sim/worlds/<id>/` | One folder per world. `greybox` is a plain test valley; `zhangjiajie` is the real setting. Its gate, where the visit starts on foot, is laid out in `gate.ts` (the arch, the stairs, the plaza, the booth, the people and the floor the walker may stand on; it imports nothing, so the bake and the checks load it too), built and drawn by `gateMasonry.ts`, `gateMaterials.ts` and `gateScene.ts`, and lit by `gateGlow.ts`; the mountain the arch goes through is baked with the rest of the rock (`tools/worldgen/lib/gate.mjs`) |
| `sim/atmosphere/` | Sky, sun, haze, mist and the post-processing chain |
| `tools/worldgen/` | Offline scripts that generate the scenery into `public/sim/` |
| `tools/sim-verify/` | The checks: still frames (`verify.mjs`), the flight and walking arithmetic (`flight-check.mjs`), shaders on WebGPU (`webgpu-check.mjs`), the visit on foot in the page (`walk-check.mjs`), frame times (`perf.mjs`) |
| `public/sim/<world>/` | Generated models and textures, loaded at run time |

## Conventions

- Units are metres, seconds and radians. +X is east, +Y is up, +Z is south. A heading of 0 flies north.
- Import three.js from `three/webgpu` and shader nodes from `three/tsl`. Do not import plain `three` under `sim/`.
- Nothing calls `Math.random()`. Random numbers come from `ctx.rng(label)`, which is derived from the seed, so any frame can be reproduced.
- A world adds everything it shows to the scene itself, lights and sky included, and exposes a distance field if the plane can collide with it. See `WorldModule` in `sim/core/types.ts`.
- The vehicle takes its light from the world's first directional light (the sun) and first hemisphere light (the sky). It has a sun of its own that copies the world's, casts the vehicle's shadow onto itself from a small shadow map, and dims where the world's distance field puts rock between the vehicle and the sun (`sim/flight/lighting.ts`). The vehicle's parts are on layer 5 as well as layer 0, so keep layer 5 free in worlds.
- A world that wants the visit to start on foot describes the walk in `WorldModule.walk` (`WalkToPlane` in `sim/core/types.ts`): where the walker starts, the floor they may stand on, where the ticket is taken, where the plane waits and where it takes off from, and optionally a `landmark` (the middle of the gate's opening) that the camera tips up toward while the walker faces it from a distance. The world draws the place; `sim/walk/` draws the walker and the waiting plane. The walker takes the world's own lights, like the scenery, and draws their own shadow on the ground; the plane's shadow on the ground under it comes from the vehicle's own sun (`VehicleLighting.groundShadow`), so the floor under the plane must be flat. Under the plane there is also a dark patch where its wheels touch and its body hangs low (`sim/flight/contact.ts`), which is there in the shade too. The walk's camera keeps out of the world's rock and trees, but over the floor itself it takes the way to be open, whatever the world's distance field says: a baked field is too coarse for a stairway cut into rock. So nothing the camera should stay out of may hang low over the floor. The world draws nothing nearer than its camera's near plane, the floor included, so the walk's camera stands a little higher wherever the bottom of its view would otherwise reach floor that near (looking back down stairs, and in a tall window such as a phone held upright): a strip of whatever lies under the floor would show there. Where the camera is over a gap in the floor (a person, a lantern) or just past its edge, it takes the floor to go on from its nearest edges, so its height does not jump there; and on stairs it stays over the steps, coming in closer rather than swinging out past the walls.
- A paused view is not drawn over and over. It is drawn for half a second after something changes (the camera, the clock, the window's size, the vehicle), and about once a second after that, less often where a frame is expensive. Code that changes the picture while the simulation is paused calls `sim.requestFrame()`. A pilot that keeps moving the camera while paused (looking around does) does it in `Pilot.whilePaused()`, which returns true when the view changed.
- Reference photos are stock images. They are never committed.

## URL options

| Query | Meaning |
| --- | --- |
| `world=<id>` | Which world to load |
| `seed=<integer>` | Seed for everything random |
| `t=<seconds>` | Freeze the world clock at this time |
| `bm=<name>` | Start at a named camera bookmark, with no vehicle |
| `fly=0` | No vehicle and no panels: the world alone, as the frame check captures it |
| `walk=1`, `walk=0` | Start on foot at the gate, where the world has a walk to the plane, or in the air at the world's starting point. On foot is the default (`WALK_BY_DEFAULT` in `sim/core/params.ts`). A frozen clock (`t=`) starts in the air unless `walk=1` is given, and the frame study always does |
| `q=low\|medium\|high\|ultra` | Force a quality tier |
| `debug=1` | Show the debug overlay and expose `window.__sim` (always on in development) |
| `gl=1` | Use the WebGL 2 backend even where WebGPU is available |
| `aa=0`, `aa=1` | Multisampling off or on, whatever the quality tier says |
| `pr=<ratio>` | Draw at most this many screen pixels per CSS pixel, in place of the quality tier's cap. Without it, on a screen that refreshes faster than 60 times a second (timed as the page starts) the page draws at most 80% of the tier's pixels across, so that frames keep up with the screen (`sim/core/resolution.ts`); with it, the ratio given is drawn in full unless frames fall below 57 a second |
| `perf=1` | Time every frame: the overlay shows the main thread's parts (flight, vehicle, world, render) and, on WebGPU where the browser offers timestamp queries, each render pass on the graphics chip. Turns on `debug`. See `sim/core/perf.ts` |
| `perf=study` | Everything `perf=1` does, and a frame study the page runs by itself: it times the screen's refresh, then at two camera bookmarks and, where the visit starts on foot, at two places a visitor stands on the walk (`walk-start`, where the visit opens, and `walk-gate`, behind the waiting plane at the far end of the floor it stands on: at Zhangjiajie's gate the top of the stairs, looking through the arch; `sim/walk/views.ts` works both out from the world's `walk`, and they show the scenery from where the walk's camera stands, without the walker or the plane) measures the frame as drawn, with parts of the scenery drawn other ways where their materials offer them and then as drawn again (`material.userData.studyVariants`, see `StudyVariants` in `sim/core/types.ts`; the rock offers its detail noise read from the noise volume, no close-up detail, no relief and lighting only; the pillar plants their detail noise read from the noise volumes and no clumps of leaves; the ground its detail noise read from the noise volumes and no painted far crowns; the gate its stonework in one flat colour, its people not drawn, and the air in its passage without the glow), with each heavy part of the scenery hidden in turn, with all of them hidden, with the opaque parts drawn in one flat colour (the same shapes without their shading), and with half the pixels, then flies for 10 seconds from the start as drawn, with those parts drawn the other ways and as drawn again, in flat colours and with half the pixels. If the frame is multisampled it then loads the page again with `aa=0` (the results so far wait in the tab's session storage) and measures the views and the flight once more. What belongs to the gate (its stonework, its people, its glow) is only measured from the views on foot: from the air it is out of sight. It shows the results with a button that copies them. While the tab is out of sight it waits, and a measurement is taken again if a frame stalled. Takes about eleven minutes on a computer that keeps up in a world with a walk, and says how long as it starts; add `fly=0` to leave the vehicle and panels out. See `sim/core/perf-study.ts` |
| `views=<a,b>` | With `perf=study`: measure only the views named, such as `views=walk-start,walk-gate` for the two on foot (about five minutes). A name is one of the world's camera bookmarks, `walk-start`, `walk-gate`, or `flight` for the flying. Names the world does not have are left out, and the results say so |

## Running it

`npm run dev`, then open `http://localhost:3000/fly`. In development a read-out in the corner shows the frame rate, draw calls, triangles, and which graphics API and GPU are in use.

## Walking

Where the world has a walk to the plane, as Zhangjiajie does, the visit starts on foot on the plaza below the gate. The walker needs a ticket from the booth before the plane will take them; with it, they climb the stairs, walk up to the plane waiting in the gate, and board. The view fades out, and fades in again behind the plane, which runs along the gate's floor gathering speed, lifts off, and is the pilot's from the gate's takeoff point.

| Control | What it does |
| --- | --- |
| `W` `S` or the up and down arrows | Walk forward and back |
| `A` `D` or the left and right arrows | Turn |
| `Shift` | Run |
| `E` or `Enter` | Use what is in reach: take the ticket at the booth, board at the plane. A prompt shows when there is something to use, and can be clicked or tapped instead |
| Left mouse button held, and the mouse moved | Look around the walker, as around a vehicle |
| A finger on a touch screen | The same stick as in the air: push it up to walk, sideways to turn, all the way to run |
| `Esc` or `P` | Pause |
| `R` | Back to where the walk starts, without a ticket |

The walker keeps to the floor the world allows, with a little room all round, and slides along its edges and walls. Where the world names a landmark, the view tips up toward it by itself while the walker faces it from a distance, as far as it can with the walker's feet still in the view, and for a tall one the camera also stands further back and takes in a little more (the top of a wide window is then about 40 degrees above level); the mouse looks around from there. Once in the air, `R` starts the flight again from the gate's takeoff point, and the pause menu has "Walk from the plaza again".

The run from the gate is laid out beforehand as a straight line with a time for every place on it (`sim/flight/takeoff.ts`), since the flight model can neither roll along the ground nor fly slower than the plane's slowest speed; the pilot's keys do nothing until it is over, a few seconds later. A gate has room for a run when:

- the takeoff point lies straight ahead of the waiting plane, within 6 degrees of the way it faces, and the flight leaves it within 6 degrees of that line;
- it is at least 29 m ahead, which is what the plane needs to reach a speed it can fly at, and no lower than the plane's own origin as it waits (1.5 m above its wheels);
- the walk's floor is level with the ground under the wheels (within 0.2 m), 2 m to either side of the line, for the first part of the way: at least 15% of it and 2 m more. The first 7 m are not looked at, since there the floor has gaps in the plane's own outline. The wheels leave the ground 2 m before it ends at the latest;
- nobody and nothing stands on that ground: a gap in the floor with floor again within 8 m beyond it is taken for a person or a thing in the way. People can stand beside the run, under the wings, 3 m or more from the line;
- the takeoff point is not so high above that ground that the run would end steeper than 25 degrees;
- no rock in the world's distance field comes within half a metre of the plane's middle or of either wing tip (taken a metre wider than they are) anywhere along the line. What the world draws beyond the floor's end without putting it in the distance field (a railing, say) is not looked for: keep the line free of it.

Where a gate has no room, the flight starts from the takeoff point at once, as soon as the view has faded out, and `__sim.info().pilotInfo.takeoffRun` says why (`no: 8 m is too short a run to reach flying speed`); after a run it says `yes`.

## Flying

With `walk=0`, or in a world without a walk, the flight starts in the air at the world's starting point.

| Control | What it does |
| --- | --- |
| `W` `A` `S` `D` or the arrow keys | Climb, turn left, dive, turn right. The keys are all the steering there is |
| Left mouse button held, and the mouse moved | Look around the vehicle. Let go and the view swings back behind it. Works while paused too |
| A finger on a touch screen | A stick that rests wherever the finger first touched (touch screens have no keys) |
| `Shift` | Faster |
| `Space` | Slower; the carpet and the dragon slow right down to a hover |
| `Q` `E` | Slide sideways (the carpet and the dragon, while hovering) |
| `Esc` or `P` | Pause and the menu: vehicle, inverted pitch |
| `R` | Back to the starting point |
| `V` | Switch between the plane, the magic carpet and the dragon |
| `T` | The tuning panel |

A phone has no keys. Where a finger is the only pointer, the start card, the hints at the bottom of the view and the pause menu say what a finger does and leave the keys out (`touchOnly` and `pointerOnly` in `components/sim/FlightHud.module.css`). By finger there is steering only: the vehicle is changed from the pause menu, and nothing changes its speed. In a short window, such as a phone held sideways, the cards are laid out tighter so that they fit without scrolling.

The dragon flies the same model as the others; only its body is different. Its head is the vehicle, and its body is laid along the path the head has flown (`sim/flight/path.ts`, `sim/flight/dragon/body.ts`), so in flight it follows the head through every turn. When the dragon slows to a hover the path is no longer left where it was flown: the head drags it round behind itself like a rope, so turning on the spot, rising or sliding swings the body round instead of folding the neck back over it.

The flight model is arcade: the controls set where the nose should go and smoothing takes it there, the wings and the nose level themselves when let go, and there is no stall. Nothing else steers: the vehicle does only what the pilot asks. The edge of the world and the ceiling hold it in like soft walls, slowing it against them without turning it, and a notice tells the pilot to turn back. A scrape bounces; a head-on hit fades out and puts the vehicle back on a safe stretch of its own path.

A vehicle is a set of numbers in `sim/flight/profile.ts`. The tuning panel changes them while flying and keeps the changes in the browser (`localStorage`, under `fly:tuning:<vehicle>`; the menu's choices are under `fly:options`). "Copy settings" puts the changed values on the clipboard, ready to become the defaults in `profile.ts`.

## Checking the flight model

The model is plain arithmetic with no three.js in it, so it can be flown without a browser:

```
npm run sim:flight-check
```

This flies scripted inputs for a few hundred simulated minutes in about twenty seconds and checks what the model promises: level flight stays level, a held turn is steady, nothing steers the vehicle but the pilot (flown hands off at a pillar it holds its line until it hits; low among Zhangjiajie's pillars, using the baked rock in `public/sim/zhangjiajie/`, all three vehicles keep their heading until they touch rock and are never left inside it), the edge of the world holds the vehicle in without turning it, a crash puts the plane back somewhere safe, the same inputs give the same flight. It also checks that the dragon's body lies on the flown path at its full length, and that turning on the spot, rising or sliding never folds it. The walk is arithmetic too (`sim/walk/motion.ts`), so the same script walks Zhangjiajie's gate. It knows nothing of how the gate is laid out: it reads where the walk starts, its floor, the ticket and the plane, finds its own way across the floor, and walks it with the keys to within reach of the ticket booth and then of the plane, which must take under a minute (35 seconds at a run). From where the walker stood every few seconds of that, from the booth and from round the plane, it then runs off every way: the walker must stay on the floor and be able to walk away again. It walks at a slant into an edge lying each way round the compass, which the walker must slide along as fast as a slide would be. And it walks twice with the same keys, which must end in the same place. The camera on foot (`sim/walk/camera.ts`) is followed as well, with a stand-in for the page's camera. For this the script does read the gate's layout (`sim/worlds/zhangjiajie/gate.ts`), for where the stairs are and who stands on them. It goes down the stairs at a walk and at a run, from the top and from just below each person standing on them, and turns round on the stairs, beside their wall, on the landing and at their foot, in a wide window and on a phone held upright. The camera's height and its distance from the walker must not jump from one frame to the next, and on the way down the bottom of its view must not reach the steps nearer than the near plane, which would show what lies under them. The plane's run from the gate is arithmetic as well (`sim/flight/takeoff.ts`). At a made-up gate the script follows a run step by step: it must start standing where the plane waits, never lose speed, sink or jump, keep the nose along its path, leave the ground before the ground ends, and end at the takeoff point at speed, from where the flight model must carry on without a jolt, climb away and level off. Gates without room for a run (too short, off to the side, too little ground, someone standing on it, too high, rock in the way) must each be told why. At Zhangjiajie's own gate it lays the run out against the baked rock and, run or no run, flies on hands off from the takeoff point, which must not touch rock. It needs Node 22.18 or newer, which runs TypeScript files directly.

## Checking frames

Because the seed and the clock can be fixed, a frame can be reproduced exactly. Each world lists named camera poses (`bookmarks`), and the check script captures one frame at each:

```
npm run sim:verify -- --world greybox
npm run sim:verify -- --world zhangjiajie --refs ~/Pictures/zhangjiajie-refs
```

It writes the frames, a sheet that shows each frame beside its reference photo, and a report to `.sim-verify/`. It needs the site running, and Playwright: where Playwright is not already installed, the script says how to install it. On a machine with a real GPU add `--headed --channel chrome`, since headless browsers usually draw in software. Every option is described at the top of `tools/sim-verify/verify.mjs`.

## Checking the walk in the page

Where a world has a walk to the plane, one script goes through the whole visit in the page as a visitor would:

```
npm run sim:walk-check -- --world zhangjiajie --quality low
```

It knows nothing of how the world lays the walk out. It asks the page where the walk starts, for its floor, the ticket and the plane, finds a way across the floor (`tools/sim-verify/way.mjs`, which `sim:flight-check` uses too) and holds the keys that walk it, with the clock stepped by hand so that it goes the same way every time. It checks that the plane cannot be boarded without a ticket, presses `E` for the ticket at the booth and `Enter` to board at the plane, watches the plane's run from the gate (or says why the gate has none), flies on hands off for a few seconds, which must not touch rock, and comes back to walk again from the pause menu. A frame of the page is saved at each stop and every few seconds of the walk, to `.sim-verify/walk/`, so the same run also shows how the walk looks. It needs the site running and Playwright, and takes about half a minute at low quality in a browser that draws in software. Every option is described at the top of `tools/sim-verify/walk-check.mjs`.

## window.__sim

Available in development and with `?debug=1`, for scripts and for the browser console.

| Call | What it does |
| --- | --- |
| `await __sim.ready` | Resolves once the world is loaded and the first frame is on screen |
| `__sim.info()` | Graphics API, GPU, draw calls, triangles, frame times, camera pose |
| `__sim.bookmarks()` | The world's camera bookmarks |
| `__sim.gotoBookmark(name)` | Puts the camera at a bookmark and pauses the simulation |
| `__sim.setCamera(position, target, fov?)` | Puts the camera anywhere |
| `__sim.pause()`, `__sim.resume()` | Stops and restarts the simulation |
| `__sim.setTime(seconds)` | Freezes the world clock; `null` lets it run |
| `__sim.step(seconds)` | Advances the simulation by an exact amount, in fixed steps |
| `__sim.perf()`, `__sim.perfReset()` | With `perf=1`: average milliseconds a frame since the last reset, on the main thread by part and on the graphics chip by render pass |
| `__sim.perfSet(pattern, { visible, castShadow })` | With `perf=1`: hides or shows every object whose name contains `pattern`, or stops or starts it casting shadows, to measure what it costs. Hiding moves the objects onto a layer no camera draws, since the scenery sets `visible` itself every frame. Returns the names changed |
| `await __sim.perfDraws()` | With `perf=1`: the draw calls and triangles of the next frame, by render pass and object, most triangles first |
| `await __sim.renderOnce()` | Draws one frame now and waits until it is on screen. From then until `resume()`, a paused view is drawn only when asked or when something changes, so a script gets exactly the frames it asks for |

With a flight in progress there is also `__sim.flight`, for flying by script:

| Call | What it does |
| --- | --- |
| `__sim.flight.state()` | Position, attitude (degrees), speed, height, how close rock is (`proximity`) and the edge (`edge`), how far the view is turned (`lookYaw`, `lookPitch`), and the share of the run from the gate that is done (`takeoff`: 1 once the flight is the pilot's) |
| `__sim.flight.setInput({ turn, pitch, throttle, strafe })` | Flies with these controls, each from -1 to 1, instead of the keys and the pointer; `null` hands control back |
| `__sim.flight.place(x, y, z, yaw)` | Puts the vehicle somewhere, level, at cruise speed |
| `__sim.flight.reset()` | Back to the starting point |
| `__sim.flight.setVehicle(id)` | `"plane"`, `"carpet"` or `"dragon"` |
| `__sim.flight.setTuning(key, value)` | Changes one value of the vehicle's profile |
| `__sim.flight.setLook({ yaw, pitch })` | Holds the view turned this far around the vehicle (degrees: positive yaw turns it left, positive pitch raises it above), as the mouse would; `null` lets it swing back |

With the visit starting on foot there is also `__sim.walk`, for walking by script:

| Call | What it does |
| --- | --- |
| `__sim.walk.state()` | The stage (`walking`, `boarding` or `flying`), where the walker stands, their heading (degrees) and speed, whether they have the ticket, what they can do where they stand (`prompt`), and how far the view is faded |
| `__sim.walk.setInput({ forward, turn, run })` | Walks with these controls (`forward` and `turn` from -1 to 1, positive `turn` to the right) instead of the keys and the pointer; `null` hands control back |
| `__sim.walk.place(x, z, heading)` | Puts the walker on the floor at a spot, facing `heading` (radians: 0 north, positive left) |
| `__sim.walk.use()` | What `E` does |
| `__sim.walk.board()` | Straight into the air at the gate's takeoff point, without the walk, the fade or the plane's run along the ground |
| `__sim.walk.restart()` | Back to the plaza, on foot, without a ticket |
| `__sim.walk.hop()` | The walker's little jump for joy, as on taking the ticket and on boarding |
| `__sim.walk.setLook({ yaw, pitch })` | Holds the view turned around the walker (degrees), as the mouse would; `null` lets it swing back |
| `__sim.walk.showFloor(true)` | Draws the floor the walker may stand on as a chequered sheet, to check it against the drawn plaza, stairs and gate, and the landmark as a bright marker |
| `__sim.walk.route()` | The walk as the world lays it out (`start`, `ticket`, `plane`, `takeoff`, and `landmark` or null), with the walker's own measures (`walker`: speeds, the room they need, the highest step) |
| `__sim.walk.floorAt(x, z)` | The floor's height at a spot, or null where the walker may not stand |

A flight starts paused behind its start card. For an exact, repeatable flight, keep it paused and step it: `__sim.pause()`, `__sim.flight.setInput({ turn: 1 })`, then `__sim.step(1 / 60)` as many times as needed and `await __sim.renderOnce()`.
