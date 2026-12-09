/**
 * The shape of one sandstone pillar, as a signed distance function.
 *
 * Zhangjiajie's pillars are what is left of a flat-bedded quartz sandstone
 * plateau after water has opened its two sets of vertical joints. That history
 * is what the model copies:
 *
 *  - a pillar is a bundle of vertical columns on a jittered grid that follows
 *    the two joint directions, so cross-sections are blocky, not round;
 *  - each column ends on a bedding plane, tallest near the axis and stepping
 *    down toward the edge, which gives ragged crowns and tree-covered shoulders;
 *  - horizontal beds of uneven thickness step the walls in and out, which
 *    gives the stacked-block look and the ledges that plants grow on;
 *  - weathering rounds everything a little and flutes the walls.
 *
 * Local frame: +Y up, y = 0 at the foot of the pillar (the shape continues
 * below it so that it can be sunk into the ground), the axis at x = z = 0.
 * Distances are in metres; negative is inside the rock.
 */
import { createRng, mix32, hashString } from "./rng.mjs";
import { createNoise, clamp, lerp, smoothstep, smin } from "./noise.mjs";

/**
 * @typedef {object} PillarSpec
 * @property {string} id
 * @property {"spire"|"cluster"|"massif"|"stub"} kind
 * @property {number} height        Height of the tallest column above the foot.
 * @property {number} radiusU       Half-size of the footprint along the first joint direction.
 * @property {number} radiusV       Half-size along the second joint direction.
 * @property {number} cell          Typical column width.
 * @property {number} [jointAngle]  Direction of the first joint set, radians.
 * @property {number} [taper]       How much the cross-section shrinks from foot to top (0..1).
 * @property {[number, number]} [lean] Sideways drift in metres per metre of height.
 * @property {number} [core]        Fraction of the footprint radius that reaches full height.
 * @property {number} [shoulder]    Height of the outermost columns as a fraction of the full height.
 * @property {number} [fingers]     Chance that an outer column is a detached tall spire.
 * @property {number} [rough]       Scale of the weathering displacement (1 = default).
 * @property {number} [skirt]       Height of the vegetated talus skirt as a fraction of the height.
 * @property {number} [clefts]      How many of the joints between columns are open clefts (1 = default). At 0 the
 *                                  joints are welded shut: the columns make one block with a stepped top.
 * @property {number} [ribs]        Depth of the grooves along the bedding planes (1 = default).
 * @property {number} [beds]        Thickness of the beds between those grooves (1 = default).
 * @property {number} [blocks]      Depth of the cracks that split the rock into blocks (1 = default).
 * @property {[number, number]} [blockSize] Width and height of those blocks in metres ([6.5, 11]).
 *                                  Tall blocks give the towers their upright, splintered grain; low,
 *                                  irregular ones make a knobbly stack of boulders.
 * @property {boolean} [slabs]     Break the rock into slabs instead: horizontal beds a block high, each split by
 *                                  upright joints, every block standing in or out by its own amount with flat,
 *                                  slightly tilted faces. This is how the bare heads in the photos look.
 * @property {number} [lumps]       Scale of the soft weathering (lumps, flutes, roughness), 1 = default. Slabbed
 *                                  rock wants little of it, or its faces turn to pillows.
 * @property {number} [wallPlants]  How many shrubs grow on the walls, as a fraction of the usual number (1 = default).
 * @property {number} [treeScale]   Size of the trees that grow on the rock (1 = default): small shapes carry small trees.
 * @property {number} [topTrees]    Size of the trees on the summit and ledges, on top of treeScale (1 = default): towers wear a cap of larger crowns.
 * @property {number} [forestScale] Size of the forest trees on the talus skirt or on a ground chunk (1 = default).
 * @property {number} [voxelScale]  Grid spacing for this shape, as a multiple of the usual one.
 * @property {number} [crownEdge]   Radius in metres of the rounded edge along the top of each column (1.1). A
 *                                  bigger one weathers a head of rock round, as on the stubs near the viewpoint.
 * @property {(u: number, v: number, fraction: number) => number} [columnHeight]
 *                                  Given a column's place in the joints' own axes and the height picked for it
 *                                  (as a fraction of `height`), the height it is to have. A spec with this
 *                                  cannot be handed to a worker thread: the shape that needs it sets it there.
 */

const DEPTH_BELOW_FOOT = 40;

/**
 * @param {PillarSpec} spec
 * @param {number} seed
 */
export function createPillar(spec, seed) {
  const rng = createRng(mix32(seed, hashString("pillar:" + spec.id)));
  const noise = createNoise(mix32(seed, hashString("pillar-noise:" + spec.id)));

  const H = spec.height;
  const ru = spec.radiusU;
  const rv = spec.radiusV;
  const jointAngle = spec.jointAngle ?? rng.range(0, Math.PI);
  const cosJ = Math.cos(jointAngle);
  const sinJ = Math.sin(jointAngle);
  const taper = spec.taper ?? 0.12;
  const leanX = spec.lean?.[0] ?? 0;
  const leanZ = spec.lean?.[1] ?? 0;
  const core = spec.core ?? 0.5;
  const shoulder = spec.shoulder ?? 0.38;
  const fingers = spec.fingers ?? 0.08;
  const rough = spec.rough ?? 1;
  const skirtTop = (spec.skirt ?? 0.12) * H;

  // --- Bedding: packages of beds, from below the foot to above the top. -------------------
  const beds = [-DEPTH_BELOW_FOOT];
  {
    let y = -DEPTH_BELOW_FOOT;
    while (y < H + 30) {
      // Mostly medium beds, now and then a thick massive one.
      const thick = rng.chance(0.22) ? rng.range(14, 24) : rng.range(5, 12);
      y += thick;
      beds.push(y);
    }
  }
  const nBeds = beds.length - 1; // package k spans beds[k]..beds[k + 1]
  const BED_BLEND = 0.55; // half-width of the transition between two packages
  const yStep = 0.25;
  const bedLookup = new Int16Array(Math.ceil((H + 30 + DEPTH_BELOW_FOOT) / yStep) + 2);
  {
    let k = 0;
    for (let i = 0; i < bedLookup.length; i++) {
      const y = -DEPTH_BELOW_FOOT + i * yStep;
      while (k < nBeds - 1 && y >= beds[k + 1]) k++;
      bedLookup[i] = k;
    }
  }
  const snapToBed = (y) => {
    let best = beds[0];
    for (const b of beds) if (Math.abs(b - y) < Math.abs(best - y)) best = b;
    return best;
  };

  // Stepped taper: the whole cross-section shrinks a little at some bedding planes, so
  // ledges run right around the pillar. scale[k] applies inside package k.
  const scale = new Float32Array(nBeds);
  {
    let s = 1 + taper * 0.35;
    for (let k = 0; k < nBeds; k++) {
      const yMid = (beds[k] + beds[k + 1]) / 2;
      if (yMid > 0) {
        const r = rng();
        // Small steps most of the time, a real ledge now and then, a slight overhang rarely.
        const step = r < 0.14 ? rng.range(0.035, 0.075) : r < 0.24 ? -rng.range(0.01, 0.03) : rng.range(0.0, 0.016);
        s -= step * (taper / 0.12);
      }
      scale[k] = clamp(s, 0.55, 1.25);
    }
  }

  // --- Columns on a jittered grid aligned with the joints. ---------------------------------
  const lines = (radius) => {
    const out = [-radius];
    let x = -radius;
    while (x < radius) {
      x += spec.cell * rng.range(0.78, 1.3);
      out.push(x);
    }
    // Centre the grid on the axis.
    const shift = (out[0] + out[out.length - 1]) / 2;
    return out.map((v) => v - shift);
  };
  const U = lines(ru);
  const V = lines(rv);
  const nu = U.length - 1;
  const nv = V.length - 1;

  const present = new Uint8Array(nu * nv);
  const colTop = new Float32Array(nu * nv);
  const colCu = new Float32Array(nu * nv);
  const colCv = new Float32Array(nu * nv);
  const colHu = new Float32Array(nu * nv);
  const colHv = new Float32Array(nu * nv);
  const colRound = new Float32Array(nu * nv);
  const colTiltU = new Float32Array(nu * nv);
  const colTiltV = new Float32Array(nu * nv);
  const colInset = new Float32Array(nu * nv * nBeds); // per package, includes the crack inset
  // Weathered crowns: toward its top a column narrows, over `colCrown` metres by `colShrink` metres a side.
  const colCrown = new Float32Array(nu * nv);
  const colShrink = new Float32Array(nu * nv);

  const nOff = rng.range(0, 100);
  const jointScale = clamp(spec.cell / 10, 0.5, 1.3);
  let tallest = 0;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const c = j * nu + i;
      const cu = (U[i] + U[i + 1]) / 2;
      const cv = (V[j] + V[j + 1]) / 2;
      const hu = (U[i + 1] - U[i]) / 2;
      const hv = (V[j + 1] - V[j]) / 2;
      const rho = Math.hypot(cu / ru, cv / rv) + 0.22 * noise.noise2(cu / (spec.cell * 1.7) + nOff, cv / (spec.cell * 1.7));
      if (rho > 1.02) continue;

      // Height. Walls here are close to vertical, so a column is either part of the
      // standing tower (near full height) or part of the low shoulder around it; the
      // chance of standing falls from the core outward.
      const t = smoothstep(core, 1.0, rho);
      const trend = noise.noise2(cu / (spec.cell * 2.3) + 31.7, cv / (spec.cell * 2.3) + nOff);
      const standing = rng() + 0.35 * trend > Math.pow(t, 0.8) * 1.15;
      let frac;
      if (standing) {
        // Neighbouring columns share a height trend, so blocks of two or three stand together.
        // The spread is wide: weathering takes columns down one at a time, which leaves a
        // ragged crown and not a flat roof.
        frac = 1 - 0.26 * t - 0.2 * Math.pow(rng(), 1.6) + 0.08 * trend;
        if (t < 0.25 && rng.chance(0.18)) frac *= rng.range(0.72, 0.9); // a notch in the crown
      } else {
        frac = shoulder * rng.range(0.55, 1.25) * (1 + 0.25 * trend);
        if (rng.chance(fingers)) frac = rng.range(0.66, 0.93); // a detached finger beside the tower
      }
      if (spec.kind === "massif" && t < 0.05) frac = lerp(frac, 1, 0.8);
      // A shape built around a pillar (the gate) may set its skyline: its columns' heights by where they stand.
      if (spec.columnHeight) frac = spec.columnHeight(cu, cv, frac);
      const top = snapToBed(clamp(frac, 0.08, 1.02) * H);

      present[c] = 1;
      colTop[c] = top;
      colCu[c] = cu + rng.range(-0.25, 0.25);
      colCv[c] = cv + rng.range(-0.25, 0.25);
      colHu[c] = hu;
      colHv[c] = hv;
      colRound[c] = rng.range(0.9, 2.2);
      colTiltU[c] = rng.range(-0.05, 0.05);
      colTiltV[c] = rng.range(-0.05, 0.05);
      colCrown[c] = Math.min(top * 0.4, rng.range(9, 30));
      colShrink[c] = spec.clefts === 0 ? 0 : Math.max(0, Math.min(hu, hv) - 1.6) * rng.range(0.3, 0.72);
      tallest = Math.max(tallest, top);

      // Joints: most are tight, a good many are open clefts. Narrow columns have narrower clefts.
      // Welded: most joints are closed up, the rest show as hairline cracks.
      const welded = spec.clefts === 0;
      const crack = welded ? (rng.chance(0.4) ? rng.range(0.1, 0.3) : -0.6) : (rng.chance(0.24 * (spec.clefts ?? 1)) ? rng.range(0.9, 1.7) : rng.range(0.2, 0.6)) * jointScale;
      for (let k = 0; k < nBeds; k++) {
        let inset = crack + (welded ? 0 : rng.range(-0.18, 0.22));
        const yMid = (beds[k] + beds[k + 1]) / 2;
        // Blocks that have fallen out: alcoves in the wall, more of them high up.
        if (yMid > skirtTop && rng.chance(0.03 + 0.07 * clamp(yMid / top, 0, 1))) inset += rng.range(1.2, 3.0);
        // A cleft never eats more than a third of the column: no column is left as a pole.
        colInset[c * nBeds + k] = Math.min(inset, Math.min(hu, hv) * 0.3);
      }
    }
  }

  // The talus skirt: a cone of fallen rock around the foot, later covered in forest.
  const skirtRadius = Math.max(ru, rv) * (spec.kind === "massif" ? 0.9 : 0.78);
  const skirtSlope = 0.6; // metres out per metre down
  const skirtAspectU = ru / Math.max(ru, rv);
  const skirtAspectV = rv / Math.max(ru, rv);

  const SMOOTH = 0.9;
  const crownEdge = spec.crownEdge ?? 1.1;
  const maxDisp = 3.0 * rough + 0.5 * Math.max(0, (spec.ribs ?? 1) - 1) + 1.2 * (spec.blocks ?? 1) * (spec.slabs ? 1.6 : 1);

  /** The columns alone, without weathering. */
  function macro(x, y, z) {
    // Undo the lean, then go to joint-aligned coordinates.
    const yl = Math.max(y, 0);
    const px = x - leanX * yl;
    const pz = z - leanZ * yl;
    const u0 = px * cosJ + pz * sinJ;
    const v0 = -px * sinJ + pz * cosJ;

    // Stepped taper around the axis.
    const yi = clamp(Math.floor((y + DEPTH_BELOW_FOOT) / yStep), 0, bedLookup.length - 1);
    const k = bedLookup[yi];
    const kLo = Math.max(k - 1, 0);
    const kHi = Math.min(k + 1, nBeds - 1);
    const t0 = smoothstep(-BED_BLEND, BED_BLEND, y - beds[k]);
    const t1 = smoothstep(-BED_BLEND, BED_BLEND, y - beds[k + 1]);
    const s = scale[kLo] + (scale[k] - scale[kLo]) * t0 + (scale[kHi] - scale[k]) * t1;
    const u = u0 / s;
    const v = v0 / s;

    // The cell under the point, and its eight neighbours.
    let ci = 0;
    while (ci < nu - 1 && u > U[ci + 1]) ci++;
    let cj = 0;
    while (cj < nv - 1 && v > V[cj + 1]) cj++;

    let d = 1e9;
    for (let j = Math.max(cj - 1, 0); j <= Math.min(cj + 1, nv - 1); j++) {
      for (let i = Math.max(ci - 1, 0); i <= Math.min(ci + 1, nu - 1); i++) {
        const c = j * nu + i;
        if (!present[c]) continue;
        const base = c * nBeds;
        const inset = colInset[base + kLo] + (colInset[base + k] - colInset[base + kLo]) * t0 + (colInset[base + kHi] - colInset[base + k]) * t1;
        const r = colRound[c];
        const du = u - colCu[c];
        const dv = v - colCv[c];
        // The crown: the column draws in toward its top, as weathering rounds it off.
        const into = clamp((y - (colTop[c] - colCrown[c])) / colCrown[c], 0, 1);
        const shrink = into * into * colShrink[c];
        const qx = Math.abs(du) - (colHu[c] - inset - shrink) + r;
        const qy = Math.abs(dv) - (colHv[c] - inset - shrink) + r;
        const d2 = (Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r) * s;
        const dTop = y - (colTop[c] + colTiltU[c] * du + colTiltV[c] * dv);
        // Extrusion of the rounded box up to its top, with a rounded upper edge.
        const er = crownEdge;
        const ex = d2 + er;
        const ey = dTop + er;
        const dc = Math.min(Math.max(ex, ey), 0) + Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) - er;
        d = smin(d, dc, SMOOTH);
      }
    }

    // Talus skirt.
    if (y < skirtTop + 12) {
      const rr = Math.hypot(u0 / skirtAspectU, v0 / skirtAspectV);
      // Lumpy rather than a clean cone: gullies and spurs run down it.
      const lump = 1 + 0.28 * noise.noise2(u0 / 26 + nOff, v0 / 26) + 0.12 * noise.noise2(u0 / 9, v0 / 9 + nOff);
      // Below the foot the skirt stops widening: a pillar sunk into a hillside must not push a brim out of it.
      const cone = (rr - (skirtRadius + (skirtTop - Math.max(y, 0)) * skirtSlope) * lump) * 0.62;
      const cap = y - skirtTop - 4 * lump;
      const dSkirt = Math.max(cone, cap);
      d = smin(d, dSkirt, 9);
    }
    return d;
  }

  /**
   * The block the columns would make with no joints between them: how far a point is from its faces, metres,
   * negative inside it. Each column fills its whole cell of the grid here, and counts as part of the block at
   * a height while its top is at least `clear` above that height. For a shape that closes the joints deep
   * inside the pillar (the gate). Measured to the cells next to the point's own, which is far enough for a
   * depth less than a cell's width.
   */
  function block(x, y, z, clear = 0) {
    // To the joints' own axes at this height, as in macro().
    const yl = Math.max(y, 0);
    const px = x - leanX * yl;
    const pz = z - leanZ * yl;
    const yi = clamp(Math.floor((y + DEPTH_BELOW_FOOT) / yStep), 0, bedLookup.length - 1);
    const k = bedLookup[yi];
    const kLo = Math.max(k - 1, 0);
    const kHi = Math.min(k + 1, nBeds - 1);
    const t0 = smoothstep(-BED_BLEND, BED_BLEND, y - beds[k]);
    const t1 = smoothstep(-BED_BLEND, BED_BLEND, y - beds[k + 1]);
    const s = scale[kLo] + (scale[k] - scale[kLo]) * t0 + (scale[kHi] - scale[k]) * t1;
    const u = (px * cosJ + pz * sinJ) / s;
    const v = (-px * sinJ + pz * cosJ) / s;
    let ci = 0;
    while (ci < nu - 1 && u > U[ci + 1]) ci++;
    let cj = 0;
    while (cj < nv - 1 && v > V[cj + 1]) cj++;
    const solid = (i, j) => i >= 0 && i < nu && j >= 0 && j < nv && present[j * nu + i] === 1 && colTop[j * nu + i] - clear >= y;
    // How far the point is from a cell, 0 inside it. A cell past the grid's edge reaches on without end.
    const away = (i, j) => {
      const du = Math.max((i < 0 ? -Infinity : U[Math.min(i, nu)]) - u, u - (i >= nu ? Infinity : U[Math.max(i, -1) + 1]), 0);
      const dv = Math.max((j < 0 ? -Infinity : V[Math.min(j, nv)]) - v, v - (j >= nv ? Infinity : V[Math.max(j, -1) + 1]), 0);
      return Math.hypot(du, dv);
    };
    const inBlock = u >= U[0] && u <= U[nu] && v >= V[0] && v <= V[nv] && solid(ci, cj);
    // Inside: as deep as the nearest cell that is not part of the block is far, and no deeper than the ring of
    // cells looked at. Outside: as far as the nearest cell that is.
    let nearest = Infinity;
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        if (solid(i, j) !== inBlock) nearest = Math.min(nearest, away(i, j));
      }
    }
    if (inBlock) {
      const ring = Math.min(u - (ci > 0 ? U[ci - 1] : -Infinity), (ci + 2 <= nu ? U[ci + 2] : Infinity) - u, v - (cj > 0 ? V[cj - 1] : -Infinity), (cj + 2 <= nv ? V[cj + 2] : Infinity) - v);
      return -Math.min(nearest, ring) * s;
    }
    return Math.min(nearest, spec.cell) * s;
  }

  const o1 = rng.range(0, 50);
  const o2 = rng.range(0, 50);
  const o3 = rng.range(0, 50);
  // Thin beds, a couple of metres each, give the walls their knobbly outline. Only a shape
  // that is meshed finely can show them; the others get thicker beds.
  const fine = (spec.voxelScale ?? 1) < 0.9;
  const bedScale = spec.beds ?? 1;
  const ribA = (fine ? rng.range(1.7, 2.4) : rng.range(3.1, 4.2)) * bedScale;
  const ribB = (fine ? rng.range(3.6, 5.2) : rng.range(5.3, 7.1)) * bedScale;
  const ribDepth = (spec.ribs ?? 1) * 0.45;
  const blockDepth = spec.blocks ?? 1;
  const [blockWidth, blockHeight] = spec.blockSize ?? [6.5, 11];
  // A crack has to be a few grid cells wide to show at all.
  const crackWidth = fine ? 0.75 : 1.5;
  const cellOut = [0, 0];
  const slabs = spec.slabs ?? false;
  const lumps = spec.lumps ?? 1;
  const edgeOut = [0, 0, 0, 0];
  // Slab cracks are kept narrow, little more than a grid cell, so the blocks keep sharp edges.
  const slabCrack = fine ? 0.36 : 0.8;
  /** A random number for each slab bed, by its number. */
  const bedHash = (n, salt) => {
    const h = Math.sin(n * 91.7 + salt + o2) * 43758.5453;
    return h - Math.floor(h);
  };
  // Slab beds have their own layering, of uneven thickness around the block height: a few
  // thin beds, mostly middling ones, now and then a massive one.
  const slabBeds = [];
  const slabLookup = new Int16Array(slabs ? Math.ceil((H + 40 + DEPTH_BELOW_FOOT) / yStep) + 2 : 0);
  if (slabs) {
    let y = -DEPTH_BELOW_FOOT;
    slabBeds.push(y);
    while (y < H + 40) {
      const r = rng();
      y += (r < 0.3 ? rng.range(0.45, 0.8) : r < 0.82 ? rng.range(0.8, 1.4) : rng.range(1.4, 2.4)) * blockHeight;
      slabBeds.push(y);
    }
    let k = 0;
    for (let i = 0; i < slabLookup.length; i++) {
      const yy = -DEPTH_BELOW_FOOT + i * yStep;
      while (k < slabBeds.length - 2 && yy >= slabBeds[k + 1]) k++;
      slabLookup[i] = k;
    }
  }

  /**
   * Slabs: the rock splits along horizontal beds about a block high, and each bed along
   * upright joints of its own, so the joints of one bed do not line up with the next. Every
   * block then stands in or out by its own amount and its face is tilted a little, which
   * gives flat faces with sharp, stepped edges. The cracks between blocks are narrow and
   * deep where they have opened.
   */
  function slab(x, y, z) {
    // Bend beds and joints a little so that no crack is a ruled line.
    const yb = y + 0.6 * noise.noise3(x / 17 + o1, y / 29, z / 17 + o2);
    const bed = slabLookup[clamp(Math.floor((yb + DEPTH_BELOW_FOOT) / yStep), 0, slabLookup.length - 1)];
    const lo = slabBeds[bed];
    const hi = slabBeds[bed + 1];
    const toBed = Math.min(Math.abs(yb - lo), Math.abs(hi - yb));
    const bx = x + 0.9 * noise.noise3(x / 7 + o2, y / 9, z / 7);
    const bz = z + 0.9 * noise.noise3(x / 7, y / 9 + o1, z / 7);
    noise.edges2(bx / blockWidth + bed * 0.37, bz / blockWidth - bed * 0.61, bed & 1023, edgeOut);
    const toJoint = edgeOut[0] * blockWidth;
    const id = edgeOut[1];
    // In or out by block, and a little by bed so that whole courses step back. The steps,
    // more than the cracks, are what draw the blocks: they keep sharp corners.
    let w = blockDepth * (0.75 * (id - 0.5) + 0.4 * (bedHash(bed, 3.1) - 0.5));
    // Each face is tilted a little about its centre, so that neighbouring blocks catch the
    // light differently. Three more random numbers come from the id.
    const tx = (((id * 7.13) % 1) - 0.5) * 0.36;
    const tz = (((id * 13.7) % 1) - 0.5) * 0.36;
    const ty = (((id * 3.71) % 1) - 0.5) * 0.16;
    w += blockDepth * (tx * edgeOut[2] * blockWidth + tz * edgeOut[3] * blockWidth + ty * (yb - (lo + hi) / 2));
    // The cracks. Most bedding planes are hairlines, some have opened, a few are deep
    // recesses; the joints open here and there along the wall.
    const b = bedHash(bed, 9.7);
    const bedOpen = b < 0.45 ? 0.12 : b < 0.85 ? 0.45 : 1.1;
    const opened = smoothstep(-0.35, 0.35, noise.noise3(x / 8 + o3, y / 10 + o1, z / 8));
    w += blockDepth * 0.6 * bedOpen * (1 - smoothstep(0, slabCrack * 1.1, toBed));
    w += blockDepth * 0.45 * (0.25 + 0.8 * opened) * (1 - smoothstep(0, slabCrack, toJoint));
    return w;
  }

  /** How far a bedding plane has opened, 0 (welded shut) to about 1.4, by the plane's number. */
  const planeOpen = (plane, salt) => {
    const h = Math.sin(plane * 127.1 + salt + o3) * 43758.5453;
    const f = h - Math.floor(h);
    return f < 0.28 ? 0 : 0.35 + 1.05 * f;
  };

  /** Weathering: how far the surface is pushed in (positive) or out (negative). */
  function weathering(x, y, z) {
    // Large lumps and hollows.
    let w = 1.15 * lumps * noise.fbm3(x / 17 + o1, y / 23, z / 17, 3);
    // Vertical fluting: runnels that water has cut down the walls, in two widths. This is
    // the grain of these pillars: they read as bundles of upright ribs, not as stacked beds.
    w += lumps * (0.72 * noise.noise3(x / 4.6 + o2, y / 52, z / 4.6) + 0.26 * noise.noise3(x / 2.1, y / 30 + o2, z / 2.1));
    // Medium roughness.
    w += 0.42 * lumps * noise.fbm3(x / 3.4, y / 3.4 + o3, z / 3.4, 2);
    // Bedding: shallow grooves along the bedding planes, slightly wavy.
    const wy = y + 1.3 * noise.noise3(x / 31 + o3, y / 19, z / 31);
    const fa = wy / ribA;
    const fb = wy / ribB + 0.37;
    const ga = Math.abs(fa - Math.round(fa)) * ribA; // metres to the nearest plane
    const gb = Math.abs(fb - Math.round(fb)) * ribB;
    // Not every bedding plane has opened: some are deep grooves, some hairlines, some
    // welded shut, and a groove comes and goes along the wall.
    const openA = planeOpen(Math.round(fa), 17.3) * smoothstep(-0.35, 0.25, noise.noise3(x / 9 + o1, y / 6, z / 9));
    const openB = planeOpen(Math.round(fb), 71.9) * smoothstep(-0.45, 0.15, noise.noise3(x / 13, y / 8 + o2, z / 13));
    w += ribDepth * (fine ? 0.34 * openA * (1 - smoothstep(0, 0.5, ga)) + 0.5 * openB * (1 - smoothstep(0, 0.75, gb)) : 0.22 * openA * (1 - smoothstep(0, 0.75, ga)) + 0.36 * openB * (1 - smoothstep(0, 0.95, gb)));
    // Fractures: the rock is broken into irregular blocks, and the cracks between them have
    // opened here and there. The cells are bent by noise so that no crack is a flat plane.
    if (slabs) {
      w += slab(x, y, z);
    } else if (blockDepth > 0) {
      const bx = x + 2.4 * noise.noise3(x / 12 + o2, y / 15, z / 12);
      const bz = z + 2.4 * noise.noise3(x / 12, y / 15 + o1, z / 12);
      noise.cells3(bx / blockWidth + o1, y / blockHeight, bz / blockWidth + o3, cellOut);
      // Roughly metres from the crack.
      const toCrack = (cellOut[1] - cellOut[0]) * Math.min(blockWidth, blockHeight) * 0.5;
      const opened = smoothstep(-0.3, 0.3, noise.noise3(x / 8 + o3, y / 10 + o1, z / 8));
      w += blockDepth * (0.35 + 0.85 * opened) * (1 - smoothstep(0, crackWidth, toCrack));
    }
    return w * rough;
  }

  function sdf(x, y, z) {
    const d = macro(x, y, z);
    if (d > maxDisp + 1.5 || d < -(maxDisp + 1.5)) return d;
    return d + weathering(x, y, z);
  }

  const reach = Math.max(ru, rv) * 1.3 + skirtTop * skirtSlope * 1.42 + Math.abs(leanX) * H + Math.abs(leanZ) * H + 6;
  return {
    spec,
    sdf,
    macro,
    block,
    /** For a shape that cuts into the pillar and wants the cut faces weathered like the rest: the displacement and its limit. */
    weathering,
    maxDisp,
    height: tallest,
    skirtTop,
    bounds: {
      min: [-reach, -DEPTH_BELOW_FOOT + 4, -reach],
      max: [reach, tallest + 8, reach],
    },
  };
}
