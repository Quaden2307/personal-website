/**
 * The ground: a valley about four kilometres across, ringed by a plateau.
 *
 *   - the valley floor is low, rolling and forested, and almost always under
 *     the mist;
 *   - toward the rim the ground climbs a forested talus slope;
 *   - at the rim line it steps up to the plateau. The step itself is hidden by
 *     the cliff blocks (massifs) that the layout stands along the rim;
 *   - one spur of the plateau juts into the valley from the south. Its tip is
 *     the viewpoint the reference photos are matched from.
 *
 * World frame: +X east, +Y up, +Z south, y = 0 at the valley datum.
 */
import { createNoise, clamp, lerp, smoothstep } from "./noise.mjs";

export const WORLD = {
  /** Mean radius of the rim line, metres from the world centre. */
  rimRadius: 2080,
  /** Height of the plateau around the valley. */
  plateauHeight: 340,
  /** Height the talus slope reaches at the foot of the rim cliffs. */
  talusTop: 236,
  /** Width of the talus slope, measured inward from the rim line. */
  talusWidth: 460,
  /** The viewpoint spur: direction from the centre (radians, 0 = +X, PI/2 = +Z) and how far it reaches inward. */
  spurAngle: Math.PI / 2 - 0.0195,
  spurReach: 190,
  spurHalfWidth: 0.075,
  /** Horizon: the ground keeps rolling out to here. */
  farRadius: 16000,
};

export function createTerrain(seed) {
  const noise = createNoise(seed ^ 0x5bd1e995);

  /** Radius of the rim line in direction `theta`. */
  function rimAt(theta) {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    // Noise on the unit circle, so the rim closes on itself.
    let r = WORLD.rimRadius + 150 * noise.noise2(c * 1.7 + 4.2, s * 1.7) + 55 * noise.noise2(c * 5.5, s * 5.5 + 8.8);
    // The viewpoint spur.
    let dTheta = theta - WORLD.spurAngle;
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
    const k = dTheta / WORLD.spurHalfWidth;
    r -= WORLD.spurReach * Math.exp(-k * k);
    return r;
  }

  /** Metres inside the rim line (negative outside, on the plateau). */
  function insideRim(x, z) {
    return rimAt(Math.atan2(z, x)) - Math.hypot(x, z);
  }

  function height(x, z) {
    const d = insideRim(x, z);
    const floor = 30 + 24 * noise.fbm2(x / 430 + 3.1, z / 430, 3) + 9 * noise.fbm2(x / 95, z / 95 + 7.7, 2);
    if (d >= 0) {
      const t = 1 - smoothstep(0, WORLD.talusWidth, d);
      // Spurs and gullies run down the slope.
      const gully = 26 * noise.fbm2(x / 150 + 11, z / 150, 3) * t * (1 - 0.5 * t);
      return lerp(floor, WORLD.talusTop, Math.pow(t, 1.5)) + gully;
    }
    // The plateau: a quick step up at the rim line, then rolling upland that
    // rises slowly into distant ridges.
    const plateau = WORLD.plateauHeight + 14 * noise.fbm2(x / 520, z / 520 + 2.2, 3);
    const out = -d;
    const upland =
      smoothstep(600, 9000, out) * (130 + 330 * Math.max(0, noise.fbm2(x / 3100 + 5, z / 3100, 4) + 0.25)) +
      smoothstep(300, 2500, out) * 45 * noise.fbm2(x / 900, z / 900 + 4, 3);
    return lerp(WORLD.talusTop, plateau, smoothstep(0, 46, out)) + upland;
  }

  /** Unit normal of the ground. */
  function normal(x, z, out = [0, 1, 0]) {
    const e = 2;
    const dx = (height(x + e, z) - height(x - e, z)) / (2 * e);
    const dz = (height(x, z + e) - height(x, z - e)) / (2 * e);
    const len = Math.hypot(dx, 1, dz);
    out[0] = -dx / len;
    out[1] = 1 / len;
    out[2] = -dz / len;
    return out;
  }

  /** The tip of the viewpoint spur: the point on the rim line in the spur's direction. */
  function spurTip() {
    const r = rimAt(WORLD.spurAngle);
    return { x: Math.cos(WORLD.spurAngle) * r, z: Math.sin(WORLD.spurAngle) * r, r };
  }

  return { height, normal, insideRim, rimAt, spurTip, clamp };
}
