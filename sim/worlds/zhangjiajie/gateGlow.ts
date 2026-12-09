import * as THREE from "three/webgpu";
import { Fn, If, dot, exp, float, max, min, uniform, vec3 } from "three/tsl";
import type { ViewRay } from "../../atmosphere/fog";
import type { StudyVariants } from "../../core/types";
import { CENTRE, FLOOR, HEADING, PASSAGE, ROCK_UNDER, toLocal } from "./gate";

type Vec3Node = THREE.Node<"vec3">;

/**
 * The evening light in the arch. The sun stands low behind the mountain and shines down the passage, and
 * the air in there lights up in its beam: from the plaza the opening glows gold, brightest low down toward
 * the sun, with the passage's walls and whoever stands in it showing through the glow, as in the photo of
 * Tianmen's gate. Looking across the beam or back along it there is far less of it, as with any lit haze.
 *
 * It is worked out for every pixel after the scene is drawn (see `glow` in sim/atmosphere/fog.ts): the
 * length of the view ray that lies inside the passage, a box in the gate's own frame (see gate.ts) that
 * the mountain hides on every side but its two mouths, short of whatever the ray meets, and how nearly
 * the ray looks toward the sun.
 */

/** The glow at its strongest: looking straight toward the sun through air much deeper than DEPTH. Linear RGB. */
const COLOUR = [2.1, 1.12, 0.39] as const;
/** The air glows by this much of its most over a stretch of the view this long, metres: 1 - exp(-length / DEPTH). */
const DEPTH = 95;
/** How strongly the air scatters forward (Henyey-Greenstein's g), and the share of the glow that shows from every side. */
const FORWARD = 0.6;
const EVERY_WAY = 0.1;
/** Farther from the gate than this the passage is too small on the screen to matter and the sum is skipped, metres. */
const SEEN_WITHIN = 1500;

/** The box of lit air, in the gate's frame: just inside the two mouths, wider than the passage (its rock walls end the view first), from under the paving to above the crown. */
const LOW = [-(PASSAGE.halfWidth + 8), FLOOR.y - ROCK_UNDER - 1, PASSAGE.north + 2] as const;
const HIGH = [PASSAGE.halfWidth + 8, FLOOR.y + PASSAGE.wall + PASSAGE.top + 5, PASSAGE.south - 2] as const;

/**
 * The shafts of the sun through the arch (see sim/atmosphere/shafts.ts) show fully while the line from the camera
 * to the sun passes through the opening, and fade out as it passes up to this far outside it, metres: beyond, the
 * sun is behind the rock, or in the open sky above or beside the mountain, where it sends none.
 */
const SHAFTS_MARGIN = 24;
/** And they fade out over this many metres before the far mouth, so that a camera leaving the passage (behind the plane, say) does not see them go out at once. */
const SHAFTS_LEAVING = 15;
/** The shafts' beams fade out from this far outside the near mouth to as far inside it, metres. */
const SHAFTS_BEAMS_IN = 10;

/** The light of the shafts at their brightest, linear RGB: the glow's gold, a little paler, as sunlight through thin haze is. */
export const SHAFT_COLOUR = [1.5, 0.95, 0.42] as const;

/**
 * How far outside the arch's opening a point of one of its mouths lies, metres, 0 inside: (x, y) across the
 * mouth in the gate's frame and the world's height. The walls rise straight for PASSAGE.wall metres and the arch
 * over them is taken as half an ellipse PASSAGE.top tall, which is near enough for a fade over SHAFTS_MARGIN.
 */
function outsideOpening(x: number, y: number): number {
  const up = y - FLOOR.y;
  const across = Math.max(0, Math.abs(x) - PASSAGE.halfWidth);
  if (up < 0) return Math.hypot(across, up);
  if (up <= PASSAGE.wall) return across;
  const u = x / PASSAGE.halfWidth;
  const v = (up - PASSAGE.wall) / PASSAGE.top;
  const r = Math.hypot(u, v);
  return r <= 1 ? 0 : (r - 1) * Math.hypot(u * PASSAGE.halfWidth, v * PASSAGE.top) / r;
}

/** The glow, as createGateGlow gives it: the light for the fog, and a switch for the frame study. */
export interface GateGlow {
  /** What to hand the fog as its `glow`. */
  light(ray: ViewRay): Vec3Node;
  /**
   * How strongly the shafts of the sun through the arch show from where the camera is, 0 to 1 (see
   * SunShaftOptions.strength in sim/atmosphere/shafts.ts): 1 while the sun is seen through the opening, as
   * from the plaza, the stairs and the floor, 0 where it is not, as everywhere the flight goes once out of the
   * passage.
   */
  shafts(camera: THREE.Camera): number;
  /**
   * How far the shafts are broken into beams (SunShaftOptions.beams): fully out on the floor, the stairs and the
   * plaza, where the opening is a gap in the rock, and not at all deep in the passage, where it fills the view.
   */
  beams(camera: THREE.Camera): number;
  /**
   * A mesh that draws nothing, to put in the scene, through which the frame study (`?perf=study`) can time
   * the glow. The glow is worked out in the fog's pass, not by a material on any mesh, and the study only
   * knows how to give meshes another material (StudyVariants in sim/core/types.ts). So this mesh's material
   * offers the study the way "off", and for as long as the mesh is drawn that way the sum is skipped for
   * every pixel, as it is far from the gate: the time that saves is what the glow costs. The shafts go with
   * it: both are the evening light in the arch.
   */
  readonly study: THREE.Mesh;
  dispose(): void;
}

/**
 * @param sunDirection Toward the sun, in the world: a unit vector, as the sky has it.
 * @param camera       The camera the frame is drawn from.
 */
export function createGateGlow(sunDirection: THREE.UniformNode<"vec3", THREE.Vector3>, camera: THREE.Camera): GateGlow {
  const cosH = Math.cos(HEADING);
  const sinH = Math.sin(HEADING);

  const on = new THREE.MeshBasicNodeMaterial();
  on.name = "gate glow";
  const off = new THREE.MeshBasicNodeMaterial();
  off.name = "gate glow (off)";
  const offer: StudyVariants = { part: "gate glow", ways: [{ name: "off", label: "left out" }], get: (name) => (name === "off" ? off : undefined) };
  on.userData.studyVariants = offer;
  // One triangle with no area: a mesh needs corners to be drawn at all, should anything ever show this one.
  const nothing = new THREE.BufferGeometry();
  nothing.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(9), 3));
  const study = new THREE.Mesh(nothing, on);
  study.name = "gate-glow";
  study.visible = false;

  const near = uniform(0).onRenderUpdate(() => (study.material !== off && Math.hypot(camera.position.x - CENTRE[0], camera.position.z - CENTRE[1]) < SEEN_WITHIN ? 1 : 0));
  // Into the gate's frame: x across the arch, z along it, heights as in the world.
  const turned = (v: Vec3Node): Vec3Node => vec3(v.x.mul(cosH).sub(v.z.mul(sinH)), v.y, v.x.mul(sinH).add(v.z.mul(cosH)));
  const light = (ray: ViewRay): Vec3Node =>
    Fn(() => {
      const glow = vec3(0).toVar();
      If(near.greaterThan(0.5), () => {
        const from = turned(ray.origin.sub(vec3(CENTRE[0], 0, CENTRE[1])));
        const along = turned(ray.direction);
        // Where the ray enters and leaves the box: the latest entry and the earliest exit over its three pairs of sides.
        const safe = vec3(
          along.x.abs().lessThan(1e-5).select(float(1e-5), along.x),
          along.y.abs().lessThan(1e-5).select(float(1e-5), along.y),
          along.z.abs().lessThan(1e-5).select(float(1e-5), along.z),
        );
        const a = vec3(...LOW).sub(from).div(safe);
        const b = vec3(...HIGH).sub(from).div(safe);
        const first = min(a, b);
        const last = max(a, b);
        const enter = max(max(first.x, first.y), max(first.z, 0));
        const leave = min(min(last.x, last.y), min(last.z, ray.length));
        const inside = max(leave.sub(enter), 0);
        const amount = float(1).sub(exp(inside.div(-DEPTH)));
        // Henyey-Greenstein, scaled to 1 looking straight at the sun.
        const toSun = dot(ray.direction, sunDirection);
        const forward = float((1 - FORWARD) ** 2)
          .div(float(1 + FORWARD * FORWARD).sub(toSun.mul(2 * FORWARD)))
          .pow(1.5);
        glow.assign(vec3(...COLOUR).mul(amount).mul(forward.mul(1 - EVERY_WAY).add(EVERY_WAY)));
      });
      return glow;
    })();

  // Toward the sun in the gate's frame, worked out again should the sun move.
  const sunSeen = new THREE.Vector3();
  const sunHere = new THREE.Vector3();
  const shafts = (eye: THREE.Camera): number => {
    if (study.material === off) return 0;
    const sun = sunDirection.value;
    if (!sunSeen.equals(sun)) {
      sunSeen.copy(sun);
      sunHere.set(sun.x * cosH - sun.z * sinH, sun.y, sun.x * sinH + sun.z * cosH);
    }
    // The sun must stand out past the far mouth, and the camera on this side of it.
    if (sunHere.z > -0.05) return 0;
    const [x, z] = toLocal(eye.position.x, eye.position.z);
    if (z <= PASSAGE.north) return 0;
    let outside = 0;
    for (const mouth of [PASSAGE.south, PASSAGE.north]) {
      if (z <= mouth) continue;
      const t = (mouth - z) / sunHere.z;
      outside = Math.max(outside, outsideOpening(x + sunHere.x * t, eye.position.y + sunHere.y * t));
    }
    const fade = Math.min(1, outside / SHAFTS_MARGIN);
    // Out of the far mouth the sun is in the open sky, where it sends none: they go as the camera nears it.
    const leaving = Math.min(1, Math.max(0, (z - PASSAGE.north) / SHAFTS_LEAVING));
    return (1 - fade * fade * (3 - 2 * fade)) * leaving * leaving * (3 - 2 * leaving);
  };

  const beams = (eye: THREE.Camera): number => {
    const z = toLocal(eye.position.x, eye.position.z)[1];
    const out = Math.min(1, Math.max(0, (z - (PASSAGE.south - SHAFTS_BEAMS_IN)) / (2 * SHAFTS_BEAMS_IN)));
    return out * out * (3 - 2 * out);
  };

  return {
    light,
    shafts,
    beams,
    study,
    dispose() {
      study.removeFromParent();
      nothing.dispose();
      on.dispose();
      off.dispose();
    },
  };
}
