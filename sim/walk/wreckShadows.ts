/**
 * The shadows of the walker's pieces once they have fallen apart (wreck.ts), drawn the way the walker's own is
 * (walker.ts): on a sheet laid on the floor under each piece, which darkens the ground by multiplying it toward the
 * colour that shade takes on under the sky. Each piece casts a shape along the ground away from the sun, worked out
 * from where it is and how high it is: the head an ellipse, a hat the circle of its brim and the shape of its crown,
 * the body the cone it is, lying on its side, with the disc of its base standing up at one end. Under each, a soft
 * dark patch where it touches the floor, which goes as it leaves the floor in a bounce.
 *
 * Each shape is made of rounded strokes that narrow from one end to the other ("uneven capsules"), worked out on
 * the CPU each frame in the sheet's own metres and drawn by one small shader per sheet.
 */
import * as THREE from "three/webgpu";
import { abs, dot, float, Fn, max, min, mix, positionLocal, select, smoothstep, sqrt, uniform, vec2, vec3 } from "three/tsl";
import type { WalkToPlane } from "../core/types";
import { FIGURE } from "./figure";
import type { HatShadow } from "./hats";
import { turnVector, WRECK, type WreckPose } from "./wreck";

type Ground = WalkToPlane["floor"];
type FloatNode = THREE.Node<"float">;
type Vec2Node = THREE.Node<"vec2">;
type ColourNode = THREE.Node<"vec3"> | THREE.Node<"color">;

/** How far a sheet sits above the floor (m), how dark the patch under a piece is at most (0 to 1), and the margin round each shape (m). */
const LIFT = 0.02;
const TOUCH = 0.5;
const MARGIN = 0.25;
/** The narrow end of the body's cone, as its shadow draws it (m). */
const TIP = 0.02;

/** One stroke of a shape: from (ax, ay) to (bx, by) across and away on the sheet (m), `ra` wide at the first end and `rb` at the second. A negative `ra` is none. */
interface Stroke {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  ra: number;
  rb: number;
}

const none = (): Stroke => ({ ax: 0, ay: 0, bx: 0, by: 0.01, ra: -1, rb: -1 });

/** A point as it falls on a sheet: across and away on it (m), and how high it was over the floor, square to it. */
interface Spot {
  x: number;
  y: number;
  up: number;
}

/** The floor at (x, z) if there is some within half a metre of `near`, or else `near`: so that a wall or a drop beside a piece does not tilt its sheet. */
function floorNear(ground: Ground, x: number, z: number, near: number): number {
  const there = ground(x, z);
  return there !== null && Math.abs(there - near) < 0.5 ? there : near;
}

/**
 * The distance from `p` to a stroke that narrows from radius `ra` at `a` to `rb` at `b` (negative inside): Inigo
 * Quilez's uneven capsule. The ends must be apart by more than the radii differ, which `Sheet.write` sees to.
 */
const unevenCapsule = Fn(([p, a, b, ra, rb]: [Vec2Node, Vec2Node, Vec2Node, FloatNode, FloatNode]) => {
  const q0 = p.sub(a);
  const pb = b.sub(a);
  const h = dot(pb, pb);
  const q = vec2(abs(dot(q0, vec2(pb.y, pb.x.negate()))), dot(q0, pb)).div(h);
  const k0 = ra.sub(rb);
  const c = vec2(sqrt(h.sub(k0.mul(k0)).max(1e-8)), k0);
  const k = c.x.mul(q.y).sub(c.y.mul(q.x));
  const m = dot(c, q);
  const n = dot(q, q);
  const toA = sqrt(h.mul(n)).sub(ra);
  const toB = sqrt(h.mul(n.add(1).sub(q.y.mul(2))).max(0)).sub(rb);
  const toSide = m.sub(ra);
  return select(k.lessThan(0), toA, select(k.greaterThan(c.x), toB, toSide));
});

class Sheet {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  /** The two strokes it casts, the stroke of the patch it touches the floor with, and the sheet's own extent on the floor: each in the sheet's metres. */
  private readonly castA = uniform(new THREE.Vector4(0, 0, 0, 0.01));
  private readonly castB = uniform(new THREE.Vector4(0, 0, 0, 0.01));
  private readonly castR = uniform(new THREE.Vector4(-1, -1, -1, -1));
  private readonly touch = uniform(new THREE.Vector4(0, 0, 0, 0.01));
  /** The touching patch's radii at its two ends, how far its edge spreads, and how dark it is (0 to 1). */
  private readonly touchR = uniform(new THREE.Vector4(0, 0, 0.2, 0));
  /** How soft the edge of what it casts is (m). */
  private readonly edge = uniform(0.03);
  /** Where on the floor the sheet starts and how big it is (m): across and away. */
  private readonly box = uniform(new THREE.Vector4(-1, -1, 2, 2));

  constructor(geometry: THREE.BufferGeometry, name: string, sunlit: FloatNode, shadeTint: ColourNode) {
    const material = new THREE.MeshBasicNodeMaterial({ depthWrite: false, transparent: true });
    // The ground under the sheet is multiplied by the sheet's colour: white leaves it as it is.
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.ZeroFactor;
    material.blendDst = THREE.SrcColorFactor;
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
    const box = this.box;
    const point = vec2(box.x.add(positionLocal.x.mul(box.z)), box.y.add(positionLocal.y.mul(box.w)));
    const castA = this.castA;
    const castB = this.castB;
    const castR = this.castR;
    const first = select(castR.x.lessThan(0), float(1e3), unevenCapsule(point, castA.xy, castA.zw, castR.x, castR.y));
    const second = select(castR.z.lessThan(0), float(1e3), unevenCapsule(point, castB.xy, castB.zw, castR.z, castR.w));
    const cast_ = min(first, second);
    const cast = float(1).sub(smoothstep(this.edge.negate(), this.edge, cast_)).mul(sunlit);
    const touchR = this.touchR;
    const touching = unevenCapsule(point, this.touch.xy, this.touch.zw, touchR.x, touchR.y);
    const contact = float(1).sub(smoothstep(float(0), touchR.z, max(touching, 0))).pow(1.6).mul(touchR.w);
    material.colorNode = mix(vec3(1, 1, 1), shadeTint, cast).mul(mix(float(1), float(0.55), contact));
    material.opacityNode = float(1);
    this.material = material;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = name;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 1;
  }

  /**
   * Lays the sheet on the floor at (x, floor, z), tilted with the floor round it, and draws on it the strokes given
   * (across and away from that point, m): what is cast, softened by `edge`, and the patch where the piece touches
   * the floor, `soft` wide at its edge and `dark` dark.
   */
  write(frame: SheetFrame, a: Stroke, b: Stroke, touch: Stroke, soft: number, dark: number, edge: number): void {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const take = (stroke: Stroke, spread: number) => {
      if (stroke.ra < 0) return;
      // The ends apart by more than the radii differ, or the stroke is a disc as wide as its wider end.
      const length = Math.hypot(stroke.bx - stroke.ax, stroke.by - stroke.ay);
      if (Math.abs(stroke.ra - stroke.rb) > 0.98 * length) stroke.ra = stroke.rb = Math.max(stroke.ra, stroke.rb);
      if (length < 1e-3) stroke.by = stroke.ay + 1e-3;
      const reach = Math.max(stroke.ra, stroke.rb) + spread;
      minX = Math.min(minX, stroke.ax - reach, stroke.bx - reach);
      maxX = Math.max(maxX, stroke.ax + reach, stroke.bx + reach);
      minY = Math.min(minY, stroke.ay - reach, stroke.by - reach);
      maxY = Math.max(maxY, stroke.ay + reach, stroke.by + reach);
    };
    take(a, edge + MARGIN);
    take(b, edge + MARGIN);
    take(touch, soft + 0.02);
    this.castA.value.set(a.ax, a.ay, a.bx, a.by);
    this.castB.value.set(b.ax, b.ay, b.bx, b.by);
    this.castR.value.set(a.ra, a.rb, b.ra, b.rb);
    this.touch.value.set(touch.ax, touch.ay, touch.bx, touch.by);
    this.touchR.value.set(touch.ra, touch.rb, soft, dark);
    this.edge.value = edge;
    this.box.value.set(minX, minY, maxX - minX, maxY - minY);
    const { across, away, normal, origin } = frame;
    const corner = frame.corner.copy(origin).addScaledVector(across, minX).addScaledVector(away, minY);
    this.mesh.matrix.makeBasis(frame.side.copy(across).multiplyScalar(maxX - minX), frame.length.copy(away).multiplyScalar(maxY - minY), normal);
    this.mesh.matrix.setPosition(corner);
    this.mesh.matrixWorldNeedsUpdate = true;
  }
}

/** Where a sheet lies: its origin on the floor (lifted a little), the ways across and away from the sun along the floor there, and the floor's up. */
interface SheetFrame {
  origin: THREE.Vector3;
  across: THREE.Vector3;
  away: THREE.Vector3;
  normal: THREE.Vector3;
  corner: THREE.Vector3;
  side: THREE.Vector3;
  length: THREE.Vector3;
}

/** The sheets under the head, the body and a hat. */
export class WreckShadows {
  readonly object = new THREE.Group();
  private readonly geometry = new THREE.PlaneGeometry(1, 1);
  private readonly head: Sheet;
  private readonly body: Sheet;
  private readonly hat: Sheet;
  private readonly frame: SheetFrame = {
    origin: new THREE.Vector3(),
    across: new THREE.Vector3(),
    away: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    corner: new THREE.Vector3(),
    side: new THREE.Vector3(),
    length: new THREE.Vector3(),
  };
  private readonly strokes = [none(), none(), none()];
  private readonly axis = { x: 0, y: 1, z: 0 };
  private readonly rim = { x: 0, y: 0, z: 1 };
  /** Toward the sun as the shadows take it: no lower in the sky than the walker's own shadow takes it. */
  private readonly sun = new THREE.Vector3();
  /** Where on the floor the sheet being written lies, before its lift. */
  private readonly floorPoint = new THREE.Vector3();
  private readonly p: Spot = { x: 0, y: 0, up: 0 };
  private readonly q: Spot = { x: 0, y: 0, up: 0 };

  /** `sunlit` is how much of the sun reaches the pieces (0 to 1), and `shadeTint` the colour of shade: the walker's own (walker.ts). */
  constructor(sunlit: FloatNode, shadeTint: ColourNode) {
    // From 0 to 1 across and away, so that a sheet's matrix places its corner and sizes it.
    this.geometry.translate(0.5, 0.5, 0);
    this.object.name = "walker pieces' shadows";
    this.head = new Sheet(this.geometry, "head's shadow", sunlit, shadeTint);
    this.body = new Sheet(this.geometry, "body's shadow", sunlit, shadeTint);
    this.hat = new Sheet(this.geometry, "hat's shadow", sunlit, shadeTint);
    this.object.add(this.head.mesh, this.body.mesh, this.hat.mesh);
    this.object.visible = false;
  }

  set visible(visible: boolean) {
    this.object.visible = visible;
  }

  /**
   * Lays the sheets under the pieces where `pose` has them, each on the floor it lies over (`floors`: under the head,
   * the body and the hat), with the sun toward `toSun` (a unit vector; `along` is 1 / tan of its height, no lower than
   * the walker's shadow takes it) and `hat` the shape the hat worn casts, or null. Each point of a piece is carried
   * along the sun's rays down to the floor's slope under the piece, so that on the gate's stairs the shapes fall as
   * they would on a ramp.
   */
  update(pose: Readonly<WreckPose>, floors: Readonly<{ head: number; body: number; hat: number }>, ground: Ground, toSun: Readonly<THREE.Vector3>, along: number, hat: HatShadow | null): void {
    const [a, b, touch] = this.strokes;
    const R = WRECK.head.radius;
    const level = Math.hypot(toSun.x, toSun.z);
    const sunUp = 1 / Math.hypot(1, along);
    const sunOut = along * sunUp;
    if (level > 1e-4) this.sun.set((toSun.x / level) * sunOut, sunUp, (toSun.z / level) * sunOut);
    else this.sun.set(0, sunUp, -sunOut);
    const p = this.p;
    const q = this.q;

    // The head: a ball's shadow, an ellipse stretched along the sun's way over the floor.
    this.lay(pose.head.x, floors.head, pose.head.z, ground);
    const centre = this.spot(pose.head.x, pose.head.y, pose.head.z, true, p);
    const stretch = Math.max(0, R / this.facing() - R);
    const [wayX, wayY] = this.sunWay();
    Object.assign(a, { ax: centre.x - wayX * stretch, ay: centre.y - wayY * stretch, bx: centre.x + wayX * stretch, by: centre.y + wayY * stretch, ra: R, rb: R });
    Object.assign(b, none());
    const foot = this.spot(pose.head.x, pose.head.y, pose.head.z, false, q);
    Object.assign(touch, { ax: foot.x, ay: foot.y, bx: foot.x, by: foot.y + 0.001, ra: 0.05, rb: 0.05 });
    const headUp = centre.up;
    this.head.write(this.frame, a, b, touch, 0.22, TOUCH * (1 - smoothstepJs(R + 0.02, R + 0.3, headUp)), 0.02 + 0.05 * Math.min(1, headUp / 0.6));

    // The body: the cone from the middle of its base to its tip, and the disc of its base, as they stand over the floor.
    const body = pose.body;
    const r = FIGURE.bodyRadius;
    const height = FIGURE.bodyHeight;
    const axis = turnVector(body.q, 0, 1, 0, this.axis);
    // Up the disc of the base: square to the cone's axis, the way it tips up as the body falls.
    const rim = turnVector(body.q, 0, 0, 1, this.rim);
    const tipX = body.x + axis.x * height;
    const tipY = body.y + axis.y * height;
    const tipZ = body.z + axis.z * height;
    const midX = (body.x + tipX) / 2;
    const midZ = (body.z + tipZ) / 2;
    this.lay(midX, floorNear(ground, midX, midZ, floors.body), midZ, ground);
    this.spot(body.x, body.y, body.z, true, p);
    const baseUp = p.up;
    this.spot(tipX, tipY, tipZ, true, q);
    Object.assign(a, { ax: p.x, ay: p.y, bx: q.x, by: q.y, ra: r, rb: TIP });
    this.spot(body.x + rim.x * r, body.y + rim.y * r, body.z + rim.z * r, true, p);
    this.spot(body.x - rim.x * r, body.y - rim.y * r, body.z - rim.z * r, true, q);
    Object.assign(b, { ax: q.x, ay: q.y, bx: p.x, by: p.y, ra: r * 0.72, rb: r * 0.72 });
    // Where it touches the floor: along the cone's lowest side, from the rim to the tip.
    this.spot(body.x - rim.x * r, body.y - rim.y * r, body.z - rim.z * r, false, p);
    this.spot(tipX, tipY, tipZ, false, q);
    Object.assign(touch, { ax: p.x, ay: p.y, bx: q.x, by: q.y, ra: 0.12, rb: 0.04 });
    const bodyUp = Math.max(0, Math.min(p.up, q.up));
    this.body.write(this.frame, a, b, touch, 0.16, TOUCH * (1 - smoothstepJs(0.02, 0.3, bodyUp)), 0.025 + 0.04 * Math.min(1, Math.max(0, baseUp + r) / 0.6));

    // A hat: the circle of its brim and its crown, along its own up, as it is turned.
    const worn = pose.hat;
    this.hat.mesh.visible = worn !== null && hat !== null;
    if (worn && hat) {
      this.lay(worn.x, floors.hat, worn.z, ground);
      const up = turnVector(worn.q, 0, 1, 0, this.axis);
      const onHat = (rise: number, cast: boolean, out: Spot) => this.spot(worn.x + up.x * rise, worn.y + up.y * rise, worn.z + up.z * rise, cast, out);
      const brim = hat.brim;
      const crown = hat.crown;
      if (brim) {
        onHat(brim[1], true, p);
        Object.assign(a, { ax: p.x, ay: p.y, bx: p.x, by: p.y + 0.001, ra: brim[0], rb: brim[0] });
      } else Object.assign(a, none());
      if (crown) {
        onHat(crown[1], true, p);
        onHat(crown[3], true, q);
        Object.assign(b, { ax: p.x, ay: p.y, bx: q.x, by: q.y, ra: crown[0], rb: Math.max(0.01, crown[2]) });
      } else Object.assign(b, none());
      const wide = brim ? brim[0] : (crown?.[0] ?? 0.15);
      const low = onHat(brim ? brim[1] : (crown?.[1] ?? 0), false, p);
      Object.assign(touch, { ax: p.x, ay: p.y, bx: p.x, by: p.y + 0.001, ra: wide * 0.55, rb: wide * 0.55 });
      this.hat.write(this.frame, a, b, touch, 0.1, 0.6 * TOUCH * (1 - smoothstepJs(0.02, 0.25, low.up)), 0.02);
    }
  }

  /**
   * Where the point (x, y, z) falls on the sheet being written, across and away (m), and how high it is over the
   * floor's slope there, square to it: carried along the sun's rays down to that slope (`cast`), or straight down to
   * it, square to it, for where it touches.
   */
  private spot(x: number, y: number, z: number, cast: boolean, out: Spot): Spot {
    const frame = this.frame;
    const normal = frame.normal;
    const dx = x - this.floorPoint.x;
    const dy = y - this.floorPoint.y;
    const dz = z - this.floorPoint.z;
    const up = dx * normal.x + dy * normal.y + dz * normal.z;
    const sun = this.sun;
    const t = cast ? Math.max(0, up) / this.facing() : 0;
    const sx = dx - sun.x * t;
    const sy = dy - sun.y * t;
    const sz = dz - sun.z * t;
    out.x = sx * frame.across.x + sy * frame.across.y + sz * frame.across.z;
    out.y = sx * frame.away.x + sy * frame.away.y + sz * frame.away.z;
    out.up = up;
    return out;
  }

  /** How square the sun shines onto the floor under the sheet being written: the sine of its height over that slope, no less than 0.2. */
  private facing(): number {
    return Math.max(0.2, this.sun.dot(this.frame.normal));
  }

  /** The way a shadow is carried along the floor under the sheet being written, across and away, as a unit step. */
  private sunWay(): [number, number] {
    const frame = this.frame;
    const sun = this.sun;
    const square = sun.dot(frame.normal);
    // Away from the sun, laid on the floor.
    const vx = -sun.x + frame.normal.x * square;
    const vy = -sun.y + frame.normal.y * square;
    const vz = -sun.z + frame.normal.z * square;
    const x = vx * frame.across.x + vy * frame.across.y + vz * frame.across.z;
    const y = vx * frame.away.x + vy * frame.away.y + vz * frame.away.z;
    const length = Math.hypot(x, y);
    return length > 1e-6 ? [x / length, y / length] : [0, 1];
  }

  /** Lays the frame on the floor at (x, height, z), tilted with the floor round it, the way away from the sun along it. */
  private lay(x: number, height: number, z: number, ground: Ground): void {
    const frame = this.frame;
    const probe = 0.3;
    const slopeX = (floorNear(ground, x + probe, z, height) - floorNear(ground, x - probe, z, height)) / (2 * probe);
    const slopeZ = (floorNear(ground, x, z + probe, height) - floorNear(ground, x, z - probe, height)) / (2 * probe);
    const normal = frame.normal.set(-slopeX, 1, -slopeZ).normalize();
    let awayX = -this.sun.x;
    let awayZ = -this.sun.z;
    const level = Math.hypot(awayX, awayZ);
    if (level < 1e-4) {
      awayX = 0;
      awayZ = 1;
    } else {
      awayX /= level;
      awayZ /= level;
    }
    frame.away.set(awayX, slopeX * awayX + slopeZ * awayZ, awayZ).normalize();
    frame.across.crossVectors(frame.away, normal).normalize();
    this.floorPoint.set(x, height, z);
    frame.origin.copy(this.floorPoint).addScaledVector(normal, LIFT);
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    for (const sheet of [this.head, this.body, this.hat]) sheet.material.dispose();
  }
}

function smoothstepJs(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

