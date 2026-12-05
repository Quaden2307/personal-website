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
import { createNoise, lerp, smoothstep } from "./noise.mjs";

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

  /** Centre of the hero group's stage: in front of the viewpoint spur. Set below, once the rim is known. */
  const stage = { x: 0, z: 0 };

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
    // The valley floor is hill country: forested ridges that the pillars stand on, with
    // hollows between them where the mist pools.
    let floor = 76 + 30 * noise.fbm2(x / 430 + 3.1, z / 430, 3) + 13 * noise.fbm2(x / 95, z / 95 + 7.7, 2);
    // A broad rise under the hero group in front of the viewpoint.
    const hx = x - stage.x;
    const hz = z - stage.z;
    floor += 22 * Math.exp(-(hx * hx + hz * hz) / (340 * 340));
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

  /** The ground with the viewpoint's foreground shoulders added. */
  function heightWithForeground(x, z) {
    let h = height(x, z);
    for (const mound of foreground) {
      const dist = Math.hypot(x - mound.x, z - mound.z);
      if (dist > mound.reach) continue;
      const lumpy = 1 + 0.18 * noise.noise2(x / 13 + mound.x, z / 13);
      const m = mound.top - mound.steep * Math.max(0, dist - mound.flat) * lumpy;
      // Smooth maximum, so the mound grows out of the slope without a crease.
      const k = 8;
      const t = Math.max(k - Math.abs(h - m), 0) / k;
      h = Math.max(h, m) + t * t * k * 0.25;
    }
    return h;
  }

  /** Unit normal of the ground. */
  function normal(x, z, out = [0, 1, 0]) {
    const e = 2;
    const dx = (heightWithForeground(x + e, z) - heightWithForeground(x - e, z)) / (2 * e);
    const dz = (heightWithForeground(x, z + e) - heightWithForeground(x, z - e)) / (2 * e);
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

  /** Where the camera of the main reference view stands: on the plateau just behind the tip of the spur. */
  const viewpoint = { x: 0, z: 0, ground: 0 };
  /** Tree-covered shoulders just below the viewpoint, which frame the bottom corners of the view. */
  const foreground = [];
  {
    const tip = spurTip();
    stage.x = tip.x;
    stage.z = tip.z - 440;
    const back = 46;
    viewpoint.x = Math.cos(WORLD.spurAngle) * (tip.r + back);
    viewpoint.z = Math.sin(WORLD.spurAngle) * (tip.r + back);
    viewpoint.ground = height(viewpoint.x, viewpoint.z);
    const eye = viewpoint.ground + 11;
    // Offsets are metres east and metres north of the viewpoint; tops are relative to eye level.
    foreground.push(
      { x: viewpoint.x - 31, z: viewpoint.z - 64, top: eye - 47, flat: 13, steep: 1.25, reach: 190 },
      { x: viewpoint.x + 23, z: viewpoint.z - 44, top: eye - 31, flat: 9, steep: 1.35, reach: 170 },
      { x: viewpoint.x + 78, z: viewpoint.z - 96, top: eye - 62, flat: 12, steep: 1.2, reach: 170 },
      { x: viewpoint.x - 96, z: viewpoint.z - 122, top: eye - 84, flat: 16, steep: 1.1, reach: 190 },
    );
  }

  return { height: heightWithForeground, normal, insideRim, rimAt, spurTip, viewpoint };
}
