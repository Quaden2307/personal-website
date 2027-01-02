# Notes for Claude Code

Caden Sun's personal site (cadensun.com): Next.js App Router, React, TypeScript, deployed by Vercel from `main`.

## The site

- `app/page.tsx` is the home page, a sheet of paper on a desk with a cat. All of its text lives in `lib/content.ts`.
- `scripts/fetch-fonts.mjs` runs before `dev` and `build` and downloads a font whose licence does not allow it to be committed. If the download fails the build still works.

## The flight simulator

- `/fly` is a 3D flight simulator in progress: plain TypeScript on three.js under `sim/`, with the page around the canvas in `components/sim/`.
- Read `sim/README.md` before touching it. It has the layout, the conventions (units, axes, imports, random numbers), the URL options, the controls, and the debug handle `window.__sim`.
- `sim/core/types.ts` is the contract between the parts. Change it only together with everything that depends on it.
- The game is built on the `flight-game` branch (cut from `flight-sim`). `main` is the live site.

## Checks

- `npx tsc --noEmit` type-checks everything.
- `npm run sim:flight-check` flies the flight model without a browser.
- `npm run sim:leaderboard-check` checks the leaderboard's server (`lib/leaderboard/`, `app/api/leaderboard/`), directly and then over HTTP, so it needs the site running.
- `npm run sim:verify -- --world greybox` captures a frame at each camera bookmark. It needs the site running and Playwright. Playwright's own headless browser draws in software: add `--channel chrome` for this Mac's real GPU and the WebGPU path.
- `npm run sim:webgpu-check -- --world zhangjiajie --quality low` runs the site on WebGPU, the path Chrome on a Mac takes, in a software renderer, so it works without a GPU. It saves a frame with each vehicle and compiles every shader again to report errors. It needs the site running and Playwright. Software drawing is slow, so start at low quality.
- `npm run sim:walk-check -- --world zhangjiajie --quality low` goes through the whole visit on foot in the page: it finds its own way across the walk's floor, walks it with the keys, takes the ticket, boards, flies out, and saves a frame at each stop. It needs the site running and Playwright. Run it after any change to the walk or to a world's gate.
- `npm run sim:school-check -- --channel chrome` goes through flight school, the day's challenge, the relics, the score run and the Pilot panel in the page. It answers for the leaderboard itself, so it writes no rows. It needs the site running and Playwright.
- `npm run sim:perf -- --channel chrome --study` (`--world canyon` for the canyon, `--world volcano` for the volcano, `--world ocean` for the ocean, `--world glacier` for the glacier, `--world warzone` for the warzone) measures where the frame time goes on the machine it runs on (frame times, main thread by part, graphics chip by render pass, and the cost of each heavy part of the scenery). It needs the site running and Playwright, and only means something on a real GPU. `?perf=1` shows the same numbers in the page's overlay.
- After a rebake of the Zhangjiajie scenery, `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tools/worldgen/check-collision.mjs` checks its collision data against the drawn rock and flies the plane through it. After one of the canyon, run `tools/worldgen/canyon/check.mjs` the same way, and with `--world volcano`, `--world ocean`, `--world glacier` or `--world warzone` after one of theirs.
- `npm run build` must pass before a push.

## Rules

- Test browsers run headless and muted (`--mute-audio`), never in a visible window, unless Caden says so for that run: headless Chrome with `--channel chrome` reaches this Mac's real GPU. Ask before using `--headed`.
- Never push to `main`, and open a pull request only when asked.
- Commit messages are one plain subject line, with a body only when it helps. No trailers of any kind.
- Reference photos are stock images and are never committed. Neither is anything under `.claude/` or `.sim-verify/`.
- Comments and documentation say what the code does and why, in plain English.

## The wiki

- `docs/wiki/` is the project's wiki, written and kept by Claude: why things are the way they are, how the parts connect, and what reviews and bugs taught. `sim/README.md` and the code stay the source of truth for what the code does, so the wiki links to them and never restates them.
- Before a task, read `docs/wiki/index.md` and the pages the task touches. After it, update the pages it changed, add pages for new systems, decisions and lessons, list every page in `index.md` with one line, and append to `log.md` a line starting `## [YYYY-MM-DD] <kind> | <title>`.
