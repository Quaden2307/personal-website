import type * as THREE from "three/webgpu";
import { floor, float, hash, sin, smoothstep, uint, vec2, vec3 } from "three/tsl";
import { CENTRE, HEADING, PLAZA, WIND } from "./gate";
import { blowAt } from "./gateLife";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;

/**
 * The trees round the gate in the breeze that lifts the ribbons on the balustrades, bends the incense smoke and
 * sways the shrubs beside the stairs (blowAt in gateLife.ts): each crown leans a little downwind, further as a gust
 * rolls over it and back as it passes, so the gusts can be seen crossing the forest on the slopes round the plaza
 * and the stairs, and it rocks slowly from side to side across the wind, as trees do, at a pace and a time of its
 * own, more while a gust blows. Its top goes furthest, its foot not at all. The crowns are drawn round the camera wherever it is (crowns.ts); only those
 * near the gate move, so the forest everywhere else, and the views of the pillars, stay as they were.
 */

/**
 * How far a crown leans, metres for each metre of its height at its top (less further down, and nothing at its
 * foot): downwind always a little and this much more in a full gust; across the wind, rocking `rock` either side,
 * a third of that in still air, at one of three rates, `rate` radians a second and `step` more for each, all whole
 * hundredths so that nothing jumps when the shader's clock starts again (CLOCK_WRAP in gateLife.ts). Stiffer than
 * the shrubs (gateUndergrowth.ts): a crown seven metres high leans a quarter of a metre in a full gust.
 */
const TREES = { still: 0.004, gust: 0.03, rock: 0.012, rate: 0.9, step: 0.2 } as const;
/** Crowns within the first distance of the middle of the plaza sway fully, and those past the second not at all, metres. */
const REACH = [200, 300] as const;
/** Nor do those beyond the arch: none further out along the gate's frame than the first, all of them nearer in than the second, metres. */
const BEYOND = [-40, -10] as const;

/**
 * How far the breeze has moved a point of a tree, in the world: `foot` is where the tree stands, in the world,
 * `height` the crown's height, metres, and `share` how far up it the point is, from 0 at its foot to 1 at its top.
 */
export type TreeSway = (foot: Vec3Node, height: FloatNode, share: FloatNode) => Vec3Node;

/** The trees' sway, by the shader's clock the ribbons blow by (GateLife.clock). */
export function createTreeSway(clock: FloatNode): TreeSway {
  const [cos, sin0] = [Math.cos(HEADING), Math.sin(HEADING)];
  // The wind's way in the world (as gateUndergrowth.ts turns its cards' places there), and the way across it.
  const [windX, windZ] = [WIND[0] * cos + WIND[1] * sin0, -WIND[0] * sin0 + WIND[1] * cos];
  const downwind = vec3(windX, 0, windZ);
  const beside = vec3(-windZ, 0, windX);
  const middle = vec2(0, (PLAZA.north + PLAZA.south) / 2);
  return (foot, height, share) => {
    // Into the gate's frame, where the wind is worked out (as toLocal in gate.ts turns a place).
    const x = foot.x.sub(CENTRE[0]);
    const z = foot.z.sub(CENTRE[1]);
    const across = x.mul(cos).sub(z.mul(sin0));
    const along = x.mul(sin0).add(z.mul(cos));
    const near = float(1)
      .sub(smoothstep(REACH[0], REACH[1], vec2(across, along).sub(middle).length()))
      .mul(smoothstep(BEYOND[0], BEYOND[1], along));
    const blow = blowAt(across, along, clock);
    // A number of the tree's own, from the metre it stands on (no two crowns stand that close): the same for its
    // crown and the leaves on it. Made positive before it becomes a whole number, as the world reaches out either way.
    const own = hash(
      floor(foot.x.add(8192))
        .toUint()
        .mul(uint(73_856_093))
        .add(floor(foot.z.add(8192)).toUint().mul(uint(19_349_663))),
    );
    const rate = floor(own.mul(3)).mul(TREES.step).add(TREES.rate);
    const rock = sin(clock.mul(rate).add(own.mul(Math.PI * 40)));
    const reach = height.mul(share.mul(share)).mul(near);
    const lean = blow.mul(TREES.gust).add(TREES.still);
    const sway = rock.mul(blow.mul(2 / 3).add(1 / 3)).mul(TREES.rock);
    return downwind.mul(lean.mul(reach)).add(beside.mul(sway.mul(reach)));
  };
}
