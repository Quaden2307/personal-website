#!/usr/bin/env node
// Measures where the flight simulator's frame time goes, on the machine it runs on.
//
// Opens the site with ?perf=1 (see sim/core/perf.ts), flies the plane along a
// few fixed stretches of Zhangjiajie, and reads the frame timer: time between
// frames, the main thread's share by part, and the graphics chip's time by
// render pass. With --study it also hides each heavy part of the scenery in
// turn, then stops it casting shadows, and measures again, so the difference
// is what that part costs; and it reloads with multisampling off and with one
// pixel per CSS pixel to show what those cost.
//
// Run it on a real GPU, in a window: frame times from a software renderer say
// nothing about a real machine.
//
//   npm run build && npx next start               (in one terminal)
//   npm run sim:perf -- --headed --channel chrome --study
//
// Options
//   --url <address>       Where the site is running              (http://localhost:3000)
//   --world <id>          World to load                          (zhangjiajie)
//   --qualities <a,b>     Quality tiers to measure, in turn      (high)
//   --views <a,b>         Stretches to fly, by their names in VIEWS below (all of the world's)
//   --seconds <n>         How long to measure each stretch       (6)
//   --warm <n>            How long to fly first, unmeasured      (2.5)
//   --size <WxH>          Window size in CSS pixels              (1512x900)
//   --screen <n>          Screen pixels for each CSS pixel: 2 is a Mac's own screen, and headless Chrome has 1 if not told
//   --headed              Show the browser window (on a Mac, --channel chrome has the real GPU without it)
//   --channel <name>      Browser to drive, such as chrome       (Playwright's own Chromium)
//   --study               Also measure each part of the scenery, multisampling and pixel ratio
//   --out <file>          Where to write every number as JSON    (.sim-verify/perf.json)
//
// The clock is frozen (t=40) so the resolution governor stays off and every
// run draws the same number of pixels.

import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    world: { type: "string", default: "zhangjiajie" },
    qualities: { type: "string", default: "high" },
    views: { type: "string" },
    seconds: { type: "string", default: "6" },
    warm: { type: "string", default: "2.5" },
    size: { type: "string", default: "1512x900" },
    screen: { type: "string" },
    headed: { type: "boolean", default: false },
    channel: { type: "string" },
    study: { type: "boolean", default: false },
    out: { type: "string", default: ".sim-verify/perf.json" },
  },
});

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  console.error("Playwright is not installed. Install it with: npm install --no-save playwright");
  process.exit(2);
}

/** Straight stretches of each world, each clear of rock for at least 14 s at the plane's cruise speed. */
const STRETCHES = {
  zhangjiajie: {
    // The start: over the south rim, toward the pillars.
    spawn: [40, 380, 1700, 0],
    // High over the middle of the valley, the pillars below.
    valley: [0, 520, 1500, 0],
    // At tower height among the hero pillars, 40 m from the nearest rock.
    among: [221, 206, 1010, 1.478],
  },
  canyon: {
    // The start: over the rim, down into the gorge.
    spawn: [170, 400, 1900, 0.35],
    // Between the walls, as high as their ledges.
    gorge: [-200, 230, 1100, 5.76],
    // Low in the inner gorge, over the river.
    river: [400, 70, -200, 2.618],
    // Down the length of the slot, between its walls.
    slot: [1156, 245, 600, 0.18],
  },
  volcano: {
    // The start: in from the sea, the whole island ahead.
    spawn: [535, 330, 1940, 0.28],
    // Up the valley, low over the river of lava.
    river: [-68, 190, 1260, 0],
    // Along the western cliffs, past the basalt and through the sea's arch.
    coast: [-1732, 40, 380, 0],
    // Over the crater, down to its lake of lava.
    crater: [12, 440, 340, 0.26],
  },
  ocean: {
    // The start: in from the sea, the arches and the storm ahead.
    spawn: [1240, 150, 1560, 0.42],
    // Down on the swell along the eastern cliffs, and through the first arch.
    cliffs: [1455, 22, 900, -0.055],
    // Through the gap in the wreck, out under the storm.
    wreck: [500, 26, 1000, 1.33],
    // Under the cloud, across the north.
    storm: [-300, 60, -500, 1.35],
  },
  glacier: {
    // The start: in over the frozen lake, the river of ice and the aurora ahead.
    spawn: [420, 150, 1960, 0.28],
    // In the ice, up the cave from its mouth.
    cave: [-278, 40, 1170, -0.05],
    // Low over the glacier toward the icefall, under the hanging ice.
    ice: [330, 200, 560, 0.35],
    // Down the whole of it from over the snowfield.
    snowfield: [-40, 480, -1300, 3.1],
  },
  warzone: {
    // The start: in from the sea, the whole battle ahead.
    spawn: [310, 120, 1980, 0.14],
    // Up the lane between the two lines of battleships, past the first guns as they fire.
    line: [0, 34, 1300, 0],
    // Past the burning wreck and through its smoke, toward the flagship.
    wreck: [-690, 75, 30, -0.35],
    // Over the ring of low islands and the lagoon, palms below.
    lagoon: [1240, 60, 1500, 0.12],
  },
};
/** What the plane flies at with hands off (m/s), sim/flight/profile.ts. */
const CRUISE = 50;
const VIEWS = STRETCHES[options.world];
if (!VIEWS) {
  console.error(`No stretches to fly in "${options.world}". There are some for ${Object.keys(STRETCHES).join(" and ")}.`);
  process.exit(2);
}
/** The heavy parts of the scenery, by the names their meshes carry ("=" asks for the exact name). */
const PARTS = ["crowns-230", "crowns-60", "crowns-0", "crown-sprays", "=leaf-cards", "rock-leaf-cards", "canopy_", "rock_"];

/** What headless Chrome needs to draw on the real GPU. */
const REAL_GPU = ["--enable-unsafe-webgpu", "--enable-gpu", "--use-angle=metal"];

const [width, height] = options.size.split("x").map(Number);
const seconds = Number(options.seconds) || 6;
const warm = Number(options.warm) || 2.5;
const views = (options.views?.split(",") ?? Object.keys(VIEWS)).filter((name) => VIEWS[name]);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await chromium.launch({
  headless: !options.headed,
  channel: options.channel,
  // Precise timestamps (Chrome rounds them to 0.1 ms otherwise) and the window size asked for.
  args: ["--mute-audio", "--enable-webgpu-developer-features", ...(options.headed ? [] : REAL_GPU), ...(options.screen ? [`--force-device-scale-factor=${options.screen}`] : []), `--window-size=${width},${height + 90}`],
});
const results = { started: new Date().toISOString(), runs: [] };

async function open(query) {
  const page = await browser.newPage({ viewport: null });
  page.on("pageerror", (error) => console.log(`page error: ${String(error).slice(0, 300)}`));
  const params = new URLSearchParams({ world: options.world, perf: "1", t: "40", ...query });
  await page.goto(`${options.url}/fly?${params}`, { waitUntil: "load", timeout: 300_000 });
  await page.waitForFunction(() => window.__sim?.flight, null, { timeout: 300_000 });
  await page.evaluate(() => window.__sim.ready);
  await page.click("[data-sim-begin]", { timeout: 60_000 });
  await page.evaluate(() => window.__sim.flight.setInput({}));
  // Let every vehicle's shaders get ready before anything is measured.
  await wait(4000);
  return page;
}

async function measure(page, view) {
  const [x, y, z, yaw] = VIEWS[view];
  const where = () => page.evaluate(() => (({ x, y, z }) => [x, y, z])(window.__sim.flight.state()));
  await page.evaluate(([x, y, z, yaw]) => {
    // From the beginning, and so is a battle: what is fired on the way is the same each time.
    window.__sim.flight.reset();
    window.__sim.flight.place(x, y, z, yaw);
  }, VIEWS[view]);
  await wait(warm * 1000);
  const from = await where();
  await page.evaluate(() => window.__sim.perfReset());
  await wait(seconds * 1000);
  const report = await page.evaluate(() => window.__sim.perf());
  const to = await where();
  // A plane that struck something is put back, and what was measured is another view.
  const along = ([px, , pz]) => -Math.sin(yaw) * (px - x) - Math.cos(yaw) * (pz - z);
  report.flown = [along(from), along(to)];
  if (along(from) < warm * CRUISE * 0.8 || along(to) - along(from) < seconds * CRUISE * 0.85) {
    console.log(`  ${view}: NOT FLOWN to its end: ${along(from).toFixed(0)} m and then ${(along(to) - along(from)).toFixed(0)} m, at ${to.map(Math.round)}`);
    process.exitCode = 1;
  }
  return report;
}

const fmt = (value, digits = 1) => Number(value).toFixed(digits);
function summary(label, report) {
  const top = report.passes
    .slice(0, 5)
    .map((pass) => `${fmt(pass.ms, 2)} ${pass.name}`)
    .join(" | ");
  const cpu = Object.entries(report.cpu)
    .filter(([part]) => part !== "frame")
    .map(([part, ms]) => `${part} ${fmt(ms, 2)}`)
    .join(", ");
  return (
    `${label}: ${fmt(1000 / Math.max(1e-6, report.frameMs), 0)} fps (${fmt(report.frameMs)} ms a frame), ` +
    `cpu ${fmt(report.cpuMs)} ms (${cpu}), gpu ${report.gpuTimed ? `${fmt(report.gpuMs)} ms: ${top}` : "not timed"}`
  );
}

try {
  for (const quality of options.qualities.split(",")) {
    const page = await open({ q: quality });
    const info = await page.evaluate(() => window.__sim.info());
    const screen = await page.evaluate(() => ({ dpr: window.devicePixelRatio, w: innerWidth, h: innerHeight }));
    console.log(
      `\n${quality}: ${info.backend} on ${info.gpu}; window ${screen.w}×${screen.h} at ${screen.dpr}× ` +
        `→ drawing ${Math.round(info.width * info.pixelRatio)}×${Math.round(info.height * info.pixelRatio)}`,
    );
    for (const view of views) {
      const report = await measure(page, view);
      results.runs.push({ quality, view, info: { backend: info.backend, gpu: info.gpu, pixelRatio: info.pixelRatio }, report });
      console.log(summary(`  ${view}`, report));
    }
    if (options.study && quality === options.qualities.split(",")[0]) {
      const view = views.includes("among") ? "among" : views[0];
      const base = await measure(page, view);
      console.log(summary(`  study base (${view})`, base));
      for (const part of PARTS) {
        const exact = part.startsWith("=");
        const pattern = exact ? part.slice(1) : part;
        const set = (change) =>
          page.evaluate(
            ([pattern, exact, change]) => {
              if (!exact) return window.__sim.perfSet(pattern, change);
              // Exact names only: hide everything matching, then put back the ones that only contain the name.
              const names = window.__sim.perfSet(pattern, change) ?? [];
              const undo = Object.fromEntries(Object.keys(change).map((key) => [key, !change[key]]));
              for (const name of new Set(names)) if (name !== pattern) window.__sim.perfSet(name, undo);
              return names.filter((name) => name === pattern);
            },
            [pattern, exact, change],
          );
        const hidden = await set({ visible: false });
        if (!hidden || hidden.length === 0) {
          console.log(`  ${part}: nothing by that name`);
          continue;
        }
        const without = await measure(page, view);
        await set({ visible: true });
        await set({ castShadow: false });
        const noShadow = await measure(page, view);
        await set({ castShadow: true });
        results.runs.push({ quality, view, study: part, without, noShadow });
        console.log(
          `  ${part} (${hidden.length} meshes): hidden saves ${fmt(base.gpuMs - without.gpuMs, 2)} ms gpu ` +
            `and ${fmt(base.cpuMs - without.cpuMs, 2)} ms cpu; its shadows alone cost ${fmt(base.gpuMs - noShadow.gpuMs, 2)} ms gpu`,
        );
      }
    }
    await page.close();
  }

  if (options.study) {
    const quality = options.qualities.split(",")[0];
    const view = views.includes("among") ? "among" : views[0];
    for (const [label, query] of [
      ["multisampling off", { aa: "0" }],
      ["1 pixel per CSS pixel", { pr: "1" }],
      ["2 pixels per CSS pixel", { pr: "2" }],
    ]) {
      const page = await open({ q: quality, ...query });
      const report = await measure(page, view);
      results.runs.push({ quality, view, variant: label, report });
      console.log(summary(`  ${quality}, ${label} (${view})`, report));
      await page.close();
    }
  }
} finally {
  await browser.close();
  await mkdir(path.dirname(path.resolve(options.out)), { recursive: true });
  await writeFile(options.out, JSON.stringify(results, null, 1));
  console.log(`\nEvery number is in ${options.out}`);
}
