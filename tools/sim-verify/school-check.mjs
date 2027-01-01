#!/usr/bin/env node
// Flight school, the day's challenge and the Pilot panel, in the page.
//
// Goes through what only the page can show: that a lesson's words follow the
// keys, that an exercise left out brings the lesson round again, that a day's
// challenge cannot be begun after its day however that is asked for, that a
// vehicle a course lends is the pilot's own again after it, and that the Pilot
// panel shows what the visit has won with the browser's storage switched off.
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
//
// Prints one line per check and exits with 1 if any of them fails.

import { createRequire, registerHooks } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({ options: { url: { type: "string", default: "http://localhost:3000" }, channel: { type: "string" } } });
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
async function visit({ at = Date.now(), query = "", storage = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const site = { ahead: at - Date.now(), rank: null, delay: 0, asked: [], posted: [], problems: [] };
  page.on("pageerror", (error) => site.problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && !/Failed to load resource/.test(message.text()) && site.problems.push(message.text()));
  await page.route("**/api/leaderboard**", async (route) => {
    const request = route.request();
    const asked = new URL(request.url()).searchParams;
    const you = site.rank && { rank: site.rank, total: 9, name: "Ada", timeMs: 90_000, at: 0 };
    const row = { rank: 1, name: "Bea", timeMs: 80_000, at: 0 };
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
  await page.goto(`${options.url.replace(/\/+$/, "")}/fly?world=${HOME.id}&q=low${query}`);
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

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed} of ${results.length} checks passed.`);
process.exit(passed === results.length ? 0 : 1);
