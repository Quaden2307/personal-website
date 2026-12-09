# Flight simulator

The simulator behind `/fly`: a small plane, a magic carpet or a Chinese dragon flying through Zhangjiajie's sandstone pillars, and before the flight a short walk to the plane: across a plaza to a ticket booth, up the stairs to the gate, and aboard. It is plain TypeScript on three.js (`WebGPURenderer`, with its automatic WebGL 2 fallback). React is only used for the page around the canvas.

## Layout

| Folder | What lives there |
| --- | --- |
| `sim/index.ts` | The front door: `startSim()` starts the simulator and, unless the page was opened with `bm=` or `fly=0`, a flight, with the walk to the plane before it where the world has one and the page asks for it |
| `sim/core/` | Start-up, the renderer, the frame loop, URL options, debug hooks, and `types.ts`, the contract every other part is written against |
| `sim/flight/` | The flight model (`model.ts`), the vehicles as sets of numbers (`profile.ts`), what they look like (`vehicle-mesh.ts`, the plane in `plane.ts`, the dragon in `dragon/`), how they are lit (`lighting.ts`), the path flown lately (`path.ts`), which the dragon's body follows, and `session.ts`, which ties one flight together |
| `sim/walk/` | The walk to the plane: how the walker moves and what they may stand on (`motion.ts`), the little cone-and-ball people (`figure.ts`), the walker and their shadow (`walker.ts`), the camera that circles them (`camera.ts`), where a visitor stands still on the walk, as views for the frame study to time (`views.ts`), and `session.ts`, which runs the visit from the plaza until the plane has taken off and then hands the frame loop to the flight |
| `sim/input/` | Keyboard, mouse, trackpad, touch and game controllers |
| `sim/audio/` | The sounds (`sound.ts`), made in the browser from noise and plain waves: nothing is loaded |
| `sim/camera/` | The chase camera, and looking around with the mouse (`look.ts`) |
| `components/sim/` | The page around the canvas: loading, the start card, the walk's prompts and ticket, speed and height, the pause menu and the tuning panel |
| `sim/worlds/<id>/` | One folder per world. `greybox` is a plain test valley; `zhangjiajie` is the real setting. Its gate, where the visit starts on foot, is laid out in `gate.ts` (the arch, the stairs, the plaza, the booth, the people and the floor the walker may stand on; it imports nothing, so the bake and the checks load it too), built and drawn by `gateMasonry.ts`, `gateMaterials.ts` and `gateScene.ts`, brought to life by `gateLife.ts` (the ribbons on the balustrades, the birds, and the pigeons on the plaza that fly up when the walker comes at them) `gateFalls.ts` (the waterfall on the cliff left of the stairs, hung down the face from the collision data) and `gateButterflies.ts` (butterflies over the shrubs beside the stairs that dart off when the walker comes near), planted by `gateUndergrowth.ts` (low shrubs of leaf cards on the banks beside the stairs, where the forest is cleared), and lit by `gateGlow.ts`; the mountain the arch goes through is baked with the rest of the rock (`tools/worldgen/lib/gate.mjs`) |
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
- A world that wants the visit to start on foot describes the walk in `WorldModule.walk` (`WalkToPlane` in `sim/core/types.ts`): where the walker starts, the floor they may stand on, where the ticket is taken, where the plane waits and where it takes off from, and optionally a `landmark` (the middle of the gate's opening) that the visit's first view is tilted to show, the built things the camera must keep out of (`solids`: boxes, for a booth's walls and for roofs), how high what stands on the floor is where a jump could land on it (`top`: a lantern, a table, a person's head; left out, whatever stands on the floor is a wall up to the sky), what hangs over the floor (`headroom`, measured up from the floor or from a top: a jump stops under it), how a spot is lit where the sun and the sky are not the whole of it (`light`: the share of the sky's light that reaches it, and the light that comes from every side instead, as in a passage under a mountain; it must say the sun and the sky are all there is everywhere else, the air included, as vehicles are lit by it too), and what the people about the walk say (`voices`: the top of each speaker's head, their lines, and optionally the lines they say once the walker has the ticket, how near the walker must come and how long they wait before speaking). The world draws the place and its people; `sim/walk/` draws the walker and the waiting plane, and the page the people's bubbles. The walker takes the world's own lights, like the scenery, and on top of them what `light` says of the spot they stand on, as do the waiting plane and any vehicle flown through such a spot (`VehicleLighting.lightBy`: less of the sky in their reflections, and the light from every side), and draws their own shadow on the ground; the plane's shadow on the ground under it comes from the vehicle's own sun (`VehicleLighting.groundShadow`), so the floor under the plane must be flat. Under the plane there is also a dark patch where its wheels touch and its body hangs low (`sim/flight/contact.ts`), which is there in the shade too. On foot the camera draws from 10 cm (`NEAR` in `sim/walk/camera.ts`), so that the walker can be seen from close by and the world through their eyes; the world's own near plane is put back for the flight, and a world whose fog or anything else depends on the near plane should read it from the camera each frame. The walk's camera comes in closer rather than look through anything: the floor (it stays 25 cm above it, and above any floor within 30 cm of it), the world's rock and trees, the waiting plane and the world's `solids`. Over the floor itself it takes the way to be open, whatever the world's distance field says: a baked field is too coarse for a stairway cut into rock. So anything the camera should stay out of that stands on or hangs low over the floor must be one of the `solids`. A stretch without floor no wider than 1.5 m is taken to be something standing on the floor (a person, a lantern), which the camera passes through, though no lower than the floor they stand on; past the floor's last edge it does not drop below the floor's level at once, only by half a metre for each metre out, so it stays out from under a terrace beside its wall.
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

Where the world has a walk to the plane, as Zhangjiajie does, the visit starts on foot on the plaza below the gate. The walker needs a ticket from the booth before the plane will take them; with it, they climb the stairs, walk up to the plane waiting in the gate, and board. The view fades out, and fades in again behind the plane, which runs along the gate's floor gathering speed, raises its nose, lifts off, and is the pilot's from the gate's takeoff point.

The controls are Roblox's, and so are the numbers behind them at its scale of 28 cm to a stud (`sim/walk/motion.ts`, `sim/walk/camera.ts`, `sim/input/controls.ts`): a walk of 16 studs a second, a jump of 50 studs a second under a gravity of 196.2, the camera 12.5 studs behind the head to start with, half a degree of turn for each pixel the mouse moves.

| Control | What it does |
| --- | --- |
| `W` `A` `S` `D` | Move, against the way the view looks: `W` into the picture, `S` out of it, `A` and `D` across it. The walker turns to face the way they go |
| The up and down arrows | The same as `W` and `S` |
| The mouse, moved | Look around. No button is held: the page takes hold of the mouse when the walk starts, and `Esc` gives it back and pauses. Until the browser lets the page have it (it asks on a click or a key press, and a note on the page says so), dragging with a button held looks around instead. A browser will not hold the mouse again for a second or so after `Esc`, so a walk resumed sooner than that takes the mouse when that time is up |
| The left and right arrows | Turn the view, 120 degrees a second |
| The wheel, or two fingers on a trackpad | Zoom. Each click takes the camera a stud and a third of the rest nearer; nearer than a stud is first person, through the walker's own eyes, who then face the way the view looks and step sideways with `A` and `D`. `I` and `O` zoom too |
| `Space` | Jump: 1.8 m up, and again on landing for as long as it is held |
| `Shift` | Run (this one is not Roblox's: the plaza is wide) |
| `E` or `Enter`, or a click while the page holds the mouse | Use what is in reach: take the ticket at the booth, board at the plane. A prompt shows when there is something to use, and can be tapped instead |
| A thumb on the lower left of a touch screen | A stick that rests where the thumb first touched: push it to move, all the way out to run |
| A finger anywhere else on a touch screen | Dragged, it looks around; two fingers moved apart or together zoom. A button at the bottom right jumps. Played by finger the camera is Roblox's touch-screen one ("Follow"): two seconds after the view was last turned by hand it swings round after a walker who goes across it, as if it watched them go from where it stood, though not for one going nearly straight into or out of the picture, and never in first person. With a mouse nothing turns the view but the hand ("Classic") |
| `/`, or the Chat button at the top | Chat, as in Roblox: a bar opens at the top left; `Enter` (or a phone keyboard's send) says what was typed, in a bubble over the walker's head, and `Esc` closes the bar unsaid, without pausing. While the bar is open the keys type and the walker stands still; the mouse still looks around. People near the walker answer a hello, thanks or a goodbye |
| `/e wave`, `/e point`, `/e cheer`, `/e laugh`, `/e dance`, `/e dance2` or `/e dance3`, said in the chat | One of Roblox's chat emotes, played by the walker as well as a figure without arms can (`sim/walk/emotes.ts`): a waggle of the head for a wave, a lean toward where they face for a point, two jumps for a cheer, a shake with the head thrown back for a laugh, and three dances: a sway, a twirl and a bounce. As in Roblox the dances go on until the walker moves or jumps, and the others play once; nothing goes up in a bubble. `/emote` works as `/e` does, and a name that is none of these brings a note listing them |
| `.`, or the Emotes button at the top | Roblox's emote wheel: the emotes in eight slots round the middle of the view, the first at the top and the rest going round clockwise (the eighth is empty). Point at one and click, press its number, or tap it; it plays and the wheel closes. With the page holding the mouse, moving it moves a pointer over the wheel instead of the view. `.` again, `Esc` (without pausing) or a click outside it closes it unplayed. The keys still walk while it is open |
| `Esc` or `P` | Pause and the menu: back to the start, how fast the mouse or a finger turns the view (`Look speed`, kept between visits; 1.0 is Roblox's own), and the sound on or off |
| `R` | Back to where the walk starts, without a ticket |
| `M` | Sound off or on, kept between visits. The Mute button at the top of the view does the same |

A game controller plays the walk as it plays Roblox, with Roblox's own numbers (`pollPad` in `sim/input/controls.ts`). Buttons are named as on an Xbox controller; the browser reads every controller in its standard layout, where A is the bottom face button (Cross on a PlayStation one). A browser shows the page a controller only once one of its buttons has been pressed.

| On a controller | What it does |
| --- | --- |
| The left stick | Move, as `W` `A` `S` `D` do, by as much as it is pushed once it is past a fifth of its travel |
| The right stick | Turn the view: nothing within a tenth of the middle, then on Roblox's curve, (e^2x − 1) / (e^2 − 1) of the rest, up to 240 degrees a second across at full tilt and 0.77 of that up and down, times `Look speed` |
| The right stick pressed in (R3) | Zoom in steps between first person, 10 studs and 20 studs, as Roblox does: in to the furthest of them that the camera is more than halfway past on the way out to the next, and from first person back out to 20. From where the walk starts that goes first person, 20, 10, first person |
| `A` | Jump. On the start card and in the pause menu it presses the button picked there, which is the one that starts or resumes until another is picked |
| `R2`, held | Run |
| `X` | Use what is in reach (Roblox's button for a prompt) |
| `Y` | Open the emote wheel. While it is open the left stick points at a slot instead of walking (pushed past half way; let go, the slot stays picked), `A` plays it, and `B` or `Y` closes it |
| `Start` | Pause |
| `Back` | Back to where the walk starts |
| The D-pad, or the left stick, on a card | Pick a button, a slider or a box on the start card or the pause menu, as on a console: up and down to the row above or below, left and right along the row. Left and right move a slider. Held, it moves on again after 0.4 s and then every 0.12 s |
| `B` | Close the pause menu |

While a controller is what was last played with, the start card, the hints, the prompt and the pause menu name its buttons; a key, a click or a finger takes them back to keys and fingers.

The walker keeps to the floor the world allows, with a little room all round, in the air as on the ground, and slides along its edges and walls. A step up to 45 cm high is walked up, and the walker and the view are drawn climbing it over a moment rather than jolting; anything higher is a wall unless a jump clears it; a drop is walked off and fallen down. What stands on the floor is solid only up to its top, as a part is in Roblox, where the world gives one (`WalkToPlane.top`): a jump carries the walker over a lantern or a child, or lands them on top of it, or on a table or someone's head, from where they walk off and drop. A jump may land them on something up to a step higher than their feet had got to, as a Roblox character's legs catch a ledge, and that is drawn as a climb too. Their shadow stays on the floor round what they stand on. The camera circles the walker's head and, with a mouse, never turns by itself (played by finger it follows the walker round, as Roblox's does on a touch screen): only the visit's first view is chosen for the visitor, behind the walker and tilted so that the world's landmark, where it names one, is in the picture above their head. In a window taller than it is wide the camera starts twice as far back. Whatever comes between the camera and the walker brings it in closer at once, and it eases out again when the way is clear; with the camera within 1.25 studs of their head the walker shows by half or less, fading on Roblox's own curve and at its pace, and in first person only their shadow is drawn. Once in the air, `R` starts the flight again from the gate's takeoff point, and the pause menu has "Walk from the plaza again".

The people about the walk talk as Roblox's characters chat, in a white bubble over their heads (`sim/walk/voices.ts`; the page draws the bubbles where the walk says, in `components/sim/FlightHud.tsx`). Someone says a line as the walker comes within reach of them (4.5 m unless the world says otherwise, after a moment if the world says so), and nothing more until the walker has gone 3 m beyond that and 20 s have passed; at most two of the people near the walker talk at once, and anyone else near waits for one of them to finish. A bubble stays up for 15 s, Roblox's `BubbleDuration`; a speaker's newer bubble comes in under their older ones, three at most, and only the newest points at them. As in Roblox the bubbles are drawn over everything, and their size on the screen does not change with distance: further than 40 studs from the camera a speaker's bubbles turn into one bubble of dots (`MinimizeDistance`), and beyond 100 studs none is drawn (`MaxDistance`). Taking the ticket has whoever is within reach and has a line for it say it at once, under what they said before. What the walker says in the chat goes up over their own head by the same rules, cut to Roblox's 200 characters; a greeting is answered a moment later by the two people nearest them, and thanks or a goodbye by the nearest, if they are within 6 m or their own reach, each a little differently. The nearer a speaker is to the camera, the more of their bubbles is drawn over others'. When the walker waves, cheers or dances, a world's people may join in: at Zhangjiajie's gate everyone within 8 m of the walker does, each a beat after them, falling into it and out of it again over a moment, except whoever has the walker on their head. At Zhangjiajie's gate the ticket seller calls the walker to the window and wishes them a good flight, the people on the plaza, the stairs and the floor say what they see, someone on the upper flight reminds a walker without a ticket where the booth is, and the attendant by the plane asks for the ticket or welcomes the walker aboard.

## Flying

With `walk=0`, or in a world without a walk, the flight starts in the air at the world's starting point.

| Control | What it does |
| --- | --- |
| `W` `A` `S` `D` or the arrow keys | Climb, turn left, dive, turn right. The keys are all the steering there is |
| Left mouse button held, and the mouse moved | Look around the vehicle. Let go and the view swings back behind it. Works while paused too |
| A finger on a touch screen | A stick that rests wherever the finger first touched (touch screens have no keys). Two buttons at the bottom right, held, are `Shift` and `Space`: faster and slower |
| `Shift` | Faster |
| `Space` | Slower; the carpet and the dragon slow right down to a hover |
| `Q` `E` | Slide sideways (the carpet and the dragon, while hovering) |
| `Esc` or `P` | Pause and the menu: vehicle, inverted pitch, sound |
| `R` | Back to the starting point |
| `V` | Switch between the plane, the magic carpet and the dragon |
| `T` | The tuning panel |
| `M` | Sound off or on |

| On a controller | What it does |
| --- | --- |
| The left stick | Steer, as `W` `A` `S` `D` do, past a little dead zone in the middle |
| The right stick | Look around the vehicle, up to 150 degrees a second. Let go and the view swings back |
| `R2`, `L2` | Faster, slower, by as far as they are pressed. `L2` brings the carpet and the dragon down to a hover |
| `R1`, `L1` | Slide right, left (the carpet and the dragon, while hovering) |
| `Y` | Switch vehicle |
| `Start` | Pause. The pause menu is played as on foot: the D-pad picks, `A` presses, `B` closes it |
| `Back` | Back to the starting point |

A controller that can shake does, where the browser lets it: hard in a crash, a short buzz on a scrape.

A phone has no keys. Where a finger is the only pointer, the start card, the hints at the bottom of the view and the pause menu say what a finger does and leave the keys out (`touchOnly` and `pointerOnly` in `components/sim/FlightHud.module.css`). By finger a finger steers and the Faster and Slower buttons change speed (Slower brings the carpet and the dragon down to a hover); the vehicle is changed from the pause menu, and there is no sliding sideways. In a short window, such as a phone held sideways, the cards are laid out tighter so that they fit without scrolling.

The dragon flies the same model as the others; only its body is different. Its head is the vehicle, and its body is laid along the path the head has flown (`sim/flight/path.ts`, `sim/flight/dragon/body.ts`), so in flight it follows the head through every turn. When the dragon slows to a hover the path is no longer left where it was flown: the head drags it round behind itself like a rope, so turning on the spot, rising or sliding swings the body round instead of folding the neck back over it.

The flight model is arcade: the controls set where the nose should go and smoothing takes it there, the wings and the nose level themselves when let go, and there is no stall. Nothing else steers: the vehicle does only what the pilot asks. The edge of the world and the ceiling hold it in like soft walls, slowing it against them without turning it, and a notice tells the pilot to turn back. A scrape bounces; a head-on hit fades out and puts the vehicle back on a safe stretch of its own path.

A vehicle is a set of numbers in `sim/flight/profile.ts`. The tuning panel changes them while flying and keeps the changes in the browser (`localStorage`, under `fly:tuning:<vehicle>`; the menu's choices are under `fly:options`). "Copy settings" puts the changed values on the clipboard, ready to become the defaults in `profile.ts`.

## Sound

The sounds are made in the browser from noise and plain waves (`sim/audio/sound.ts`); none is a recording, and none is Roblox's. A browser lets a page make sound only once the visitor has clicked, tapped or pressed a key on it, so it starts with the visit. A game controller's buttons do not count: a visit started with one is silent until the next click or key press, and a note under the Mute button says so. Paused, the steady sounds fade out; with the page out of sight, or muted, there is none, and the browser's sound is stopped.

On foot the walker's sounds follow Roblox's own rules for its characters (its `RbxCharacterSounds` script): steps while they walk on the ground faster than half a stud a second with the keys or the stick pushed more than half way, a sound as they leave the ground in a jump, and a thud on landing only from a fall faster than 75 studs a second; a plain jump comes down at 50, so it lands with a step if they are walking and silently if not. Roblox loops a recording of footsteps; here each step is heard as a drawn foot comes down. Taking the ticket chimes, and boarding rushes as the view fades. Under it all is a breeze, and the plane waiting at the gate idles, faint from the plaza and filling the gate beside it (all of it within 8 m of the plane, half at 16 m, a tenth at 80). On its run from the gate the engine runs up to full power, and in the air it follows the throttle. Every vehicle has the wind, rising with the airspeed; rock scrapes, or crashes. The steps, the engine and the thuds are pitched so that a phone's or a laptop's speaker, which plays nothing below about 200 Hz, still plays them.

## Checking the flight model

The model is plain arithmetic with no three.js in it, so it can be flown without a browser:

```
npm run sim:flight-check
```

This flies scripted inputs for a few hundred simulated minutes in about twenty seconds and checks what the model promises: level flight stays level, a held turn is steady, nothing steers the vehicle but the pilot (flown hands off at a pillar it holds its line until it hits; low among Zhangjiajie's pillars, using the baked rock in `public/sim/zhangjiajie/`, all three vehicles keep their heading until they touch rock and are never left inside it), the edge of the world holds the vehicle in without turning it, a crash puts the plane back somewhere safe, the same inputs give the same flight. It also checks that the dragon's body lies on the flown path at its full length, and that turning on the spot, rising or sliding never folds it. The walk is arithmetic too (`sim/walk/motion.ts`), so the same script walks. On a made-up floor it checks that the keys move the walker against the view at Roblox's speed with the walker turning to face the way they go, and that a jump is Roblox's: its height and its length, again on landing while Space is held, stopped by a roof, onto a ledge too high to walk up, and down a drop. Then it walks Zhangjiajie's gate. It knows nothing of how the gate is laid out: it reads where the walk starts, its floor, the ticket and the plane, finds its own way across the floor, and walks it as someone at the keys and the mouse would, looking where they mean to go and holding `W`, to within reach of the ticket booth and then of the plane, which must take under a minute (35 seconds at a run). From where the walker stood every few seconds of that, from the booth and from round the plane, it then runs off every way, on foot and jumping all the way: the walker must stay over the floor and be able to walk away again. Under every roof on the plaza it jumps, from the floor and from the tables and heads under the pavilions' roofs, and the head must stay under the roof. At every lantern, table and person a jump can reach it jumps from a few steps off and lets go over it: the walker must land on top, and walk back off onto the floor; and running, it must jump clear over every lantern and child with floor beyond them. It walks at a slant into an edge lying each way round the compass, which the walker must slide along as fast as a slide would be. And it walks twice with the same keys, which must end in the same place. The people's chat (`sim/walk/voices.ts`) is checked on people standing about a made-up floor: nobody speaks to a walker out of reach, someone speaks as the walker comes near and not again on coming straight back, but does after a while away, someone who waits before speaking waits, of three together two speak at once and the third when one has finished, whatever is still up behind the walker, and the ticket brings its line at once under the question, with three bubbles of one speaker at most. The walker's chat is checked there too: spaces are tidied and a message of spaces alone is not said, words that are no greeting go unanswered, a greeting is answered by the nearest after a moment and the next nearest after them, differently, and by nobody further off, thanks and a goodbye by the nearest alone, nothing is answered out of reach or after boarding, and a message is cut to 200 characters. The emotes (`sim/walk/emotes.ts`) are checked as arithmetic: `/e` and `/emote` with each of Roblox's names play it, whatever the case or the spaces round it, a name that is none of them is told apart from chat, every emote comes in from standing still without a jolt and moves the figure smoothly, never below the floor, the dances go on and the others end standing as they began. Then every emote is stopped part way through, and followed by every other (the twirl at a dozen angles round), and a few hundred more come at random, some quicker than the figure can ease out of the last: on the walker, and on people joining in up to 0.75 s behind, nothing may jolt, a turn goes back the shorter way round, and once stopped the figure stands as it did. The emote wheel must hold the emotes in order from the top going round clockwise with its last slot empty, and a pointer must pick the slot it points at, up to just short of half way to the next, and none from the middle. At Zhangjiajie's gate every line must fit a bubble and come from a person's height above the floor round its speaker, and on the visit as walked the seller must call out before the ticket and speak as it is taken, people on the stairs must speak, the attendant must welcome a walker with a ticket aboard and never ask them for one, and never more than two of the people near the walker talk at once. The camera on foot (`sim/walk/camera.ts`) is checked as well, with a stand-in for the page's camera. The visit must open with the camera behind the walker, 12.5 studs back, the landmark in the picture. The wheel must take it through Roblox's steps to the walker's eyes and out again, on a spring that never overshoots, and a wall must bring it in at once; all of the walker must show until the camera is within 1.25 studs of their head. Played by finger the camera must follow the walker as Roblox's does on a touch screen: not within 2 s of a turn by hand, along the line from where it stood to the walker's head, not for a walker going within about 12 degrees of straight on, and never in first person; with a mouse, never. For the rest the script does read the gate's layout (`sim/worlds/zhangjiajie/gate.ts`), for where things stand. From nineteen places (in the open, hard by the booth, under the pavilions, on the stairs, by the plane, and up on a lantern, a table and someone's head) it turns the view every 15 degrees and tilts it from 80 degrees up to 80 down, in a wide window and on a phone held upright: the camera must stay above the floor, out of the rock, out of everything built and never behind it, and the bottom of its view must not reach floor nearer than the near plane, which would show what lies under it. And it follows the walker up and down the stairs, walking, running and jumping, with the view looking either way: climbing with the view from above, the camera must hold its distance. The plane's run from the gate is arithmetic as well (`sim/flight/takeoff.ts`). At a made-up gate the script follows a run step by step: it must start standing where the plane waits, never lose speed, sink or jump, keep the nose along its path or up to 6 degrees above it, raise it that far before the wheels leave the ground (as a pilot does) and turn it smoothly, leave the ground before the ground ends, and end at the takeoff point at speed with the nose along the path, from where the flight model must carry on without a jolt, climb away and level off. Gates without room for a run (too short, off to the side, too little ground, someone standing on it, too high, rock in the way) must each be told why. At Zhangjiajie's own gate it lays the run out against the baked rock and, run or no run, flies on hands off from the takeoff point, which must not touch rock. It needs Node 22.18 or newer, which runs TypeScript files directly.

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

It knows nothing of how the world lays the walk out. It asks the page where the walk starts, for its floor, the ticket and the plane, finds a way across the floor (`tools/sim-verify/way.mjs`, which `sim:flight-check` uses too) and walks it as someone at the keys and the mouse would, turning the view to look where they mean to go and holding `W`, with the clock stepped by hand so that it goes the same way every time. It checks that the plane cannot be boarded without a ticket, that the view turns as asked and `W` then goes into the picture, that the walker jumps, and that the view winds in to their own eyes and out again; it presses `E` for the ticket at the booth and `Enter` to board at the plane, watches the plane's run from the gate (or says why the gate has none), flies on hands off for a few seconds, which must not touch rock, and comes back to walk again from the pause menu. A frame of the page is saved at each stop and every few seconds of the walk, to `.sim-verify/walk/`, so the same run also shows how the walk looks. It needs the site running and Playwright, and takes about half a minute at low quality in a browser that draws in software. Every option is described at the top of `tools/sim-verify/walk-check.mjs`.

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
| `__sim.walk.state()` | The stage (`walking`, `boarding` or `flying`), where the walker stands, their heading (degrees) and speed, whether their feet are on the floor (`grounded`), the height of what is under them (`ground`: the floor, or the top of what they stand on) and how many times they have jumped (`jumps`), whether they have the ticket, what they can do where they stand (`prompt`), how far the view is faded, and the view: which way it looks (`viewHeading`, degrees, as a heading), how far it is tilted down (`viewTilt`), how far the camera is from the walker's head and is asked to be (`viewDistance`, `viewWanted`, metres), whether it is through their eyes (`firstPerson`), whether the page holds the mouse (`mouseHeld`), and the emote the walker is playing (`emote`, or null) |
| `__sim.walk.setInput({ forward, right, run, jump })` | Walks with these controls instead of the keys and the finger: `forward` and `right` from -1 to 1, read against the way the view looks, and `run` and `jump` as Shift and Space. While it is set the wheel and the view's own keys are left alone too. `null` hands control back |
| `__sim.walk.place(x, z, heading)` | Puts the walker on the floor at a spot, or on top of what stands there, facing `heading` (radians: 0 north, positive left), with the view behind them as a visit starts with it |
| `__sim.walk.use()` | What `E` does |
| `__sim.walk.said()` | The bubbles up over people's heads, oldest first: who says each (`voice`, their place in the world's `voices`, or -1 for the walker), what (`text`) and how long it has been up (`age`, seconds) |
| `__sim.walk.say(text)` | Sends `text` in the chat, as `Enter` in the chat bar does. Returns what it did: `{ said }` with what went up in the bubble, `{ emote }` for an emote played, `{ unknown }` with the name asked for when it is none of Roblox's emotes, or null when nothing was said |
| `__sim.walk.board()` | Straight into the air at the gate's takeoff point, without the walk, the fade or the plane's run along the ground |
| `__sim.walk.restart()` | Back to the plaza, on foot, without a ticket |
| `__sim.walk.hop()` | The walker's little jump for joy, as on taking the ticket and on boarding |
| `__sim.walk.setLook({ yaw, pitch })` | Turns the view as the mouse would, and leaves it there: to look `yaw` degrees to the left of the way the walker faces, tilted `pitch` degrees down. `null` puts it back behind the walker as a visit starts with it |
| `__sim.walk.setZoom(metres)` | Puts the camera this far from the walker's head, as the wheel would but at once; 0 is through their eyes |
| `__sim.walk.showFloor(true)` | Draws the floor the walker may stand on as a chequered sheet, to check it against the drawn plaza, stairs and gate, and the landmark as a bright marker |
| `__sim.walk.route()` | The walk as the world lays it out (`start`, `ticket`, `plane`, `takeoff`, and `landmark` or null), with the walker's own measures (`walker`: speeds, the room they need, the highest step) |
| `__sim.walk.floorAt(x, z)` | The floor's height at a spot, or null where the walker may not stand |
| `__sim.walk.topAt(x, z)` | The height of the top of what stands on the floor at a spot, if a jump can land on it, or null |

With a flight there is also `__sim.sound`:

| Call | What it does |
| --- | --- |
| `__sim.sound.state()` | Whether the sound has started (`context`: `none` until the visit's start unlocks it, then `running`, or `suspended` while muted or out of sight), whether it is muted or paused, what the steady sounds are asked to do (`scene`: how much of the plane's engine reaches the camera, how hard it works, the airspeed, the breeze) and how many times each one-off sound has been heard (`played`) |
| `__sim.sound.meter()` | How loud what comes out is over the last 43 ms, as its root mean square and its peak |
| `await __sim.sound.render(what, seconds, value?)` | One sound (a name from `__sim.sound.names()`, with the number that goes with it: see `SoundName` in `sim/audio/sound.ts`) or `seconds` of the steady sounds in a scene, made away from the speakers: the samples at 48 kHz as 32-bit floats, in base64, for a script to measure |

A flight starts paused behind its start card. For an exact, repeatable flight, keep it paused and step it: `__sim.pause()`, `__sim.flight.setInput({ turn: 1 })`, then `__sim.step(1 / 60)` as many times as needed and `await __sim.renderOnce()`.
