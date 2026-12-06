/**
 * What is seen through the plane's windows: the inside of the cabin, worked out in the shader rather than built.
 *
 * Windows painted dark read as a toy. Real ones show the cabin behind them, and it shifts against the frame as the
 * view moves: the pilot in the left seat, the seat backs, the panel under the windscreen, and the windows on the far
 * side with the sky through them. So for each point of glass this follows the line of sight into a box the size of
 * the cabin, finds the first thing it meets (a few boxes, and a ball for the pilot's head), and lights that with a
 * share of the sky and the sun, as the light coming in through the windows would. The glass is tinted, and the more
 * glancing the view, the more it reflects and the less of the cabin it shows.
 *
 * All in the plane's own coordinates: the nose toward -Z, +Y up, +X the right wing.
 */
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  cameraPosition,
  color,
  dot,
  float,
  max,
  min,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalLocal,
  positionLocal,
  pow,
  select,
  smoothstep,
  sqrt,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { surroundings } from "./lighting";

type FloatNode = THREE.Node<"float">;
type Vec3Node = THREE.Node<"vec3">;
type Box = { lo: [number, number, number]; hi: [number, number, number]; colour: number };

/** The inside of the cabin: from the panel to the bulkhead behind the back seat, floor to roof, wall to wall (m). */
const CABIN = { lo: [-0.62, -0.42, -1.72] as const, hi: [0.62, 1.0, 1.3] as const };

/** What stands in the cabin. The pilot sits in the left seat; the right seat and the back seat are empty. */
const FURNITURE: Box[] = [
  // The instrument panel under the windscreen.
  { lo: [-0.6, -0.12, -1.72], hi: [0.6, 0.6, -1.42], colour: 0x1d1e21 },
  // The front seats' backs, and the right seat's cushion.
  { lo: [-0.5, -0.14, -0.44], hi: [-0.1, 0.8, -0.32], colour: 0x3a342f },
  { lo: [0.1, -0.14, -0.44], hi: [0.5, 0.8, -0.32], colour: 0x3a342f },
  { lo: [0.1, -0.24, -0.92], hi: [0.5, -0.06, -0.44], colour: 0x3a342f },
  // The back seat.
  { lo: [-0.56, -0.14, 0.55], hi: [0.56, 0.6, 0.68], colour: 0x3a342f },
  { lo: [-0.56, -0.24, 0.1], hi: [0.56, -0.06, 0.56], colour: 0x3a342f },
];
type Ellipsoid = { centre: [number, number, number]; radii: [number, number, number] };
/** The pilot, in the left seat: shoulders, neck, head, and the ear cups of a headset. */
const PILOT = {
  body: { centre: [-0.3, 0.33, -0.64], radii: [0.2, 0.3, 0.13] } as Ellipsoid,
  neck: { centre: [-0.3, 0.64, -0.7], radii: [0.05, 0.07, 0.05] } as Ellipsoid,
  head: { centre: [-0.3, 0.77, -0.72], radii: [0.085, 0.11, 0.1] } as Ellipsoid,
  cups: [
    { centre: [-0.39, 0.76, -0.71], radii: [0.03, 0.05, 0.045] },
    { centre: [-0.21, 0.76, -0.71], radii: [0.03, 0.05, 0.045] },
  ] as Ellipsoid[],
  shirt: 0x5b6b7c,
  skin: 0xa77a5c,
  hair: 0x2b211b,
  headset: 0x1e1f22,
  glasses: 0x0c0d0f,
};

/** How much of the light outside reaches the inside of the cabin: from the sky all round, and from the sun on surfaces that face it. */
const SKY_INSIDE = 0.32;
const SUN_INSIDE = 0.4;
/** What one pane of the tinted glass lets through: grey with a touch of green. */
const TINT = [0.6, 0.63, 0.62] as const;

/** A rounded rectangle's signed distance in the plane of the side windows (z along the body, y up). Matches the paint's. */
function window2d(z: FloatNode, y: FloatNode, cz: number, cy: number, hz: number, hy: number, r: number): FloatNode {
  const q = vec2(abs(z.sub(cz)).sub(hz - r), abs(y.sub(cy)).sub(hy - r));
  return max(q, vec2(0, 0)).length().add(min(max(q.x, q.y), 0)).sub(r);
}

/** The sky as the vehicle lighting paints it, in a direction in world space: deeper overhead, bright at the horizon, glowing toward the sun. */
function skyToward(direction: Vec3Node): Vec3Node {
  const up = direction.y;
  const zenith = surroundings.sky.mul(0.8);
  const horizon = surroundings.sky.mul(1.25);
  const above = mix(horizon, zenith, sqrt(max(up, 0)));
  const below = surroundings.ground.mul(0.8).add(surroundings.sky.mul(0.35));
  const toSun = max(dot(direction, surroundings.toSun), 0);
  const glow = toSun.pow(6).mul(0.035).add(toSun.pow(48).mul(0.3));
  return mix(below, above, smoothstep(-0.05, 0.08, up)).add(surroundings.sun.mul(glow));
}

/**
 * The light that comes out of the window glass from the cabin behind it, to be added to the glass's own reflection.
 * `glass` is how much of a point is window (0 to 1); elsewhere this is black and costs next to nothing.
 */
export function cabinView(glass: FloatNode): Vec3Node {
  return Fn(() => {
    const seen = vec3(0, 0, 0).toVar();
    If(glass.greaterThan(0.001), () => {
      // The line of sight in the plane's coordinates, from the camera through this point of glass.
      const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const origin = positionLocal;
      const along = origin.sub(eye).normalize();
      const inverse = vec3(1, 1, 1).div(along);
      const sunLocal = modelWorldMatrixInverse.mul(vec4(surroundings.toSun, 0)).xyz.normalize();

      // Where the line of sight crosses into the cabin and where it leaves.
      const cabinLo = vec3(...CABIN.lo);
      const cabinHi = vec3(...CABIN.hi);
      const a = cabinLo.sub(origin).mul(inverse);
      const b = cabinHi.sub(origin).mul(inverse);
      const enter = max(max(min(a.x, b.x), min(a.y, b.y)), max(min(a.z, b.z), 0));
      const leave = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));

      // The nearest thing met inside: start with the far wall, then try each piece of furniture and the head.
      const nearest = leave.toVar();
      const albedo = vec3(0, 0, 0).toVar();
      const normal = vec3(0, 1, 0).toVar();
      const outside = float(0).toVar();

      // The walls: which one the line of sight leaves through, and whether there is a window in it there.
      const exit = origin.add(along.mul(leave));
      const onSide = select(max(a.x, b.x).lessThanEqual(leave.add(1e-4)), float(1), float(0));
      const onFront = select(max(a.z, b.z).lessThanEqual(leave.add(1e-4)).and(along.z.lessThan(0)), float(1), float(0));
      const onRoof = select(max(a.y, b.y).lessThanEqual(leave.add(1e-4)).and(along.y.greaterThan(0)), float(1), float(0));
      const onFloor = select(max(a.y, b.y).lessThanEqual(leave.add(1e-4)).and(along.y.lessThan(0)), float(1), float(0));
      const sideWindow = min(
        min(window2d(exit.z, exit.y, -0.66, 0.7, 0.45, 0.27, 0.07), window2d(exit.z, exit.y, 0.27, 0.7, 0.32, 0.25, 0.07)),
        window2d(exit.z, exit.y, 0.98, 0.62, 0.18, 0.15, 0.08),
      );
      outside.assign(
        max(smoothstep(0, 0.012, sideWindow.negate()).mul(onSide), smoothstep(0.58, 0.64, exit.y).mul(onFront)),
      );
      albedo.assign(
        mix(mix(color(0x857e73), color(0xb3ada1), onRoof), color(0x2a2826), onFloor),
      );
      // Facing into the cabin: the side walls, the front, the roof, the floor, or else the bulkhead at the back.
      normal.assign(
        select(
          onSide.greaterThan(0.5),
          vec3(along.x.sign().negate(), 0, 0),
          select(
            onFront.greaterThan(0.5),
            vec3(0, 0, 1),
            select(onRoof.greaterThan(0.5), vec3(0, -1, 0), select(onFloor.greaterThan(0.5), vec3(0, 1, 0), vec3(0, 0, -1))),
          ),
        ),
      );

      for (const piece of FURNITURE) {
        const lo = vec3(...piece.lo);
        const hi = vec3(...piece.hi);
        const t0 = lo.sub(origin).mul(inverse);
        const t1 = hi.sub(origin).mul(inverse);
        const near = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
        const far = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
        If(near.lessThan(far).and(near.greaterThan(enter)).and(near.lessThan(nearest)), () => {
          nearest.assign(near);
          albedo.assign(color(piece.colour));
          outside.assign(0);
          // The face it was met on: the one whose crossing came last.
          const centre = vec3(...piece.lo.map((v, i) => (v + piece.hi[i]) / 2) as [number, number, number]);
          const half = vec3(...piece.lo.map((v, i) => (piece.hi[i] - v) / 2) as [number, number, number]);
          const q = origin.add(along.mul(near)).sub(centre).div(half);
          const qa = abs(q);
          normal.assign(
            select(
              qa.x.greaterThan(max(qa.y, qa.z)),
              vec3(q.x.sign(), 0, 0),
              select(qa.y.greaterThan(qa.z), vec3(0, q.y.sign(), 0), vec3(0, 0, q.z.sign())),
            ),
          );
        });
      }

      // The pilot. Each part is an ellipsoid: stretched into a ball, the line of sight meets it where it meets the ball.
      type Paint = THREE.Node<"vec3"> | THREE.Node<"color">;
      const meet = (part: Ellipsoid, paint: (at: Vec3Node, facing: Vec3Node) => Paint) => {
        const radii = vec3(...part.radii);
        const start = origin.sub(vec3(...part.centre)).div(radii);
        const step = along.div(radii);
        const a2 = dot(step, step);
        const b2 = dot(start, step);
        const gap = b2.mul(b2).sub(a2.mul(dot(start, start).sub(1)));
        If(gap.greaterThan(0), () => {
          const hit = b2.negate().sub(sqrt(gap)).div(a2);
          If(hit.greaterThan(enter).and(hit.lessThan(nearest)), () => {
            nearest.assign(hit);
            const at = start.add(step.mul(hit));
            const facing = at.div(radii).normalize();
            normal.assign(facing);
            albedo.assign(paint(at, facing));
            outside.assign(0);
          });
        });
      };
      meet(PILOT.body, () => color(PILOT.shirt));
      meet(PILOT.neck, () => color(PILOT.skin));
      // Hair over the top and back of the head, the face in front with sunglasses across it, a headset band over the crown.
      meet(PILOT.head, (at, facing) => {
        const hair = smoothstep(0.1, 0.35, max(facing.y.mul(0.9).add(facing.z.mul(0.6)), facing.z.mul(1.1).sub(0.1)));
        const band = smoothstep(0.86, 0.9, at.y).mul(smoothstep(0.22, 0.32, abs(at.z)).oneMinus());
        const glasses = smoothstep(0.25, 0.45, facing.z.negate()).mul(smoothstep(0.02, 0.08, at.y)).mul(smoothstep(0.3, 0.36, at.y).oneMinus());
        const head = mix(mix(color(PILOT.skin), color(PILOT.hair), hair), color(PILOT.headset), band);
        return mix(head, color(PILOT.glasses), glasses);
      });
      for (const cup of PILOT.cups) meet(cup, () => color(PILOT.headset));

      // Light inside: a share of the sky from every side, and the sun on what faces it.
      const lit = surroundings.sky.mul(SKY_INSIDE).add(surroundings.sun.mul(max(dot(normal, sunLocal), 0).mul(SUN_INSIDE)));
      const inside = albedo.mul(lit);
      // Through a far window: the sky beyond, through a second pane.
      const beyond = skyToward(modelWorldMatrix.mul(vec4(along, 0)).xyz.normalize()).mul(vec3(...TINT));
      const behindGlass = mix(inside, beyond, outside).mul(vec3(...TINT));

      // Glass reflects more, and shows less of what is behind it, the more glancing the view (Schlick's Fresnel).
      const facing = abs(dot(normalLocal, along)).clamp(0, 1);
      const reflected = pow(facing.oneMinus(), 5).mul(0.96).add(0.04);
      // A line of sight that misses the cabin box (only at the very edge of a window, seen edge on) shows nothing.
      const throughCabin = select(enter.lessThan(leave), float(1), float(0));
      seen.assign(behindGlass.mul(reflected.oneMinus()).mul(glass).mul(throughCabin));
    });
    return seen;
  })() as Vec3Node;
}
