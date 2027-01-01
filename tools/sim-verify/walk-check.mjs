#!/usr/bin/env node
// The whole visit on foot, in the page.
//
// Opens /fly on a world that has a walk to the plane and goes through the
// visit as a visitor would, with the clock stepped by hand so that it goes the
// same way every time. It knows nothing of how the world lays the walk out: it
// asks the page where the walk starts, for its floor, the ticket and the plane,
// finds a way across the floor (way.mjs), and walks it as someone at the keys
// and the mouse would: turning the view to look where they mean to go and
// holding W. On the way it jumps, winds the view in to the walker's own eyes and
// out again, and looks that the view answers. It presses E for the ticket and
// Enter to board, watches the plane's run from the gate where the gate has room
// for one, flies out hands off, and comes back to walk again from the pause
// menu. A frame of the page is saved at each stop and every few seconds of the
// walk.
//
//   npm run build && npx next start               (in one terminal)
//   node tools/sim-verify/walk-check.mjs --world zhangjiajie --quality low
//
// Options
//   --url <address>       Where the site is running        (http://localhost:3000)
//   --world <id>          World to load                    (the page's default)
//   --quality <tier>      low, medium, high or ultra       (the page's default)
//   --size <WxH>          Window size                      (960x540)
//   --run                 Run (Shift held) instead of walking
//   --every <seconds>     Save a frame this often along the walk, 0 for none (8)
//   --fly <seconds>       How long to fly on, hands off, after takeoff (6)
//   --out <folder>        Where to write the frames        (.sim-verify/walk)
//   --gl                  Force the WebGL 2 backend
//   --headed              Show the browser window (needed for a real GPU)
//   --channel <name>      Use an installed browser, for example "chrome"
//   --timeout <seconds>   How long to wait for the world to load, and for
//                         each frame to be saved (300)
//
// Exit code 0 when the visit went as it should and the page reported no error,
// 1 when something went wrong, 2 when the check could not run at all (the site
// is not up, or the world has no walk).

import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";
import { keysToward, wayFinder } from "./way.mjs";

const { values: options } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    world: { type: "string" },
    quality: { type: "string" },
    size: { type: "string", default: "960x540" },
    run: { type: "boolean", default: false },
    every: { type: "string", default: "8" },
    fly: { type: "string", default: "6" },
    out: { type: "string", default: ".sim-verify/walk" },
    gl: { type: "boolean", default: false },
    headed: { type: "boolean", default: false },
    channel: { type: "string" },
    timeout: { type: "string", default: "300" },
  },
});

function fail(message) {
  console.error(message);
  process.exit(2);
}

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  fail("Playwright is not installed. Install it with: npm install --no-save playwright");
}

const [width, height] = options.size.split("x").map(Number);
if (!Number.isInteger(width) || !Number.isInteger(height)) fail(`--size must look like 960x540, not "${options.size}".`);
const timeout = (Number(options.timeout) || 300) * 1000;
const every = Math.max(0, Number(options.every) || 0);
const flyFor = Math.max(1, Number(options.fly) || 6);
const outDir = path.resolve(options.out);

/** The longest a leg of the walk may take before the check gives up on it (s). */
const LEG_LIMIT = 180;
/** The page's clock is stepped this much at a time (s), as a frame at 60 a second would. */
const TICK = 1 / 60;

// The seed and the world's clock are fixed, and walk=1 asks for the visit on foot whatever the page's default is.
const query = new URLSearchParams({ seed: "1", t: "0", debug: "1", walk: "1" });
if (options.world) query.set("world", options.world);
if (options.quality) query.set("q", options.quality);
if (options.gl) query.set("gl", "1");
const address = `${options.url.replace(/\/+$/, "")}/fly?${query}`;

const fmt = (value, digits = 1) => Number(value).toFixed(digits);
const spot = (s) => `${fmt(s.x)}, ${fmt(s.y)}, ${fmt(s.z)}`;

const browser = await chromium.launch({ headless: !options.headed, channel: options.channel, args: ["--mute-audio"] });
let exitCode = 0;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const problems = [];
  const notes = [];
  page.on("pageerror", (error) => problems.push(`Page error: ${error.message}`));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() !== "error") return;
    // A missing font or icon is the site's business, not the simulator's.
    if (/Failed to load resource/.test(text)) notes.push(text);
    else problems.push(`Console error: ${text}`);
  });

  try {
    await page.goto(address, { waitUntil: "load", timeout });
  } catch (error) {
    fail(`Could not open ${address}. Is the site running? (${error.message.split("\n")[0]})`);
  }
  await page.waitForFunction(() => window.__sim || document.querySelector("[data-sim-error]"), null, { timeout });
  const startFailure = await page.evaluate(() => document.querySelector("[data-sim-error]")?.parentElement?.innerText ?? null);
  if (startFailure) fail(`The simulator did not start:\n${startFailure}`);
  await page.evaluate(() => window.__sim.ready);
  if (!(await page.evaluate(() => Boolean(window.__sim.walk)))) fail("This world has no walk to the plane, so there is nothing to walk.");
  // The frames should show what a visitor sees: hide the debug read-out.
  await page.addStyleTag({ content: "[data-sim-overlay] { display: none !important; }" });
  // The way-finding and the keys run in the page, against the page's own floor.
  await page.evaluate(`window.__walkCheck = { wayFinder: ${wayFinder}, keysToward: ${keysToward} };`);

  await mkdir(outDir, { recursive: true });
  const info = await page.evaluate(() => window.__sim.info());
  let saved = 0;
  /** Draws the page as it stands and saves a picture of it. */
  const frame = async (name, note = "") => {
    await page.evaluate(() => window.__sim.renderOnce());
    const file = `${info.world}-${String(saved++).padStart(2, "0")}-${name}.png`;
    await page.screenshot({ path: path.join(outDir, file), type: "png", timeout });
    console.log(`${file.padEnd(44)} ${note}`);
  };
  const walkState = () => page.evaluate(() => window.__sim.walk.state());
  /** Steps the page's clock for `seconds`, the keys left as they are. */
  const step = (seconds) =>
    page.evaluate(
      ({ seconds, tick }) => {
        for (let i = 0; i < Math.round(seconds / tick); i++) window.__sim.step(tick);
      },
      { seconds, tick: TICK },
    );

  // ----- The start card -----------------------------------------------------

  // A browser drawing in software can hand back a stale picture the first time: take one and throw it away.
  await page.evaluate(() => window.__sim.renderOnce());
  await page.screenshot({ type: "png", timeout });
  if (!(await page.locator("[data-sim-start]").count())) problems.push("The visit did not open with its start card.");
  await frame("start-card", "the card the visit opens with");
  // Starting the walk has the page take hold of the mouse, which a browser run by a script may take for a move to
  // another page and wait on: the click is not waited on.
  await page.click("[data-sim-begin]", { timeout: 60000, noWaitAfter: true });
  await page.evaluate(() => window.__sim.pause());

  // ----- The way ------------------------------------------------------------

  const route = await page.evaluate(() => window.__sim.walk.route());
  const ways = await page.evaluate(() => {
    const walk = window.__sim.walk;
    const route = walk.route();
    const { findWay } = window.__walkCheck.wayFinder((x, z) => walk.floorAt(x, z), route.walker.maxStep);
    const places = [route.start.position, route.ticket.position, route.plane.position];
    // A way ends comfortably within reach; the walk itself then says when the place is in reach.
    const near = (at) => (x, y, z) => Math.hypot(x - at.position[0], z - at.position[2]) <= at.reach - 0.6 && Math.abs(y - at.position[1]) < 3;
    const toTicket = findWay(places, [route.start.position[0], route.start.position[2]], near(route.ticket));
    const from = toTicket ? toTicket[toTicket.length - 1] : [route.start.position[0], route.start.position[2]];
    return { toTicket, toPlane: findWay(places, from, near(route.plane)) };
  });
  const start = await walkState();
  console.log(`The walk starts at ${spot(start)}; the ticket is at ${route.ticket.position.map((v) => fmt(v)).join(", ")}, the plane at ${route.plane.position.map((v) => fmt(v)).join(", ")}.`);
  if (start.stage !== "walking") problems.push(`The visit should start on foot, but its stage is "${start.stage}".`);
  if (!ways.toTicket) problems.push("There is no way across the floor from the start to within reach of the ticket booth.");
  if (!ways.toPlane) problems.push("There is no way across the floor from the ticket booth to within reach of the plane.");
  await frame("start", "on foot where the walk starts");

  if (ways.toTicket && ways.toPlane) {
    // ----- At the plane without a ticket ------------------------------------

    const [px, pz] = ways.toPlane[ways.toPlane.length - 1];
    await page.evaluate(
      ({ x, z, toward, tick }) => {
        const walk = window.__sim.walk;
        walk.place(x, z, Math.atan2(-(toward[0] - x), -(toward[2] - z)));
        walk.setInput({});
        window.__sim.step(tick);
      },
      { x: px, z: pz, toward: route.plane.position, tick: TICK },
    );
    const early = await walkState();
    if (early.prompt !== "needTicket") problems.push(`At the plane without a ticket the page should say one is needed, but what it offers is "${early.prompt}".`);
    await frame("plane-without-ticket", `at the plane with no ticket: "${early.prompt}"`);
    await page.keyboard.press("e");
    await step(0.5);
    const refused = await walkState();
    if (refused.stage !== "walking" || refused.ticket) problems.push(`E at the plane without a ticket should do nothing, but the stage is "${refused.stage}" and the ticket is ${refused.ticket}.`);
    await page.evaluate(() => window.__sim.walk.restart());

    // ----- The view, the wheel and a jump ------------------------------------

    {
      const walk = (run) => page.evaluate(run);
      const fresh = await walkState();
      if (Math.abs(fresh.viewDistance - fresh.viewWanted) > 0.01 || fresh.viewWanted < 3 || fresh.firstPerson) {
        problems.push(`The visit should open with the camera standing off behind the walker, but it is ${fmt(fresh.viewDistance, 2)} m from them (asked ${fmt(fresh.viewWanted, 2)}).`);
      }
      // Turning the view as the mouse would: 40° to the left and 20° further down.
      await walk(() => {
        const s = window.__sim.walk.state();
        window.__sim.walk.setLook({ yaw: s.viewHeading - s.heading + 40, pitch: s.viewTilt + 20 });
      });
      await step(0.1);
      const turned = await walkState();
      const swung = ((turned.viewHeading - fresh.viewHeading + 540) % 360) - 180;
      if (Math.abs(swung - 40) > 0.01 || Math.abs(turned.viewTilt - fresh.viewTilt - 20) > 0.01) {
        problems.push(`Asked to turn 40° left and 20° down, the view turned ${fmt(swung)}° and tilted ${fmt(turned.viewTilt - fresh.viewTilt)}°.`);
      }
      // W goes into the picture, whichever way the walker was facing, and they turn to face that way.
      await walk(() => window.__sim.walk.setInput({ forward: 1 }));
      await step(1);
      const went = await walkState();
      const bearing = (Math.atan2(-(went.x - fresh.x), -(went.z - fresh.z)) * 180) / Math.PI;
      const off = Math.abs(((bearing - turned.viewHeading + 540) % 360) - 180);
      const faces = Math.abs(((went.heading - turned.viewHeading + 540) % 360) - 180);
      if (Math.hypot(went.x - fresh.x, went.z - fresh.z) < 2 || off > 2 || faces > 2) {
        problems.push(`With the view turned 40° left, a second of W took the walker ${fmt(Math.hypot(went.x - fresh.x, went.z - fresh.z))} m, ${fmt(off)}° off the way the view looks, facing ${fmt(faces)}° off it.`);
      }
      await frame("view-turned", `the view turned 40° left and 20° down, a second of W: at ${spot(went)}`);
      // Space jumps.
      await walk(() => window.__sim.walk.setInput({ jump: true }));
      await step(0.2);
      const up = await walkState();
      if (up.grounded || up.y - up.ground < 1 || up.jumps !== fresh.jumps + 1) problems.push(`A fifth of a second into a jump the walker's feet are ${fmt(up.y - up.ground, 2)} m off the floor.`);
      await frame("jump", `a fifth of a second into a jump: feet ${fmt(up.y - up.ground, 2)} m up`);
      await walk(() => window.__sim.walk.setInput({}));
      await step(0.6);
      const down = await walkState();
      if (!down.grounded || Math.abs(down.y - down.ground) > 1e-6) problems.push("Most of a second after a jump the walker is not back on the floor.");
      // The wheel, all the way in: through the walker's own eyes, who then face the way the view looks.
      await walk(() => window.__sim.walk.setZoom(0));
      await step(0.3);
      const eyes = await walkState();
      if (!eyes.firstPerson || eyes.viewDistance > 0.01) problems.push(`Wound all the way in, the view should be through the walker's eyes, but the camera is ${fmt(eyes.viewDistance, 2)} m from their head.`);
      if (Math.abs(((eyes.heading - eyes.viewHeading + 540) % 360) - 180) > 0.01) problems.push("Seen through their own eyes, the walker does not face the way the view looks.");
      await frame("first-person", "the view wound all the way in: through the walker's eyes");
      await walk(() => window.__sim.walk.setZoom(6));
      await step(0.3);
      const back = await walkState();
      if (back.firstPerson || Math.abs(back.viewWanted - 6) > 0.01) problems.push(`Wound out to 6 m, the camera is asked to be ${fmt(back.viewWanted, 2)} m from the walker.`);
      await frame("zoomed-out", `the view wound out to 6 m: the camera is ${fmt(back.viewDistance, 2)} m from the head`);
      await page.evaluate(() => window.__sim.walk.restart());
    }

    // ----- The walk, by the keys and the mouse ---------------------------------

    /**
     * Walks `way`, turning the view toward each of its points in turn and holding W, until the page offers
     * `prompt` or the leg's time is up, saving a frame every few seconds. Returns the seconds it took, or null.
     */
    const walk = async (way, prompt, name) => {
      let index = 0;
      let time = 0;
      for (;;) {
        const part = await page.evaluate(
          ({ way, prompt, index, seconds, run, tick }) => {
            const sim = window.__sim;
            const walk = sim.walk;
            let time = 0;
            let arrived = false;
            let broken = null;
            while (time < seconds) {
              const s = walk.state();
              if (![s.x, s.y, s.z, s.heading, s.speed].every(Number.isFinite)) {
                broken = JSON.stringify(s);
                break;
              }
              if (s.prompt === prompt) {
                arrived = true;
                break;
              }
              const [x, z] = way[index];
              if (index < way.length - 1 && Math.hypot(x - s.x, z - s.z) < 0.8) {
                index++;
                continue;
              }
              const keys = window.__walkCheck.keysToward(s.x, s.z, (s.viewHeading * Math.PI) / 180, x, z, tick);
              // The view is turned as the mouse would turn it: setLook counts from the way the walker faces.
              if (keys.turn !== 0) walk.setLook({ yaw: s.viewHeading + (keys.turn * 180) / Math.PI - s.heading, pitch: s.viewTilt });
              walk.setInput({ forward: keys.forward, right: keys.right, run });
              sim.step(tick);
              time += tick;
            }
            return { arrived, broken, index, time, state: walk.state() };
          },
          { way, prompt, index, seconds: every > 0 ? every : LEG_LIMIT, run: options.run, tick: TICK },
        );
        index = part.index;
        time += part.time;
        if (part.broken) {
          problems.push(`On the way to ${name} the walker's state is not a number: ${part.broken}`);
          return null;
        }
        if (part.arrived) return time;
        if (time >= LEG_LIMIT) {
          problems.push(`${options.run ? "Running" : "Walking"}, the walker never came within reach of ${name}: after ${fmt(time)} s they stood at ${spot(part.state)}.`);
          return null;
        }
        if (every > 0) await frame(`walk-to-${name.replace(/^the /, "").replace(/\W+/g, "-")}`, `at ${spot(part.state)}`);
      }
    };
    const still = () => page.evaluate(() => window.__sim.walk.setInput({}));

    const toTicket = await walk(ways.toTicket, "ticket", "the ticket booth");
    await still();
    if (toTicket !== null) {
      await frame("ticket-booth", `within reach of the ticket after ${fmt(toTicket)} s`);
      await page.keyboard.press("e");
      await step(0.2);
      const holding = await walkState();
      if (!holding.ticket || holding.stage !== "walking") problems.push(`E at the booth should give the ticket, but the ticket is ${holding.ticket} and the stage is "${holding.stage}".`);
      await frame("ticket-taken", "E pressed at the booth");

      const toPlane = await walk(ways.toPlane, "board", "the plane");
      await still();
      if (toPlane !== null) {
        const there = await walkState();
        console.log(`${options.run ? "Running" : "Walking"}: ${fmt(toTicket)} s to the ticket, ${fmt(toPlane)} s on to the plane, ${fmt(toTicket + toPlane)} s in all, climbing ${fmt(there.y - start.y)} m.`);
        await frame("plane", `within reach of the plane after ${fmt(toTicket + toPlane)} s`);

        // ----- Boarding and the flight out ---------------------------------

        await page.keyboard.press("Enter");
        await step(0.3);
        const boarding = await walkState();
        if (boarding.stage !== "boarding") problems.push(`Enter at the plane with a ticket should start boarding, but the stage is "${boarding.stage}".`);
        await frame("boarding", "Enter pressed at the plane");
        await page.evaluate(() => window.__sim.walk.setInput(null));
        let flying = false;
        for (let waited = 0; waited < 3 && !flying; waited += 0.25) {
          await step(0.25);
          flying = (await walkState()).stage === "flying";
        }
        if (!flying) {
          problems.push("Three seconds after boarding the plane had still not taken off.");
        } else {
          /**
           * Steps the flight hands off until `done(state)` or for `seconds`, watching for rock and for numbers that
           * are not numbers. Returns what happened and the seconds it took.
           */
          const flyOn = (seconds, until = null) =>
            page.evaluate(
              ({ seconds, until, tick }) => {
                const sim = window.__sim;
                let crashed = null;
                let scraped = null;
                let broken = null;
                let time = 0;
                while (time < seconds && !(until !== null && sim.flight.state().takeoff >= until)) {
                  sim.step(tick);
                  time += tick;
                  const s = sim.flight.state();
                  if (broken === null && ![s.x, s.y, s.z, s.speed, s.yaw, s.pitch, s.roll].every(Number.isFinite)) broken = JSON.stringify(s);
                  if (crashed === null && s.crash > 0) crashed = { after: time, x: s.x, y: s.y, z: s.z };
                  if (scraped === null && s.shake > 0) scraped = { after: time, x: s.x, y: s.y, z: s.z };
                }
                return { crashed, scraped, broken, time, state: sim.flight.state() };
              },
              { seconds, until, tick: TICK },
            );
          const report = (flight, when) => {
            if (flight.broken) problems.push(`${when} the flight's state is not a number: ${flight.broken}`);
            if (flight.crashed) problems.push(`${when} the plane crashed after ${fmt(flight.crashed.after)} s at ${spot(flight.crashed)}.`);
            else if (flight.scraped) problems.push(`${when} the plane scraped rock after ${fmt(flight.scraped.after)} s at ${spot(flight.scraped)}.`);
          };

          // Where the gate has room, the plane first runs along the ground to the takeoff point (sim/flight/takeoff.ts).
          const ran = (await page.evaluate(() => window.__sim.info().pilotInfo.takeoffRun)) ?? "";
          if (ran === "yes") {
            await step(0.6);
            await frame("run-start", "the plane about to run from the gate");
            const half = await flyOn(30, 0.6);
            await frame("run", `on its run: at ${spot(half.state)}, ${fmt(half.state.speed)} m/s`);
            const rest = await flyOn(30, 1);
            report(half, "On its run from the gate");
            report(rest, "On its run from the gate");
            if (rest.state.takeoff < 1) problems.push("Half a minute after boarding the plane was still on its run from the gate.");
            console.log(`The plane ran from the gate for ${fmt(half.time + rest.time + 0.6)} s and left the ground behind at ${spot(rest.state)}, ${fmt(rest.state.speed)} m/s.`);
            await frame("airborne", "at the end of the run, the flight now the pilot's");
          } else {
            console.log(`The plane flies from the takeoff point at once (${String(ran).replace(/^no: /, "")}).`);
            await step(1);
            await frame("airborne", "a second after takeoff");
          }
          const flight = await flyOn(flyFor);
          report(flight, "Flown hands off from the takeoff,");
          await frame("flying", `${fmt(flyFor, 0)} s on, hands off: at ${spot(flight.state)}, ${fmt(flight.state.speed)} m/s`);

          // ----- Back to the plaza from the pause menu ----------------------

          await page.keyboard.press("Escape");
          const again = page.locator("[data-sim-walk-again]");
          if (!(await again.count())) {
            problems.push("The pause menu in the air has no way back to the walk.");
          } else {
            await again.click({ timeout: 60000 });
            await page.evaluate(() => window.__sim.pause());
            await step(0.2);
            const back = await walkState();
            const moved = Math.hypot(back.x - start.x, back.z - start.z);
            if (back.stage !== "walking" || back.ticket || moved > 1.5) {
              problems.push(`Walking again from the pause menu should put the walker back at the start without a ticket, but the stage is "${back.stage}", the ticket is ${back.ticket} and they stand ${fmt(moved)} m from the start.`);
            }
            await frame("walk-again", "back on foot from the pause menu");
          }
        }
      }
    }
  }

  console.log(`\n${info.world} on ${info.backend}, ${width}x${height}, ${saved} frames in ${outDir}`);
  for (const note of new Set(notes)) console.log(`note: ${note}`);
  if (problems.length > 0) {
    exitCode = 1;
    console.error(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}:`);
    for (const problem of new Set(problems)) console.error(`  ${problem}`);
  } else {
    console.log("\nThe visit went as it should. No problems.");
  }
} finally {
  await browser.close();
}
process.exit(exitCode);
