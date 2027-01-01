#!/usr/bin/env node
// Still-frame checks for the flight simulator.
//
// Opens /fly in a browser, puts the camera at each of a world's bookmarks with
// the seed and the clock fixed, and saves one frame per bookmark. It then lays
// the frames out on one sheet, each beside its reference photo when there is
// one, and writes a report with the numbers that matter (which graphics API
// was used, the GPU, draw calls, triangles).
//
//   npm run dev                                   (in one terminal)
//   node tools/sim-verify/verify.mjs --world greybox
//
// Options
//   --url <address>       Where the site is running        (http://localhost:3000)
//   --world <id>          World to load                    (the page's default)
//   --seed <integer>      Seed                             (1)
//   --time <seconds>      World clock to freeze at         (0)
//   --bookmarks <a,b>     Only these bookmarks             (all of them)
//   --quality <tier>      low, medium, high or ultra       (the page's default)
//   --size <WxH>          Window size                      (1280x720)
//   --refs <folder>       Folder holding the reference photos. They are stock
//                         images and are not in the repository.
//   --out <folder>        Where to write                   (.sim-verify)
//   --settle <frames>     Extra frames to draw before each capture, for
//                         effects that build up over several frames (2)
//   --gl                  Force the WebGL 2 backend
//   --headed              Show the browser window (needed for a real GPU)
//   --channel <name>      Use an installed browser, for example "chrome"
//   --timeout <seconds>   How long to wait for the world to load, and for
//                         each frame to be captured (120)
//
// Exit code 0 when every frame was drawn and nothing went wrong in the page,
// 1 when a frame is blank or the page reported an error, 2 when the check
// could not run at all.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    world: { type: "string" },
    seed: { type: "string", default: "1" },
    time: { type: "string", default: "0" },
    bookmarks: { type: "string" },
    quality: { type: "string" },
    size: { type: "string", default: "1280x720" },
    refs: { type: "string" },
    out: { type: "string", default: ".sim-verify" },
    settle: { type: "string", default: "2" },
    gl: { type: "boolean", default: false },
    headed: { type: "boolean", default: false },
    channel: { type: "string" },
    timeout: { type: "string", default: "120" },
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
if (!Number.isInteger(width) || !Number.isInteger(height)) fail(`--size must look like 1280x720, not "${options.size}".`);
const settle = Math.max(0, Number(options.settle) || 0);
const timeout = (Number(options.timeout) || 120) * 1000;
const outDir = path.resolve(options.out);

// fly=0: the frames are of the world alone, with no vehicle in the air and no panels over the view.
const query = new URLSearchParams({ seed: options.seed, t: options.time, debug: "1", fly: "0" });
if (options.world) query.set("world", options.world);
if (options.quality) query.set("q", options.quality);
if (options.gl) query.set("gl", "1");
const address = `${options.url.replace(/\/+$/, "")}/fly?${query}`;

const mimeTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const dataUrl = (buffer, file) => `data:${mimeTypes[path.extname(file).toLowerCase()] ?? "image/png"};base64,${buffer.toString("base64")}`;
const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const browser = await chromium.launch({ headless: !options.headed, channel: options.channel, args: ["--mute-audio"] });
let exitCode = 0;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const problems = [];
  const notes = [];
  page.on("pageerror", (error) => problems.push(`Page error: ${error.message}`));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error") {
      // A missing font or icon is the site's business, not the simulator's.
      if (/Failed to load resource/.test(text)) notes.push(text);
      else problems.push(`Console error: ${text}`);
    } else if (message.type() === "warning" && !/GPU stall due to ReadPixels/.test(text)) {
      notes.push(text);
    }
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
  // Only the picture is wanted: hide the read-out and the loading veil.
  await page.addStyleTag({ content: "[data-sim-overlay], [data-sim-veil] { display: none !important; }" });

  const all = await page.evaluate(() => window.__sim.bookmarks());
  const wanted = options.bookmarks ? options.bookmarks.split(",").map((name) => name.trim()) : all.map((b) => b.name);
  const missing = wanted.filter((name) => !all.some((b) => b.name === name));
  if (missing.length > 0) fail(`No bookmark called ${missing.join(", ")}. Known: ${all.map((b) => b.name).join(", ") || "none"}.`);
  if (wanted.length === 0) fail("This world has no camera bookmarks yet, so there is nothing to capture.");

  await mkdir(outDir, { recursive: true });
  const references = options.refs ? await readdir(path.resolve(options.refs)).catch(() => []) : [];
  const canvas = page.locator("canvas[data-sim-canvas]");
  const frames = [];

  for (const name of wanted) {
    const bookmark = all.find((b) => b.name === name);
    await page.evaluate(
      async ({ name, settle }) => {
        window.__sim.gotoBookmark(name);
        for (let i = 0; i <= settle; i++) await window.__sim.renderOnce();
      },
      { name, settle },
    );
    const info = await page.evaluate(() => window.__sim.info());
    // A heavy world drawn in software can take seconds per frame, so the capture gets the same patience as the load.
    const png = await canvas.screenshot({ type: "png", timeout });
    const file = `${info.world}-${name}.png`;
    await writeFile(path.join(outDir, file), png);

    // A frame that is one flat colour means nothing was drawn.
    const contrast = await page.evaluate(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const sample = new OffscreenCanvas(64, 36);
      const context = sample.getContext("2d");
      context.drawImage(image, 0, 0, 64, 36);
      const { data } = context.getImageData(0, 0, 64, 36);
      let low = 255;
      let high = 0;
      for (let i = 0; i < data.length; i += 4) {
        const luminance = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        low = Math.min(low, luminance);
        high = Math.max(high, luminance);
      }
      return high - low;
    }, dataUrl(png, file));
    if (contrast < 4) problems.push(`The frame at "${name}" is blank (one flat colour).`);

    let reference = null;
    if (bookmark.reference) {
      if (references.includes(bookmark.reference)) {
        reference = { file: bookmark.reference, data: await readFile(path.join(path.resolve(options.refs), bookmark.reference)) };
      } else if (options.refs) {
        notes.push(`Reference photo ${bookmark.reference} for "${name}" is not in ${options.refs}.`);
      }
    }
    frames.push({ name, note: bookmark.note ?? "", file, png, reference, drawCalls: info.drawCalls, triangles: info.triangles, contrast });
    console.log(`${name.padEnd(18)} ${String(info.drawCalls).padStart(5)} draws ${String(info.triangles).padStart(9)} triangles   ${file}`);
  }

  const info = await page.evaluate(() => window.__sim.info());

  // One sheet with every frame, each beside its reference photo.
  const sheet = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: 1 });
  const rows = frames
    .map(
      (frame) => `
      <section>
        <h2>${escapeHtml(frame.name)} <small>${escapeHtml(frame.note)}</small></h2>
        <div class="pair">
          <figure><img src="${dataUrl(frame.png, frame.file)}"><figcaption>Simulator: ${frame.drawCalls} draws, ${frame.triangles.toLocaleString("en")} triangles</figcaption></figure>
          ${frame.reference ? `<figure><img src="${dataUrl(frame.reference.data, frame.reference.file)}"><figcaption>Reference: ${escapeHtml(frame.reference.file)}</figcaption></figure>` : ""}
        </div>
      </section>`,
    )
    .join("");
  await sheet.setContent(`<!doctype html><meta charset="utf-8"><style>
      body { margin: 0; padding: 24px; background: #14181c; color: #e8eef2; font: 14px/1.4 system-ui, sans-serif; }
      h1 { margin: 0 0 4px; font-size: 18px; } p { margin: 0 0 20px; color: #9fb0bc; }
      h2 { margin: 0 0 8px; font-size: 15px; } small { color: #9fb0bc; font-weight: 400; margin-left: 8px; }
      section { margin-bottom: 28px; } .pair { display: flex; gap: 12px; align-items: flex-start; }
      figure { margin: 0; flex: 1 1 0; min-width: 0; } img { display: block; width: 100%; height: auto; border-radius: 3px; }
      figcaption { margin-top: 4px; font-size: 12px; color: #9fb0bc; }
    </style>
    <h1>${escapeHtml(info.world)}, seed ${escapeHtml(info.seed)}, clock ${escapeHtml(options.time)} s</h1>
    <p>${escapeHtml(info.backend)} on ${escapeHtml(info.gpu)}, ${escapeHtml(info.quality)} quality, ${width}x${height}</p>
    ${rows}`);
  await sheet.waitForFunction(() => [...document.images].every((image) => image.complete));
  await sheet.screenshot({ path: path.join(outDir, `${info.world}-sheet.png`), fullPage: true });

  const report = {
    address,
    world: info.world,
    seed: info.seed,
    time: Number(options.time),
    backend: info.backend,
    gpu: info.gpu,
    quality: info.quality,
    size: [width, height],
    frames: frames.map(({ name, file, drawCalls, triangles, contrast, reference }) => ({
      name,
      file,
      drawCalls,
      triangles,
      contrast: Math.round(contrast),
      reference: reference?.file ?? null,
    })),
    frameTimes: info.frame,
    problems,
    notes: [...new Set(notes)],
  };
  await writeFile(path.join(outDir, `${info.world}-report.json`), `${JSON.stringify(report, null, 2)}\n`);

  console.log(`\n${info.backend} on ${info.gpu}`);
  console.log(`Sheet:  ${path.join(outDir, `${info.world}-sheet.png`)}`);
  console.log(`Report: ${path.join(outDir, `${info.world}-report.json`)}`);
  if (problems.length > 0) {
    console.error(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}:\n- ${problems.join("\n- ")}`);
    exitCode = 1;
  }
} finally {
  await browser.close();
}
process.exit(exitCode);
