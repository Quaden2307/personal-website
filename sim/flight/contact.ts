/**
 * The dark patch under the plane as it stands on the ground. Where its wheels
 * touch, and under its body and its wing, little of the sky's light gets in,
 * in sun and in shade alike. The shadow the plane casts
 * (VehicleLighting.groundShadow) is a different thing: it needs the sun, and
 * under the gate's arch there is none, so this patch is what makes the plane
 * look stood on the floor there.
 *
 * It is drawn on a sheet laid on the ground under the plane and turned with
 * it, which darkens the ground by multiplying it, as the walker's own shadow
 * does (sim/walk/walker.ts).
 */
import * as THREE from "three/webgpu";
import { abs, float, length, max, mix, positionLocal, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import type { GroundShadow } from "./lighting";

/** What of a vehicle is near the ground as it stands on it, in its own frame (m: +X to its right, -Z the way it faces). */
export interface Footprint {
  /** Where each wheel touches the ground, and the wheel's radius. */
  wheels: readonly { x: number; z: number; radius: number }[];
  /** The body along the middle: from `front` to `back`, half this wide, its underside this far above the ground. */
  body: { front: number; back: number; halfWidth: number; clearance: number };
  /** The wing: this far out to either side, from `front` to `back`, its underside this far above the ground. */
  wing: { halfSpan: number; front: number; back: number; clearance: number };
}

/** The share of the ground's light taken away right at a wheel, under the middle of the body, and under the wing. */
const WHEEL_DARK = 0.5;
const BODY_DARK = 0.3;
const WING_DARK = 0.08;
/** The sheet reaches this far (m) beyond the footprint all round, for the patch's soft edge. */
const MARGIN = 3.5;

/** The patch for a vehicle with this footprint: lay `sheet` on the ground under the vehicle's origin, turned to its heading. */
export function createContactShadow(footprint: Footprint): GroundShadow {
  const { wheels, body, wing } = footprint;
  const halfWidth = wing.halfSpan + MARGIN;
  const front = Math.min(body.front, wing.front) - MARGIN;
  const back = Math.max(body.back, wing.back) + MARGIN;
  const geometry = new THREE.PlaneGeometry(2 * halfWidth, back - front);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, (front + back) / 2);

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

  // Metres on the ground in the vehicle's frame.
  const at = vec2(positionLocal.x, positionLocal.z);
  /** The share of light a dark place leaves `far` metres from it: `dark` taken away up to `near`, none of it beyond `gone`. */
  const left = (dark: number, near: number, gone: number, far: ReturnType<typeof length>) =>
    float(1).sub(float(dark).mul(float(1).sub(smoothstep(near, gone, far))));
  // Tight and dark where each wheel stands.
  const shares = wheels.map((wheel) => left(WHEEL_DARK, wheel.radius * 0.5, wheel.radius * 3.2, length(at.sub(vec2(wheel.x, wheel.z)))));
  // Softer under the body, the higher it stands the wider and fainter: measured from the nearest place on its middle line.
  const fromBody = length(at.sub(vec2(0, positionLocal.z.clamp(body.front, body.back))));
  shares.push(left(BODY_DARK, body.halfWidth * 0.4, body.halfWidth + body.clearance * 1.7, fromBody));
  // Faint and wide under the wing: measured from the wing's outline.
  const middle = (wing.front + wing.back) / 2;
  const halfChord = (wing.back - wing.front) / 2;
  const fromWing = length(vec2(max(abs(positionLocal.x).sub(wing.halfSpan), 0), max(abs(positionLocal.z.sub(middle)).sub(halfChord), 0)));
  shares.push(left(WING_DARK, 0, wing.clearance, fromWing));
  // What each leaves of the light, one after the other.
  const light = shares.reduce((all, share) => all.mul(share));

  const shown = uniform(1);
  material.colorNode = vec3(mix(float(1), light, shown));
  material.opacityNode = float(1);

  const sheet = new THREE.Mesh(geometry, material);
  sheet.name = "vehicle ground contact";
  sheet.castShadow = false;
  sheet.receiveShadow = false;
  sheet.renderOrder = 1;
  return {
    sheet,
    show(share) {
      shown.value = Math.min(1, Math.max(0, share));
    },
  };
}
