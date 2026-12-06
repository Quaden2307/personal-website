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
import { clamp, createNoise, lerp, smoothstep } from "./noise.mjs";

export const WORLD = {
  /** Mean radius of the rim line, metres from the world centre. */
  rimRadius: 2080,
  /**
   * Height of the plateau around the valley: `plateauHeight` on the viewpoint's side, falling
   * to `farPlateauHeight` across the valley. The main photo is taken from high ground and
   * looks down on the far side, where the mountains rise from below the eye's level.
   */
  plateauHeight: 340,
  farPlateauHeight: 255,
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

/** Metres beyond the rim line where the mountains around the plateau begin to rise. */
const MOUNTAIN_START = 300;

/**
 * Hand-placed hills and ridges, as seen from the viewpoint. Each end of a crest line is
 * [degrees right of the view axis, metres from the viewpoint, altitude of the crest];
 * `flat` is the half-width of the crest, `steep` the slope of the sides (rise over run).
 */
const MOUNDS = [
  // The left shoulder of the ravine below the viewpoint: a forested spur whose skyline
  // crosses the bottom left corner of the main view and then drops into the ravine.
  { a: [-50, 205, 283], b: [-36, 198, 277], flat: 9, steep: 1.2 },
  { a: [-36, 198, 277], b: [-28.5, 197, 272], flat: 8, steep: 1.25 },
  { a: [-28.5, 197, 272], b: [-25, 190, 250], flat: 6, steep: 1.35 },
  { a: [-25, 190, 250], b: [-22, 176, 222], flat: 5, steep: 1.4 },
  { a: [-22, 176, 222], b: [-19.5, 162, 190], flat: 5, steep: 1.4 },
  // The right shoulder: a nearer, lower hill along the bottom of the view, climbing to the right.
  { a: [-4.5, 143, 246], b: [0, 140, 260], flat: 6, steep: 1.35 },
  { a: [0, 140, 260], b: [7, 136, 263], flat: 7, steep: 1.3 },
  { a: [7, 136, 263], b: [13.8, 129, 259], flat: 8, steep: 1.25 },
  { a: [13.8, 129, 256], b: [22, 129, 264], flat: 8, steep: 1.25 },
  // Past the rock heads it stays low for a while, so that the right-hand head stands against
  // the mist and not against the hill behind it, as in the photo.
  { a: [22, 129, 264], b: [27, 129, 270], flat: 8, steep: 1.25 },
  { a: [27, 129, 270], b: [34.6, 128, 280], flat: 9, steep: 1.2 },
  { a: [34.6, 128, 280], b: [50, 150, 302], flat: 10, steep: 1.2 },
  // The hill under the central group, and the tree-covered knob that stands on its left end.
  // Its sides are steep, so that the group rises out of the mist like an island.
  { a: [-6.2, 405, 181], b: [6.6, 414, 172], flat: 14, steep: 1.45 },
  { a: [-6.2, 424, 238], flat: 6, steep: 2.2 },
  // The cone left of centre, the mass behind the central group, the spire behind right.
  { a: [-12.8, 560, 188], flat: 14, steep: 1.3 },
  { a: [-0.9, 560, 190], flat: 22, steep: 1.2 },
  { a: [4.8, 525, 185], flat: 10, steep: 1.3 },
  // The promontory on the right. Its near end is low, under the mist.
  { a: [16, 600, 168], b: [24, 720, 216], flat: 26, steep: 1.35 },
  { a: [24, 720, 216], b: [31, 1000, 230], flat: 46, steep: 1.0 },
  // Further left.
  { a: [-17, 720, 150], b: [-22, 800, 156], flat: 16, steep: 1.15 },
  { a: [-22, 800, 156], b: [-29, 930, 164], flat: 20, steep: 1.1 },
];

/**
 * Hand-cut ravines, in the same terms: the ground is lowered by up to `depth` along the
 * line, over a half-width of `width`.
 */
const PITS = [
  // The ravine that drops away below the viewpoint, between the two shoulders.
  { a: [-14, 120], b: [-9, 330], depth: 112, width: 28 },
];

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

  /** Height of the plateau in direction `theta` from the centre (before its small undulation). */
  function plateauAt(theta) {
    let dTheta = theta - WORLD.spurAngle;
    dTheta = Math.abs(Math.atan2(Math.sin(dTheta), Math.cos(dTheta)));
    return lerp(WORLD.farPlateauHeight, WORLD.plateauHeight, 1 - smoothstep(0.35, 1.4, dTheta));
  }

  /** Metres inside the rim line (negative outside, on the plateau). */
  function insideRim(x, z) {
    return rimAt(Math.atan2(z, x)) - Math.hypot(x, z);
  }

  /**
   * How much of a ridge crest this spot is, 0 (ravine) to 1 (crest line). The valley floor
   * is cut into forested ridges by ravines; the pillars stand along the ridges, so that
   * from above only their upper rock shows over the trees, as in the photos.
   */
  function ridge(x, z) {
    const n = noise.fbm2(x / 640 + 3.1, z / 640, 2);
    return Math.pow(1 - Math.min(1, Math.abs(n) * 3.0), 1.5);
  }

  /** 1 inside the hand-built stage in front of the viewpoint, 0 elsewhere. */
  function stageMask(x, z) {
    const dx = x - viewpoint.x;
    const dz = z - viewpoint.z;
    const dist = Math.hypot(dx, dz);
    const az = (Math.abs(Math.atan2(dx, -dz)) * 180) / Math.PI;
    return (1 - smoothstep(36, 46, az)) * (1 - smoothstep(1000, 1180, dist));
  }

  function height(x, z) {
    const d = insideRim(x, z);
    const crest = ridge(x, z);
    const spurs = 1 - Math.min(1, Math.abs(noise.fbm2(x / 190, z / 190 + 7.7, 2)) * 2.6);
    let floor = 62 + 116 * crest + 30 * spurs * (0.3 + 0.7 * crest) + 8 * noise.fbm2(x / 55 + 1.3, z / 55, 2);
    // On the stage the ground stays low: the hills there are placed by hand (see `mounds`).
    floor = lerp(floor, 64 + 0.22 * (floor - 62), stageMask(x, z));
    if (d >= 0) {
      const t = 1 - smoothstep(0, WORLD.talusWidth, d);
      // Spurs and gullies run down the slope.
      const gully = 26 * noise.fbm2(x / 150 + 11, z / 150, 3) * t * (1 - 0.5 * t);
      return lerp(floor, WORLD.talusTop, Math.pow(t, 1.5)) + gully;
    }
    // The plateau: a quick step up at the rim line and a few hundred metres of rolling
    // upland, then mountains. A first range of forested ridges stands two or three
    // kilometres out and makes the skyline of the main view; a second, higher range far
    // beyond it shows over the first as paler peaks. Ridged noise gives both ranges sharp
    // crests with spurs running down from them. Nothing changes within MOUNTAIN_START of
    // the rim, where the flying area and the ground chunks end.
    const plateau = plateauAt(Math.atan2(z, x)) + 14 * noise.fbm2(x / 520, z / 520 + 2.2, 3);
    const out = -d;
    const rolling = smoothstep(MOUNTAIN_START, 1400, out) * 30 * noise.fbm2(x / 700, z / 700 + 4, 3);
    // Along each crest a slower noise picks out peaks and saddles, so the skyline is jagged.
    const peaks1 = clamp(0.6 + 0.8 * noise.fbm2(x / 1100 + 1.7, z / 1100 - 2.9, 3), 0.25, 1);
    const first = smoothstep(MOUNTAIN_START, 1800, out) * (80 + 360 * peaks1 * noise.ridged3(x / 1500 + 3.3, 0.61, z / 1500, 6));
    const peaks2 = clamp(0.6 + 0.8 * noise.fbm2(x / 2600 - 4.1, z / 2600 + 6.3, 3), 0.25, 1);
    const second = smoothstep(4000, 10000, out) * (100 + 340 * peaks2 * noise.ridged3(x / 3600 + 9.1, 4.4, z / 3600, 6));
    return lerp(WORLD.talusTop, plateau, smoothstep(0, 46, out)) + rolling + first + second;
  }

  /** The ground with the hand-placed hills and ridges added. */
  function heightWithMounds(x, z) {
    let h = height(x, z);
    for (const pit of pits) {
      let px = x - pit.ax;
      let pz = z - pit.az;
      const t = Math.min(1, Math.max(0, (px * pit.dx + pz * pit.dz) / pit.len2));
      px -= pit.dx * t;
      pz -= pit.dz * t;
      const k = Math.hypot(px, pz) / pit.width;
      if (k < 2.5) h -= pit.depth * Math.exp(-k * k);
    }
    for (const mound of mounds) {
      // Distance to the mound's crest line (a point, or a segment for a ridge).
      let px = x - mound.ax;
      let pz = z - mound.az;
      let t = 0;
      if (mound.len2 > 0) {
        t = Math.min(1, Math.max(0, (px * mound.dx + pz * mound.dz) / mound.len2));
        px -= mound.dx * t;
        pz -= mound.dz * t;
      }
      const dist = Math.hypot(px, pz);
      if (dist > mound.reach) continue;
      const top = mound.topA + (mound.topB - mound.topA) * t;
      const lumpy = 1 + 0.2 * noise.noise2(x / 17 + mound.ax, z / 17) + 0.12 * noise.noise2(x / 47, z / 47 + mound.az);
      const m = top - mound.steep * Math.max(0, dist - mound.flat) * lumpy;
      // Smooth maximum, so the mound grows out of the slope without a crease.
      const k = 9;
      const w = Math.max(k - Math.abs(h - m), 0) / k;
      h = Math.max(h, m) + w * w * k * 0.25;
    }
    return h;
  }

  /** Unit normal of the ground. */
  function normal(x, z, out = [0, 1, 0]) {
    const e = 2;
    const dx = (heightWithMounds(x + e, z) - heightWithMounds(x - e, z)) / (2 * e);
    const dz = (heightWithMounds(x, z + e) - heightWithMounds(x, z - e)) / (2 * e);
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
  /**
   * Hand-placed hills and ridges: the forested ground that the hero group stands on, and
   * the two shoulders below the viewpoint that frame the bottom corners of the view.
   * Filled in below from MOUNDS.
   */
  const mounds = [];
  const pits = [];
  {
    const tip = spurTip();
    const back = 46;
    viewpoint.x = Math.cos(WORLD.spurAngle) * (tip.r + back);
    viewpoint.z = Math.sin(WORLD.spurAngle) * (tip.r + back);
    viewpoint.ground = height(viewpoint.x, viewpoint.z);
    const at = ([azDegrees, dist]) => {
      const az = (azDegrees * Math.PI) / 180;
      return [viewpoint.x + Math.sin(az) * dist, viewpoint.z - Math.cos(az) * dist];
    };
    for (const spec of PITS) {
      const [ax, az] = at(spec.a);
      const [bx, bz] = at(spec.b);
      const dx = bx - ax;
      const dz = bz - az;
      pits.push({ ax, az, dx, dz, len2: dx * dx + dz * dz, depth: spec.depth, width: spec.width });
    }
    for (const spec of MOUNDS) {
      const [ax, az] = at(spec.a);
      const [bx, bz] = at(spec.b ?? spec.a);
      const topA = spec.a[2];
      const topB = (spec.b ?? spec.a)[2];
      const dx = bx - ax;
      const dz = bz - az;
      mounds.push({
        ax,
        az,
        dx,
        dz,
        len2: dx * dx + dz * dz,
        topA,
        topB,
        flat: spec.flat,
        steep: spec.steep,
        reach: spec.flat + (Math.max(topA, topB) - 40) / (spec.steep * 0.68),
      });
    }
  }

  return { height: heightWithMounds, normal, insideRim, rimAt, plateauAt, ridge, stageMask, spurTip, viewpoint };
}
