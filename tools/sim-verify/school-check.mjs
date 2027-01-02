#!/usr/bin/env node
// Flight school, the day's challenge, the relics, the score run and the Pilot panel, in the page.
//
// Goes through what only the page can show: that a lesson's words follow the
// keys, that an exercise left out brings the lesson round again, that a day's
// challenge cannot be begun after its day however that is asked for, that a
// vehicle a course lends is the pilot's own again after it, and that the Pilot
// panel shows what the visit has won with the browser's storage switched off;
// that a relic found is counted, kept and not found on a course; and that a
// score run begins, ends, is sent and begins again however it is asked to.
//
// The leaderboard is played by this script, with a clock it can move, so nothing
// is asked of the site's own boards or written to them.
//
//   npm run dev                                   (in one terminal)
//   npm run sim:school-check -- --channel chrome
//
// Options
//   --url <address>       Where the site is running        (http://localhost:3000)
//   --channel <name>      Use an installed browser, for example "chrome"
//   --only <pattern>      Only the checks whose names match
//
// Prints one line per check and exits with 1 if any of them fails.

import { createRequire, registerHooks } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({ options: { url: { type: "string", default: "http://localhost:3000" }, channel: { type: "string" }, only: { type: "string", default: "" } } });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The site's files leave ".ts" out of what they import.
registerHooks({ resolve: (specifier, context, next) => next(specifier.startsWith(".") && existsSync(new URL(`${specifier}.ts`, context.parentURL)) ? `${specifier}.ts` : specifier, context) });
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { dailyAt } = await load("sim/worlds/daily.ts");
const { LEVELS } = await load("sim/worlds/levels.ts");
const { SCHOOL } = await load("sim/worlds/zhangjiajie/school.ts");

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  console.error("Playwright is not installed. Install it with: npm install --no-save playwright");
  process.exit(2);
}

const DAY = 86_400_000;
const today = Math.floor(Date.now() / DAY);
const HOME = LEVELS[0];
/** The start of the next day, from today on, whose challenge is in the first level and as asked. */
function dayWith(wanted) {
  for (let day = today; ; day++) {
    const daily = dailyAt(day * DAY);
    if (daily.level === HOME && wanted(daily)) return { daily, at: day * DAY };
  }
}

const browser = await chromium.launch({ headless: true, channel: options.channel, args: ["--mute-audio"] });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
/** Waits until the page says so. */
async function until(look, what, patience = 15_000) {
  for (const end = Date.now() + patience; Date.now() < end; await sleep(50)) if (await look()) return;
  throw new Error(`waited in vain for ${what}`);
}

/** A visit, at a time of the server's (ms), with a leaderboard of this script's. */
async function visit({ at = Date.now(), world = HOME.id, query = "", storage = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const site = { ahead: at - Date.now(), rank: null, delay: 0, asked: [], posted: [], problems: [] };
  page.on("pageerror", (error) => site.problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && !/Failed to load resource/.test(message.text()) && site.problems.push(message.text()));
  await page.route("**/api/leaderboard**", async (route) => {
    const request = route.request();
    const asked = new URL(request.url()).searchParams;
    const scored = /close-call/.test(asked.get("course") ?? request.postData() ?? "");
    const you = site.rank && { rank: site.rank, total: 9, name: "Ada", timeMs: 90_000, ...(scored && { score: 4321 }), at: 0 };
    const row = { rank: 1, name: "Bea", timeMs: 80_000, ...(scored && { score: 12_750 }), at: 0 };
    let body = { rows: [row], you };
    if (request.method() === "POST") {
      site.posted.push(JSON.parse(request.postData()));
      body = { you, around: [row], name: "Ada" };
    } else if (request.method() === "PUT") body = {};
    else if (asked.has("ghost")) body = { ghost: null };
    else site.asked.push({ course: asked.get("course"), vehicle: asked.get("vehicle") });
    if (site.delay) await sleep(site.delay);
    await route.fulfill({ json: body, headers: { date: new Date(Date.now() + site.ahead).toUTCString() } }).catch(() => {});
  });
  if (!storage) await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new DOMException("off", "SecurityError"); } }));
  // The computer's own clock, which the script can move as well.
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    window.__later = 0;
    Date.now = () => real() + window.__later;
  });
  await page.goto(`${options.url.replace(/\/+$/, "")}/fly?world=${world}&q=low${query}`);
  await page.waitForFunction(() => window.__sim, null, { timeout: 120_000 });
  await page.evaluate(() => window.__sim.ready);
  await page.waitForSelector("[data-sim-start]");
  return {
    page,
    site,
    /** Time goes by, for the server and the computer alike. */
    later: (ms) => page.evaluate((ms) => void (window.__later += ms), ms).then(() => void (site.ahead += ms)),
    course: () => page.evaluate(() => window.__sim.flight.course()),
    vehicle: () => page.evaluate(() => window.__sim.flight.vehicle()),
    text: (where) => page.locator(where).first().innerText().then((text) => text.replace(/\s+/g, " ")),
    /** Takes a course's rings from `from` on without flying there: the vehicle is put in front of each and goes through. */
    take: (course, from = 0, to = course.gates.length) =>
      page.evaluate(
        ({ gates, from, to }) => {
          const { flight } = window.__sim;
          for (let i = from; i < to; i++) {
            const { position: [x, y, z], heading, motion } = gates[i];
            const turn = motion && 2 * Math.PI * (flight.course().time / motion.period + motion.phase);
            const aside = motion ? motion.across * Math.sin(turn) : 0;
            flight.place(x + Math.cos(heading) * aside + Math.sin(heading) * 4, y + (motion ? motion.up * Math.cos(turn) : 0), z - Math.sin(heading) * aside + Math.cos(heading) * 4, heading);
            window.__sim.step(0.25);
          }
        },
        { gates: course.gates, from, to },
      ),
    done: async () => {
      expect(site.problems.length === 0, `the page reported: ${site.problems.join("; ")}`);
      await context.close();
    },
  };
}

const results = [];
async function check(name, run) {
  if (!new RegExp(options.only).test(name)) return;
  try {
    console.log(`ok   ${name}\n     ${(await run()) ?? ""}`);
    results.push(true);
  } catch (error) {
    console.log(`FAIL ${name}\n     ${error.message}`);
    results.push(false);
  }
}

await check("A lesson's words follow the keys: right is not left, and begun again it goes by the new try", async () => {
  const { page, course, text, done } = await visit({ query: "&walk=0" });
  await page.click(`[data-sim-lesson="${SCHOOL[0].course.id}"]`);
  const step = () => page.locator("[data-sim-lesson-step]").getAttribute("data-sim-lesson-step");
  await until(async () => (await course())?.state === "ready", "the lesson to begin");
  await page.keyboard.down("d");
  await sleep(1000);
  await page.keyboard.up("d");
  expect((await step()) === "0", "turning right passed for turning left");
  // Put back at the start, which turns the vehicle left, and is no turn of the pilot's.
  const { attempt } = await course();
  await page.keyboard.press("r");
  await until(async () => (await course()).attempt > attempt, "the lesson to begin again");
  await sleep(300);
  expect((await step()) === "0", "being put back at the start passed for a turn");
  await page.keyboard.down("a");
  await until(async () => (await step()) === "1", "a turn to the left to be seen", 4000);
  await page.keyboard.up("a");
  expect(/climb/.test(await text("[data-sim-lesson-step]")), "the step after the turn is not the climb");
  await done();
});

await check("A lesson flown to its end without its exercises is not done: it says so, comes round again by itself, and asks for what is missing", async () => {
  const { page, course, text, take, done } = await visit({ query: "&walk=0" });
  const speed = SCHOOL.find(({ course }) => course.boosts);
  await page.click(`[data-sim-lesson="${speed.course.id}"]`);
  await until(async () => (await course())?.state === "ready", "the lesson to begin");
  const { attempt } = await course();
  await take(speed.course);
  await until(async () => /left out/.test(await text("[data-sim-lesson-step]")), "the word that something was left out");
  expect((await page.locator("[data-sim-lesson-end]").count()) === 0 && (await page.evaluate(() => localStorage.getItem("fly:school"))) === null, "the lesson counts as done");
  await until(async () => (await course()).attempt > attempt, "the lesson to begin again");
  await until(async () => /faster/.test(await text("[data-sim-lesson-step]")), "the first exercise to come up again");
  await done();
});

await check("A day's challenge lends its vehicle and no more: flying its dragon wins Dragon Rider, and the courses' bests, boards and starts stay with the pilot's own", async () => {
  const { daily, at } = dayWith(({ twist }) => twist.id === "dragon");
  const { page, site, course, vehicle, text, take, later, done } = await visit({ at: at + DAY / 2, query: "&walk=1" });
  await page.click("[data-sim-daily-fly]");
  await until(async () => (await course())?.id === daily.course.id, "the challenge to begin");
  expect((await vehicle()) === "dragon", `the challenge is flown in the ${await vehicle()}`);
  await until(() => page.evaluate(() => window.__sim.walk.badges().some(({ id, won }) => id === "dragon" && won)), "the Dragon Rider badge", 4000);
  site.asked.length = 0;
  await page.keyboard.press("Escape");
  await until(() => site.asked.length >= HOME.courses.length, "the boards to be asked for");
  const wrong = site.asked.filter(({ course, vehicle }) => HOME.courses.some(({ id }) => id === course) && vehicle !== "plane");
  expect(wrong.length === 0, `the pause menu looks up ${wrong.map(({ course, vehicle }) => `${course} by ${vehicle}`)}, which would start in the plane`);
  // Its place on the day's board, in the panel, until that board closes.
  await page.click("[data-sim-pause] button");
  site.rank = 2;
  await take(daily.course);
  await page.waitForSelector("[data-sim-daily-end]");
  site.rank = null;
  await page.click("[data-sim-free-flight]");
  await page.keyboard.press("Escape");
  await page.click("[data-sim-pilot-panel] summary");
  const place = await text("[data-sim-pilot-place]");
  expect(/^#2 on the day/.test(place), `second on the day's board, the panel says "${place}"`);
  await later(DAY);
  await until(async () => /no leaderboard/.test(await text("[data-sim-pilot-place]")), "the place on a board that has closed to go");
  await page.click(`[data-sim-course="${HOME.courses[0].id}"]`);
  await until(async () => (await course())?.id === HOME.courses[0].id, "the course to begin");
  expect((await vehicle()) === "plane", `the course starts in the ${await vehicle()}`);
  await done();
  return place;
});

await check("After its day a challenge cannot be begun again, by R, by the pause menu or from its card; the run in the air goes on to its end and is sent", async () => {
  const { daily, at } = dayWith(() => true);
  const { page, site, course, take, later, done } = await visit({ at: at + DAY - 5 * 60_000, query: "&walk=0" });
  const begin = async () => {
    await page.click("[data-sim-daily-fly]");
    await until(async () => (await course())?.id === daily.course.id, "the challenge to begin");
  };
  await begin();
  const { attempt } = await course();
  await page.keyboard.press("r");
  await until(async () => (await course())?.attempt > attempt, "R to begin it again on its day");
  await take(daily.course, 0, 2);
  await later(6 * 60_000);
  await sleep(300);
  expect((await course())?.taken === 2, "the run in the air did not go on");
  await page.keyboard.press("Escape");
  expect(await page.locator("[data-sim-restart]").isDisabled(), "the pause menu offers to restart it");
  await page.click("[data-sim-pause] button");
  await take(daily.course, 2);
  await page.waitForSelector("[data-sim-daily-end]");
  expect(site.posted.some(({ courseId }) => courseId === daily.course.id), "the run that was in the air was not sent");
  expect((await page.locator("[data-sim-course-retry]").count()) === 0, "the card offers to fly it again");
  const ended = (await course()).attempt;
  await page.keyboard.press("r");
  await sleep(500);
  expect((await course())?.attempt === ended && (await page.locator("[data-sim-daily-end]").count()) === 1, "R on the card begins it again");
  // Once more, for R in the air.
  await later(-6 * 60_000);
  await page.click("[data-sim-free-flight]");
  await page.keyboard.press("Escape");
  await until(() => page.locator("[data-sim-daily-fly]").isEnabled(), "the card");
  await begin();
  await later(6 * 60_000);
  await page.keyboard.press("r");
  await until(async () => (await course()) === null, "R to leave a challenge that has closed");
  expect(/has closed/.test(await page.locator("[data-sim-closed]").innerText()), "nothing says why");
  await done();
});

await check("With the browser's storage switched off the Pilot panel shows what the visit has won, and a board's answer as it comes", async () => {
  const { page, site, course, text, take, done } = await visit({ query: "&walk=0", storage: false });
  await page.click("[data-sim-courses-open]");
  const first = HOME.courses[0];
  await page.click(`[data-sim-course="${first.id}"]`);
  await until(async () => (await course())?.id === first.id, "the course to begin");
  site.rank = 1;
  await take(first);
  await page.waitForSelector("[data-sim-course-end]");
  await until(() => site.posted.length > 0, "the run to be sent");
  await page.click("[data-sim-free-flight]");
  // The boards, asked for as the menu opens, know better by now, and take their time.
  site.rank = 4;
  site.delay = 1500;
  await page.keyboard.press("Escape");
  await page.click("[data-sim-pilot-panel] summary");
  const panel = await text("[data-sim-pilot-panel]");
  expect(/^Pilot 1 of/.test(panel) && /1 gold/.test(panel), `a gold was won, and the panel says "${panel}"`);
  expect(/#1 on/.test(panel), `first on its board, and the panel says "${panel}"`);
  // Sooner than the 10 s after which it looks again by itself.
  await until(async () => /^#4 on/.test(await text("[data-sim-pilot-place]")), "the panel to take in a board's answer", 4000);
  await done();
  return panel;
});

await check("A relic flown through is counted in the air, on the level's card and in the Pilot panel, is there again on the next visit, and is not found on a course; the whole set wins its badge", async () => {
  const level = LEVELS[1];
  const { spots, plural } = level.relics;
  const { page, course, text, done } = await visit({ world: level.id });
  await page.click("[data-sim-begin]");
  const relics = () => page.evaluate(() => window.__sim.flight.relics());
  /** Through the middle of one, from 30 m before it. */
  const through = (i) =>
    page.evaluate(({ position: [x, y, z] }) => {
      window.__sim.flight.place(x, y + 6, z + 30, 0);
      window.__sim.step(0.6);
    }, spots[i]);
  // On a course it is neither there nor found.
  await page.evaluate((id) => window.__sim.flight.startCourse(id), level.courses[0].id);
  await through(0);
  expect((await course()) && (await relics()).found === 0, "a relic was found on a course");
  await page.evaluate(() => window.__sim.flight.startCourse(null));
  await through(0);
  expect((await relics()).found === 1, "flying through it did not find it");
  await through(0);
  expect((await relics()).found === 1, "it was found twice");
  await page.waitForSelector('[data-sim-relic-toast="1"]');
  const said = await text("[data-sim-relic-toast]");
  expect(said === `Cairn found 1 of 8, ${spots[0].where}`, `the page says "${said}"`);
  for (const i of [1, 2]) await through(i);
  await page.keyboard.press("Escape");
  await page.click("[data-sim-pilot-panel] summary");
  const [card, panel] = [await text(`[data-sim-level="${level.id}"] [data-sim-level-relics]`), await text(`[data-sim-pilot-relics="${level.id}"]`)];
  expect(card === `3 of 8 ${plural} found` && panel === `3 of 8 ${plural}`, `three found, and the card says "${card}", the panel "${panel}"`);
  // Another visit in the same browser: from the first level, where this one is still locked, and then here.
  const go = async (world) => {
    await page.goto(page.url().replace(/world=[^&]*/, `world=${world}`));
    await page.waitForFunction(() => window.__sim, null, { timeout: 120_000 });
    await page.evaluate(() => window.__sim.ready);
  };
  await go(HOME.id);
  const locked = await text(`[data-sim-level="${level.id}"]`);
  expect(/Locked: win/.test(locked) && /3 of 8/.test(locked), `from the first level the locked card says "${locked}"`);
  await go(level.id);
  expect(/^3 of 8/.test(await text(`[data-sim-level="${level.id}"] [data-sim-level-relics]`)), "the next visit has lost them");
  await page.click("[data-sim-begin]");
  for (let i = 3; i < 7; i++) await through(i);
  expect((await page.locator("[data-sim-badge-toast]").count()) === 0, "seven of eight won the badge");
  await through(7);
  await page.waitForSelector(`[data-sim-badge-toast="${level.relics.badge}"]`);
  await page.keyboard.press("Escape");
  await page.click("[data-sim-badges] summary");
  expect((await page.locator(`[data-sim-badge="${level.relics.badge}"][data-won]`).count()) === 1, "the list of badges has not got it");
  await done();
  return `${said}; ${card}`;
});

await check("A score run does not depend on how the visit began: after a walk and without one, the same flight is put back at the same place after a crash and scores the same", async () => {
  const fly = async (query, pitch) => {
    const { page, done } = await visit({ query });
    const flown = await page.evaluate((pitch) => {
      const { flight, step } = window.__sim;
      flight.setInput({ throttle: 1, pitch });
      // Begun and flown in one go, so that no frame of the page's own comes between.
      flight.startScore();
      const ways = [];
      for (let i = 0; i < 91 * 4; i++) {
        step(0.25);
        const { x, y, z } = flight.state();
        ways.push([x, y, z].map(Math.round).join("/"));
      }
      return { score: flight.score().result.score, losses: flight.score().losses, ways };
    }, pitch);
    await done();
    return flown;
  };
  const says = [];
  for (const pitch of [-1, 1]) {
    const [walked, flown] = [await fly("", pitch), await fly("&walk=0", pitch)];
    const apart = walked.ways.findIndex((way, i) => way !== flown.ways[i]);
    expect(walked.score === flown.score && apart < 0, `${walked.score} points after a walk and ${flown.score} without, apart from ${apart / 4} s on: ${walked.ways[apart]} and ${flown.ways[apart]}`);
    says.push(walked.score);
  }
  return `${says.join(" and ")} points either way`;
});

await check("A score run begins from its card, and again by R and with another vehicle; ninety seconds later its card shows the score and the board, the best is sent once, and it leaves for free flight or a course", async () => {
  const { page, site, course, vehicle, text, done } = await visit({ query: "&walk=0" });
  const score = () => page.evaluate(() => window.__sim.flight.score());
  const step = (seconds) => page.evaluate((s) => window.__sim.step(s), seconds);
  await page.click("[data-sim-courses-open]");
  expect(/Not flown yet/.test(await text("[data-sim-close-call]")), "a best is shown before any run");
  await until(async () => /12,750 Bea/.test(await text('[data-sim-close-call] [data-sim-board-open]')), "the board's first score");
  await page.click("[data-sim-close-call-fly]");
  await page.waitForSelector("[data-sim-score-hud]");
  const { attempt } = await score();
  expect((await page.locator("[data-sim-run]").count()) === 0, "the red envelopes' clock is up as well");
  await page.keyboard.press("t");
  await step(10);
  expect((await score()).left < 80.1, "its clock does not run");
  await page.keyboard.press("r");
  await until(async () => (await score()).attempt === attempt + 1 && (await score()).left > 88, "R to begin it again");
  await page.keyboard.press("v");
  await until(async () => (await score()).attempt === attempt + 2 && (await vehicle()) === "carpet", "another vehicle to begin it again");
  expect((await page.locator("[data-sim-tuning]").count()) === 0, "the tuning panel can be opened on it");
  // Round and round on the shelf in the south: new ground counts, and the second time round it is told as flown.
  const ground = () => text("[data-sim-score-ground]");
  const round = (seconds) =>
    page.evaluate((s) => {
      const { flight, step } = window.__sim;
      flight.setInput({ throttle: 1, turn: 1 });
      step(s);
      flight.setInput(null);
      return flight.score();
    }, seconds);
  await page.evaluate(() => window.__sim.flight.place(-630, 365, 2070, 0));
  const fresh = await round(2);
  expect(fresh.near && !fresh.flown && fresh.score > 0, `new ground is ${JSON.stringify(fresh)}`);
  await until(async () => (await ground()) === "points", "the word for points");
  const again = await round(30);
  expect(again.flown && !again.near && again.multiplier === 1, `the same ground again is ${JSON.stringify(again)}`);
  // The page's own frames go on meanwhile, over ground that is new: looked at with the flight put back on the circle.
  await until(async () => {
    await round(0.1);
    return (await ground()) === "flown already";
  }, "the word for ground flown before");
  await page.keyboard.press("r");
  await until(async () => (await score()).attempt === attempt + 3, "R after that");
  // Through the gate in the cliff, for its bonus, and on.
  const gate = HOME.closeCall.features[0];
  await page.evaluate(({ position: [x, y, z], heading }) => {
    window.__sim.flight.place(x + Math.sin(heading) * 20, y, z + Math.cos(heading) * 20, heading);
    window.__sim.step(1);
  }, gate);
  await until(async () => /Heaven's Gate \+600/.test(await text("[data-sim-score-flash]")), "the word for the bonus");
  await until(async () => Number((await text("[data-sim-score]")).replace(/\D/g, "")) >= 600, "the score to show it");
  // The board has the run from then on, or the page would offer it again.
  site.rank = 2;
  await step(91);
  const { result } = await score();
  await page.waitForSelector("[data-sim-score-end]");
  expect((await text("[data-sim-score-result]")) === result.score.toLocaleString("en-US"), "the card shows another score");
  await until(() => site.posted.length > 0, "the run to be sent");
  const [sent] = site.posted;
  expect(sent.courseId === "zhangjiajie/close-call" && sent.vehicle === "carpet" && sent.timeMs === 90_000 && sent.score === result.score, `sent as ${JSON.stringify(sent)}`);
  await until(async () => /Bea 12,750/.test(await text("[data-sim-score-end]")), "the board on the card");
  // R on the card flies it again; with nothing gained there is nothing to send, and Esc flies on freely.
  await page.keyboard.press("r");
  await page.waitForSelector("[data-sim-score-hud]");
  await page.evaluate(() => window.__sim.flight.place(0, 900, 0, 0));
  await step(91);
  await page.waitForSelector("[data-sim-score-end]");
  expect(site.posted.length === 1, "a run that was no best was sent");
  await page.keyboard.press("Escape");
  await until(async () => (await score()) === null, "Esc to leave it");
  await page.waitForSelector("[data-sim-score-hud]", { state: "detached" });
  await page.keyboard.press("Escape");
  expect((await text("[data-sim-close-call-best]")) === `Your best: ${result.score.toLocaleString("en-US")}`, "the card has not got the best");
  // From one to a course, and back.
  await page.click("[data-sim-close-call-fly]");
  await until(async () => (await score()) !== null, "it to begin again");
  await page.evaluate((id) => window.__sim.flight.startCourse(id), HOME.courses[0].id);
  expect((await score()) === null && (await course()) !== null, "a course begun during it leaves both running");
  await page.waitForSelector("[data-sim-course-hud]");
  expect((await page.locator("[data-sim-score-hud]").count()) === 0, "both are shown");
  await page.evaluate(() => window.__sim.flight.startScore());
  expect((await score()) !== null && (await course()) === null, "a score run begun on a course leaves both running");
  await done();
  return `${result.score} points, ${result.features} bonus`;
});

await check("The card for the end of the game comes up after the first finish of the last course that is stayed for: whoever begins again before it is up has it after the next, and once it has been shown it does not come again", async () => {
  const level = LEVELS.at(-1);
  const last = level.courses.at(-1);
  const { page, course, take, done } = await visit({ world: level.id });
  await page.click("[data-sim-begin]");
  const fly = async () => {
    await until(async () => (await course())?.finish === null, "the course to begin");
    // Something fired may take the plane on the way: then from that ring again.
    for (let tries = 0; !(await course()).finish; tries++) {
      expect(tries < 60, `stuck at ring ${(await course()).taken}`);
      const { taken } = await course();
      await take(last, taken, taken + 1);
    }
  };
  const card = page.locator("[data-sim-game-end]");
  await page.evaluate((id) => window.__sim.flight.startCourse(id), last.id);
  await fly();
  await page.keyboard.press("r");
  await until(async () => (await course()).finish === null, "R to begin it again");
  await sleep(1500);
  expect((await card.count()) === 0, "the card is up over the course begun again");
  await fly();
  await page.waitForSelector("[data-sim-game-end]", { timeout: 6000 }).catch(() => expect(false, "begun again before the card was up, it never comes"));
  const said = (await card.innerText()).replace(/\s+/g, " ");
  expect(!/every level|stays? open/i.test(said), `it promises what is not so: "${said}"`);
  await page.click("[data-sim-game-run]");
  await page.waitForSelector("[data-sim-course-end]");
  await page.keyboard.press("r");
  await fly();
  await page.waitForSelector("[data-sim-course-end]");
  expect((await card.count()) === 0, "shown once, it comes again");
  await done();
  return said.slice(0, 80);
});

await check("The warning of a fighter goes with the fighter: paused under it and begun again, as a score run or as a course, nothing is left of it on the screen", async () => {
  const level = LEVELS.at(-1);
  const { page, done } = await visit({ world: level.id, query: "&walk=0" });
  const sign = () => page.locator("[data-sim-attack]").getAttribute("data-sim-attack");
  const attack = () => page.evaluate(() => window.__sim.flight.attackReadout?.() ?? null);
  /** A score run, straight on until the first fighter has taken aim, and paused there. */
  const warned = async () => {
    await page.evaluate(() => {
      window.__sim.flight.startScore();
      window.__sim.step(13);
    });
    await until(async () => (await sign()) !== "", "the first warning", 6000);
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-sim-pause]");
    expect((await sign()) !== "", "the warning was over before the pause");
  };
  await page.evaluate(() => window.__sim.flight.startScore());
  await warned();
  await page.click("[data-sim-restart]");
  await sleep(600);
  expect((await sign()) === "", `the score run begun again says "${await sign()}"`);
  await warned();
  await page.click(`[data-sim-course="${level.courses[0].id}"]`);
  await sleep(600);
  expect((await sign()) === "", `the course picked says "${await sign()}"`);
  await done();
  return "nothing left either way";
});

await check("Flight school is the same from the last level as from any other: its card there leads to the first level's lessons", async () => {
  const seen = [];
  for (const level of LEVELS.slice(-2)) {
    const { page, done } = await visit({ world: level.id, query: "&walk=0" });
    await page.keyboard.press("Escape");
    const card = page.locator("[data-sim-school]").first();
    seen.push(`${(await card.innerText()).replace(/\s+/g, " ")} -> ${await card.locator("a").getAttribute("href")}`);
    await card.locator("a").click();
    await page.waitForFunction((id) => window.__sim && location.search.includes(id), HOME.id, { timeout: 120_000 });
    await page.waitForSelector("[data-sim-lesson]", { state: "attached" });
    expect((await page.locator("[data-sim-lesson]").count()) >= SCHOOL.length, "the lessons are not there");
    await done();
  }
  expect(seen[0] === seen[1], `from one "${seen[0]}", from the other "${seen[1]}"`);
  return seen[0];
});

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed} of ${results.length} checks passed.`);
process.exit(passed === results.length ? 0 : 1);
