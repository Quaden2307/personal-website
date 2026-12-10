import * as THREE from "three/webgpu";
import { abs, float, max, select, smoothstep, sqrt } from "three/tsl";
import { CENTRE, FLOOR, FOOT, HEADING, MOUNTAIN, PASSAGE } from "./gate";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

/**
 * The mountain's shade at the gate, for leaves (SceneLight.shade in materials.ts). The low sun stands behind the
 * mountain, in the arch as seen from the plaza: the slopes beside the stairs, the trees round the plaza, the plants on
 * the cliff and the forest below all lie in the mountain's shade, lit by the sky, except where the sun shines through
 * the arch. So in the photo of Tianmen's gate the greenery there is a deep, shaded green, and only the leaves the beam
 * through the arch catches glow gold. The light on surfaces in this world comes from elsewhere than the sun (see
 * lightAzimuth in look.ts) and keeps lighting the rock and the paving; this takes it, and the sun's glow through the
 * leaves, off the leaves the mountain hides the sun from.
 *
 * Worked out at the corners of what is drawn, not at every pixel: it changes over metres, and the forest's ground,
 * the crowns and the cards of leaves have corners closer together than that near the gate.
 */

/** Along the gate's axis (z in its frame): the shade starts a little behind the arch's near mouth, so the cliff's face is in it, is whole from the second number to the third, and has gone by the fourth, out over the forest below the plaza. Metres. */
const ALONG = [-10, 20, 330, 480] as const;
/** Across the axis (|x|): whole out to the first, gone by the second, metres. */
const ACROSS = [200, 320] as const;

/** The top of the mountain, metres: its foot and the baked mountain's height (the gate's shape in world.json). */
const TOP = FOOT + 236;
/**
 * Where the line toward the sun passes over the mountain's far side, how far below its top that line must pass for the
 * mountain to hide the sun, and how far for it to hide it wholly, metres: the summit's own plants, and anything tall
 * enough far enough out, see over it.
 */
const BELOW_TOP = [5, 40] as const;

/** The beam through the arch fades over this far outside the opening's edge, metres, as the censer's smoke does (gateCenser.ts). */
const BEAM_EDGE = 4;

/**
 * How far outside the arch's opening a point of one of its mouths lies, metres, 0 inside: (x, y) across the mouth in
 * the gate's frame and the world's height. As outsideOpening in gate.ts, for the shader.
 */
function outsideOpening(x: FloatNode, y: FloatNode): FloatNode {
  const up = y.sub(FLOOR.y);
  const across = max(abs(x).sub(PASSAGE.halfWidth), 0);
  const below = sqrt(across.mul(across).add(up.mul(up)));
  const u = x.div(PASSAGE.halfWidth);
  const v = max(up.sub(PASSAGE.wall), 0).div(PASSAGE.top);
  const r = sqrt(u.mul(u).add(v.mul(v)));
  const reach = sqrt(u.mul(u).mul(PASSAGE.halfWidth * PASSAGE.halfWidth).add(v.mul(v).mul(PASSAGE.top * PASSAGE.top)));
  const arch = max(r.sub(1), 0).mul(reach).div(max(r, 1e-4));
  return select(up.lessThan(0), below, select(up.lessThanEqual(PASSAGE.wall), across, arch));
}

/**
 * The shade at a point in the world, 1 in the open, 0 where the mountain hides the sun: `sun` is toward the sun's place
 * in the sky (SceneLight.sun).
 */
export function createGateShade(sun: THREE.Vector3): (position: Vec3Node) => FloatNode {
  const cosH = Math.cos(HEADING);
  const sinH = Math.sin(HEADING);
  // The sun's direction in the gate's frame, turned as toLocal turns a point.
  const toward = { x: sun.x * cosH - sun.z * sinH, y: sun.y, z: sun.x * sinH + sun.z * cosH };
  // With the sun not out beyond the far side of the mountain, the mountain hides it from nothing in front.
  if (toward.z > -0.05) return () => float(1);
  // How far the line toward the sun climbs for each metre it goes along the axis toward the far side.
  const climb = -toward.y / toward.z;
  return (position) => {
    const dx = position.x.sub(CENTRE[0]);
    const dz = position.z.sub(CENTRE[1]);
    const x = dx.mul(cosH).sub(dz.mul(sinH));
    const z = dx.mul(sinH).add(dz.mul(cosH));
    const y = position.y;
    // The line's height over the mountain's far side.
    const over = y.add(z.add(MOUNTAIN.radiusV).mul(climb));
    const within = smoothstep(ALONG[0], ALONG[1], z)
      .mul(float(1).sub(smoothstep(ALONG[2], ALONG[3], z)))
      .mul(float(1).sub(smoothstep(ACROSS[0], ACROSS[1], abs(x))))
      .mul(float(1).sub(smoothstep(TOP - BELOW_TOP[1], TOP - BELOW_TOP[0], over)));
    // The beam: the line from the point toward the sun must pass over the top of the stairs, beyond which the floor is
    // level and the line only climbs, and then through both mouths' openings (as the censer's smoke is lit, gateCenser.ts).
    let beam = smoothstep(FLOOR.y - 0.3, FLOOR.y + 0.9, y.add(max(z.sub(FLOOR.south), 0).mul(climb)));
    for (const mouth of [PASSAGE.south, PASSAGE.north]) {
      const t = max(z.sub(mouth), 0).div(-toward.z);
      beam = beam.mul(float(1).sub(smoothstep(0, BEAM_EDGE, outsideOpening(x.add(t.mul(toward.x)), y.add(t.mul(toward.y))))));
    }
    return float(1).sub(within.mul(float(1).sub(beam)));
  };
}
