/**
 * The swell: the sea's surface as it is drawn, as a sum of long waves. The flight feels a flat sea at nought, the same
 * for everyone at every moment, so the waves are kept low: LIFT and REACH say how far over and under that the water is
 * ever drawn, and the checks hold it to them. Only arithmetic; sea.ts has the same sum for the shader.
 */

/** Each wave: how long (m), how high over and under its middle (m), and the way it goes (radians on the map, from +X toward +Z). Long ones come out of the storm in the west. */
export const WAVES = [
  { long: 116, high: 0.5, way: 0.22 },
  { long: 71, high: 0.32, way: -0.34 },
  { long: 46, high: 0.21, way: 0.71 },
  { long: 29, high: 0.13, way: -0.85 },
] as const;
/** How much higher than the flat sea the middle of it all is drawn (m), so that less of what is felt lies over a trough. */
export const LIFT = 0.3;
/** The most the waves go over and under that (m). */
export const REACH = WAVES.reduce((sum, { high }) => sum + high, 0);

/** Radians a metre, and radians a second as water that deep has it. */
export const wave = ({ long, way }: (typeof WAVES)[number]) => {
  const k = (2 * Math.PI) / long;
  return { k, x: Math.cos(way) * k, z: Math.sin(way) * k, turn: Math.sqrt(9.81 * k) };
};

/** One wave's shape from its phase's sine, -1 to 1: sharp at the crest and long in the trough, as a sea's is. */
export const SHARP = { low: Math.exp(-2), whole: 1 - Math.exp(-2) } as const;
const shaped = (sine: number) => ((Math.exp(sine - 1) - SHARP.low) / SHARP.whole) * 2 - 1;

/** How high the open sea is drawn at a place at a moment (m). Nearer rock than 40 m it is calmer. */
export function swellAt(x: number, z: number, time: number): number {
  let y = LIFT;
  for (const one of WAVES) {
    const { x: kx, z: kz, turn } = wave(one);
    y += one.high * shaped(Math.sin(kx * x + kz * z - turn * time));
  }
  return y;
}
