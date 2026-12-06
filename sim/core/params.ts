import { defaultWorld } from "../worlds";
import type { QualityTier, SimParams } from "./types";

const tiers: readonly string[] = ["low", "medium", "high", "ultra"];

/** Reads the simulator's options from a query string such as "?world=greybox&seed=7". */
export function readParams(search: string, isDevelopment: boolean): SimParams {
  const query = new URLSearchParams(search);

  const number = (name: string): number | null => {
    const raw = query.get(name);
    if (raw === null || raw.trim() === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const flag = (name: string): boolean => {
    const raw = query.get(name);
    return raw !== null && raw !== "0" && raw !== "false";
  };

  const quality = query.get("q");
  return {
    world: query.get("world") || defaultWorld,
    seed: Math.trunc(number("seed") ?? 1),
    fixedTime: number("t"),
    bookmark: query.get("bm") || null,
    quality: quality !== null && tiers.includes(quality) ? (quality as QualityTier) : null,
    debug: isDevelopment || flag("debug") || flag("perf"),
    forceWebGL: flag("gl"),
    flight: query.get("fly") !== "0" && query.get("fly") !== "false",
    perf: flag("perf"),
    perfStudy: query.get("perf") === "study",
    antialias: query.get("aa") === null ? null : flag("aa"),
    pixelRatio: number("pr") !== null && number("pr")! > 0 ? number("pr") : null,
  };
}
