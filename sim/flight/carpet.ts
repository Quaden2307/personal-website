/**
 * The magic carpet: a hand-knotted wool rug, 2.8 m by 4.2 m, that ripples as
 * it flies.
 *
 * - The pile is the design from carpet-pattern.ts, one texel per knot. Close
 *   up, each knot is shaded as a small tuft leaning toward the back of the
 *   rug, with a groove between knots; farther off, where a knot is smaller than
 *   a pixel, that fades out so it never shimmers. Wool has a soft sheen, and a
 *   rug looks darker seen against the lean of its pile than along it.
 * - The underside shows the design flatter and duller, with the rows of knots.
 * - The long sides are bound with a cord of overcast wool; the short ends have
 *   a few rows of flat weave and then a fringe of knotted tassels, which
 *   streams behind in flight and hangs down at a hover.
 * - The cloth is moved on the CPU every frame: a slow wave running back along
 *   it, a flutter at the trailing edge at speed, corners that sag at a hover,
 *   a leading edge lifted by the air, and a bend that follows the flown path
 *   when turning or pulling up, as a cloth trailing through the air would.
 *
 * The carpet's nose points toward -Z, +Y is up and +X is its right side.
 */
import * as THREE from "three/webgpu";
import {
  abs,
  bitangentView,
  dot,
  exp,
  faceDirection,
  float,
  floor,
  fract,
  fwidth,
  max,
  mix,
  mx_noise_float,
  normalMap,
  positionViewDirection,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { FLAT_ROWS, KNOTS_ACROSS, KNOTS_ALONG, paintCarpetPattern, paintFringe } from "./carpet-pattern";
import type { VehicleMesh } from "./vehicle-mesh";

export const CARPET_WIDTH = 2.8;
export const CARPET_LENGTH = 4.2;
/** Grid of the cloth: squares across and along. */
const ACROSS = 32;
const ALONG = 48;
const FRINGE_LENGTH = 0.12;
const FRINGE_ROWS = 5;
const BINDING_RADIUS = 0.012;
const BINDING_SIDES = 6;

type FloatNode = THREE.Node<"float">;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
function smooth(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ----- Materials ---------------------------------------------------------------------------

function createPileMaterial(pattern: THREE.Texture): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ side: THREE.DoubleSide, roughness: 0.94, metalness: 0, sheen: 1, sheenRoughness: 0.55 });
  const surface = uv();
  const base = texture(pattern, surface).rgb;
  const front = faceDirection.mul(0.5).add(0.5);

  // Where the knots are, in knots; and how many knots one pixel covers, so the detail fades before it shimmers.
  const knotCoord = surface.mul(vec2(KNOTS_ACROSS, KNOTS_ALONG));
  const perPixel = max(fwidth(knotCoord.x), fwidth(knotCoord.y));
  const near = smoothstep(0.35, 0.9, perPixel).oneMinus();
  // The flat weave at the ends has no pile.
  const flatShare = FLAT_ROWS / KNOTS_ALONG;
  const pile = smoothstep(flatShare - 0.0005, flatShare + 0.0005, surface.y).mul(smoothstep(1 - flatShare - 0.0005, 1 - flatShare + 0.0005, surface.y).oneMinus());

  // Each knot a tuft: highest a little toward the back of the rug (lower v), where the pile leans.
  const inKnot = fract(knotCoord).sub(0.5);
  const lean = inKnot.add(vec2(0, 0.12));
  const tuft = exp(lean.x.mul(lean.x).add(lean.y.mul(lean.y).mul(1.3)).mul(-9));
  // The tuft's slope, as a share of the knot's width: about 1.5 mm of relief on a 5.5 mm knot.
  const relief = near.mul(pile).mul(front).mul(0.27);
  const slopeU = tuft.mul(lean.x).mul(-18).mul(relief) as FloatNode;
  const slopeV = tuft.mul(lean.y).mul(-23.4).mul(relief) as FloatNode;
  material.normalNode = normalMap(vec3(slopeU.negate(), slopeV.negate(), 1).normalize().mul(0.5).add(0.5));

  // Grooves between knots read darker close up; the rug is a little lighter where it is worn.
  const groove = mix(float(1), tuft.mul(0.24).add(0.76), near.mul(pile));
  const wear = mx_noise_float(vec3(surface.mul(vec2(9, 13.5)), 0)).mul(0.05).add(1);
  // Seen against the lean of the pile (from behind, the pile leaning toward the eye) the wool looks deeper.
  const pileDirection = vec3(bitangentView as unknown as THREE.Node<"vec3">).mul(-1);
  const against = dot(positionViewDirection, pileDirection).mul(pile).mul(front);
  const nap = against.mul(-0.1).add(1);
  const top = base.mul(groove).mul(wear).mul(nap);

  // The back: the same design, flatter and duller, with a ridge for each row of knots.
  const row = abs(fract(knotCoord.y).sub(0.5)).mul(2);
  const ridges = mix(float(1), row.mul(0.25).add(0.75), near);
  const grey = dot(base, vec3(0.2126, 0.7152, 0.0722));
  const back = mix(vec3(grey, grey, grey), base, 0.75).mul(0.62).mul(ridges);

  material.colorNode = mix(back, top, front);
  material.roughnessNode = mix(float(0.98), float(0.92), front);
  // Wool's sheen takes the colour of the fibres; none on the back.
  material.sheenNode = top.mul(0.35).add(0.03).mul(front).mul(pile.mul(0.7).add(0.3));
  material.sheenRoughnessNode = float(0.5);
  return material;
}

function createBindingMaterial(): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.95, metalness: 0, sheen: 0.8, sheenRoughness: 0.6 });
  // Overcast wool: wraps running round the cord at a slant, a dark madder with lighter strands.
  const surface = uv();
  const wrap = fract(surface.y.add(surface.x));
  const strand = smoothstep(0.35, 0.5, wrap).mul(smoothstep(0.5, 0.65, wrap).oneMinus());
  const visible = smoothstep(0.2, 0.6, fwidth(surface.y)).oneMinus();
  const dark = vec3(0.17, 0.035, 0.03);
  const light = vec3(0.26, 0.06, 0.045);
  material.colorNode = mix(dark, light, strand.mul(visible).mul(0.8).add(0.1));
  material.sheenNode = vec3(0.3, 0.12, 0.1);
  return material;
}

// ----- The carpet ------------------------------------------------------------------------------

export function createCarpet(): VehicleMesh {
  const object = new THREE.Group();
  const columns = ACROSS + 1;
  const rows = ALONG + 1;

  // The cloth: a grid, front row first, laid flat with the top of the design toward the nose.
  const clothGeometry = new THREE.BufferGeometry();
  const rest = new Float32Array(columns * rows * 3);
  const clothUv = new Float32Array(columns * rows * 2);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const k = j * columns + i;
      rest[k * 3] = -CARPET_WIDTH / 2 + (CARPET_WIDTH * i) / ACROSS;
      rest[k * 3 + 1] = 0;
      rest[k * 3 + 2] = -CARPET_LENGTH / 2 + (CARPET_LENGTH * j) / ALONG;
      clothUv[k * 2] = i / ACROSS;
      clothUv[k * 2 + 1] = 1 - j / ALONG;
    }
  }
  const clothIndex: number[] = [];
  for (let j = 0; j < ALONG; j++) {
    for (let i = 0; i < ACROSS; i++) {
      const a = j * columns + i;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      // Wound so the top faces up.
      clothIndex.push(a, c, b, b, c, d);
    }
  }
  const clothPosition = new THREE.BufferAttribute(Float32Array.from(rest), 3);
  clothPosition.setUsage(THREE.DynamicDrawUsage);
  clothGeometry.setAttribute("position", clothPosition);
  clothGeometry.setAttribute("uv", new THREE.BufferAttribute(clothUv, 2));
  clothGeometry.setIndex(clothIndex);
  clothGeometry.computeVertexNormals();
  (clothGeometry.getAttribute("normal") as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
  clothGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);

  const pattern = new THREE.CanvasTexture(paintCarpetPattern());
  pattern.colorSpace = THREE.SRGBColorSpace;
  // One texel per knot: crisp knots close up, smoothly blended far off.
  pattern.magFilter = THREE.NearestFilter;
  pattern.minFilter = THREE.LinearMipmapLinearFilter;
  pattern.anisotropy = 8;
  const pileMaterial = createPileMaterial(pattern);
  const cloth = new THREE.Mesh(clothGeometry, pileMaterial);
  object.add(cloth);

  // The binding along each long side: a cord following the cloth's edge.
  const bindingGeometry = new THREE.BufferGeometry();
  const ringSize = BINDING_SIDES + 1;
  const bindingVertices = 2 * rows * ringSize;
  const bindingPosition = new THREE.BufferAttribute(new Float32Array(bindingVertices * 3), 3);
  const bindingNormal = new THREE.BufferAttribute(new Float32Array(bindingVertices * 3), 3);
  bindingPosition.setUsage(THREE.DynamicDrawUsage);
  bindingNormal.setUsage(THREE.DynamicDrawUsage);
  const bindingUv = new Float32Array(bindingVertices * 2);
  const bindingIndex: number[] = [];
  for (let s = 0; s < 2; s++) {
    for (let j = 0; j < rows; j++) {
      for (let k = 0; k < ringSize; k++) {
        const v = (s * rows + j) * ringSize + k;
        bindingUv[v * 2] = k / BINDING_SIDES;
        // About forty wraps to the metre.
        bindingUv[v * 2 + 1] = (j / ALONG) * CARPET_LENGTH * 40;
      }
    }
    for (let j = 0; j < ALONG; j++) {
      for (let k = 0; k < BINDING_SIDES; k++) {
        const a = (s * rows + j) * ringSize + k;
        const b = a + 1;
        const c = a + ringSize;
        const d = c + 1;
        if (s === 0) bindingIndex.push(a, b, c, b, d, c);
        else bindingIndex.push(a, c, b, b, c, d);
      }
    }
  }
  bindingGeometry.setAttribute("position", bindingPosition);
  bindingGeometry.setAttribute("normal", bindingNormal);
  bindingGeometry.setAttribute("uv", new THREE.BufferAttribute(bindingUv, 2));
  bindingGeometry.setIndex(bindingIndex);
  bindingGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
  const bindingMaterial = createBindingMaterial();
  object.add(new THREE.Mesh(bindingGeometry, bindingMaterial));

  // The fringes, one at each end: a strip of tassels drawn on a see-through texture.
  const fringeTexture = new THREE.CanvasTexture(paintFringe());
  fringeTexture.colorSpace = THREE.SRGBColorSpace;
  fringeTexture.flipY = false;
  fringeTexture.anisotropy = 4;
  const fringeMaterial = new THREE.MeshStandardNodeMaterial({
    map: fringeTexture,
    color: 0xe6dcc4,
    roughness: 0.9,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fringeGeometry = new THREE.BufferGeometry();
  const fringeColumns = columns;
  const fringeRing = FRINGE_ROWS + 1;
  const fringeVertices = 2 * fringeColumns * fringeRing;
  const fringePosition = new THREE.BufferAttribute(new Float32Array(fringeVertices * 3), 3);
  fringePosition.setUsage(THREE.DynamicDrawUsage);
  const fringeNormal = new Float32Array(fringeVertices * 3);
  const fringeUv = new Float32Array(fringeVertices * 2);
  const fringeIndex: number[] = [];
  for (let e = 0; e < 2; e++) {
    for (let i = 0; i < fringeColumns; i++) {
      for (let r = 0; r < fringeRing; r++) {
        const v = (e * fringeColumns + i) * fringeRing + r;
        fringeUv[v * 2] = i / ACROSS;
        fringeUv[v * 2 + 1] = r / FRINGE_ROWS;
        fringeNormal[v * 3 + 1] = 1;
      }
    }
    for (let i = 0; i < ACROSS; i++) {
      for (let r = 0; r < FRINGE_ROWS; r++) {
        const a = (e * fringeColumns + i) * fringeRing + r;
        const b = a + 1;
        const c = a + fringeRing;
        const d = c + 1;
        fringeIndex.push(a, b, c, b, d, c);
      }
    }
  }
  fringeGeometry.setAttribute("position", fringePosition);
  fringeGeometry.setAttribute("normal", new THREE.BufferAttribute(fringeNormal, 3));
  fringeGeometry.setAttribute("uv", new THREE.BufferAttribute(fringeUv, 2));
  fringeGeometry.setIndex(fringeIndex);
  fringeGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3.2);
  const fringe = new THREE.Mesh(fringeGeometry, fringeMaterial);
  fringe.renderOrder = 1;
  object.add(fringe);

  // ----- Motion ---------------------------------------------------------------------------------
  let phase = 0;
  // How fast the carpet is turning, in its own frame (rad/s), smoothed: x pitches the nose up, y turns it left.
  const turning = new THREE.Vector3();
  const sample = new THREE.Vector3();
  const lastTurn = new THREE.Quaternion();
  const change = new THREE.Quaternion();
  let haveLast = false;
  const position = clothPosition.array as Float32Array;
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const outward = new THREE.Vector3();

  const shapeCloth = (pace: number) => {
    // 1 at a hover, 0 from a little below cruise speed; and the other way round.
    const calm = 1 - smooth(0.1, 0.8, pace);
    const brisk = smooth(0.3, 1.2, pace);
    const bendSide = clamp(-turning.y * 0.18, -0.15, 0.15);
    const liftOutside = clamp(turning.y * 0.05, -0.05, 0.05);
    const bendUp = clamp(turning.x * 0.2, -0.18, 0.18);
    const waveHeight = 0.045 + 0.06 * calm;
    const sag = 0.04 + 0.12 * calm;
    for (let k = 0; k < columns * rows; k++) {
      const x = rest[k * 3];
      const z = rest[k * 3 + 2];
      // 0 at the leading edge, 1 at the trailing edge.
      const along = (z + CARPET_LENGTH / 2) / CARPET_LENGTH;
      const side = x / (CARPET_WIDTH / 2);
      const wave = Math.sin(z * 2.2 - phase) * waveHeight * (0.25 + 0.75 * along);
      const flutter =
        (Math.sin(z * 5.3 - phase * 1.9 + x * 2.1) * 0.028 * along * along + Math.sin(x * 3.7 + phase * 2.3) * 0.012 * along * along * along) * brisk;
      const corner = side * side * 0.55 + (2 * along - 1) * (2 * along - 1) * 0.45;
      const droop = -sag * corner ** 1.3;
      const ram = 0.05 * brisk * Math.max(0, 1 - along / 0.1) ** 2;
      const curl = side ** 4 * 0.03 * (1 + 0.5 * Math.sin(phase * 0.6 + z * 1.4 + Math.sign(x)));
      const bend = along * along;
      position[k * 3] = x + bendSide * bend;
      position[k * 3 + 1] = wave + flutter + droop + ram + curl + liftOutside * side + bendUp * bend;
      position[k * 3 + 2] = z;
    }
    clothPosition.needsUpdate = true;
    clothGeometry.computeVertexNormals();
  };

  const clothNormal = () => clothGeometry.getAttribute("normal").array as Float32Array;
  const vertex = (i: number, j: number, out: THREE.Vector3) => {
    const k = (j * columns + i) * 3;
    return out.set(position[k], position[k + 1], position[k + 2]);
  };
  const centre = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const behind = new THREE.Vector3();

  const shapeBinding = () => {
    const normals = clothNormal();
    const out = bindingPosition.array as Float32Array;
    const outNormal = bindingNormal.array as Float32Array;
    for (let s = 0; s < 2; s++) {
      const i = s === 0 ? 0 : ACROSS;
      const sign = s === 0 ? -1 : 1;
      for (let j = 0; j < rows; j++) {
        vertex(i, j, centre);
        vertex(i, Math.min(ALONG, j + 1), behind);
        vertex(i, Math.max(0, j - 1), ahead);
        tangent.copy(behind).sub(ahead).normalize();
        const n = (j * columns + i) * 3;
        normal.set(normals[n], normals[n + 1], normals[n + 2]).normalize();
        outward.crossVectors(tangent, normal).normalize();
        if (outward.x * sign < 0) outward.negate();
        // The cord sits on the very edge, half outside it.
        centre.addScaledVector(outward, BINDING_RADIUS * 0.4);
        for (let k = 0; k < ringSize; k++) {
          const angle = (k / BINDING_SIDES) * Math.PI * 2;
          const c = Math.cos(angle);
          const sn = Math.sin(angle);
          const v = ((s * rows + j) * ringSize + k) * 3;
          const nx = normal.x * c + outward.x * sn;
          const ny = normal.y * c + outward.y * sn;
          const nz = normal.z * c + outward.z * sn;
          out[v] = centre.x + nx * BINDING_RADIUS;
          out[v + 1] = centre.y + ny * BINDING_RADIUS;
          out[v + 2] = centre.z + nz * BINDING_RADIUS;
          outNormal[v] = nx;
          outNormal[v + 1] = ny;
          outNormal[v + 2] = nz;
        }
      }
    }
    bindingPosition.needsUpdate = true;
    bindingNormal.needsUpdate = true;
  };

  const shapeFringe = (time: number, pace: number) => {
    const out = fringePosition.array as Float32Array;
    // Streaming behind in flight, hanging down at a hover.
    const flying = smooth(0.15, 0.6, pace);
    for (let e = 0; e < 2; e++) {
      const j = e === 0 ? 0 : ALONG;
      // In flight the front fringe is blown back over the rug and the back one streams out behind; at a hover both hang.
      const flowY = e === 0 ? 0.12 : -0.1;
      const hangZ = e === 0 ? -0.15 : 0.15;
      let dy = -1 + (flowY + 1) * flying;
      let dz = hangZ + (1 - hangZ) * flying;
      const length = Math.hypot(dy, dz);
      dy /= length;
      dz /= length;
      const flutter = (e === 0 ? 0.004 : 0.01) * flying;
      for (let i = 0; i < fringeColumns; i++) {
        vertex(i, j, centre);
        for (let r = 0; r < fringeRing; r++) {
          const share = r / FRINGE_ROWS;
          const reach = FRINGE_LENGTH * share;
          const v = ((e * fringeColumns + i) * fringeRing + r) * 3;
          const wave = Math.sin(time * 16 + i * 0.7 + r * 0.9 + e * 2) * flutter * share ** 1.5;
          const sway = Math.sin(time * 1.3 + i * 0.3 + e) * 0.012 * share * (1 - flying);
          out[v] = centre.x + sway;
          out[v + 1] = centre.y + dy * reach + wave + (e === 0 ? 0.004 * flying * share : 0);
          out[v + 2] = centre.z + dz * reach;
        }
      }
    }
    fringePosition.needsUpdate = true;
  };

  const shapeAll = (time: number, pace: number) => {
    shapeCloth(pace);
    shapeBinding();
    shapeFringe(time, pace);
  };
  shapeAll(0, 0);

  return {
    object,
    // From the two trailing corners.
    streaks: {
      points: [
        [-CARPET_WIDTH / 2, 0, CARPET_LENGTH / 2],
        [CARPET_WIDTH / 2, 0, CARPET_LENGTH / 2],
      ],
      tint: 0xffdf9a,
      length: 5,
      widthNear: 0.05,
      widthFar: 0.14,
    },
    update({ dt, time, pace }) {
      // How fast the carpet is turning, from the change in its attitude since the last frame.
      if (haveLast && dt > 0) {
        change.copy(lastTurn).invert().multiply(object.quaternion);
        const scale = (change.w < 0 ? -2 : 2) / dt;
        sample.set(clamp(change.x * scale, -1.5, 1.5), clamp(change.y * scale, -1.5, 1.5), clamp(change.z * scale, -1.5, 1.5));
        turning.lerp(sample, 1 - Math.exp(-dt / 0.25));
      }
      lastTurn.copy(object.quaternion);
      haveLast = true;
      phase += dt * (2.6 + 4.2 * Math.min(pace, 2));
      shapeAll(time, pace);
    },
    bounds(sphere) {
      sphere.center.copy(object.position);
      sphere.radius = 3.2;
    },
    dispose() {
      object.removeFromParent();
      clothGeometry.dispose();
      bindingGeometry.dispose();
      fringeGeometry.dispose();
      pileMaterial.dispose();
      bindingMaterial.dispose();
      fringeMaterial.dispose();
      pattern.dispose();
      fringeTexture.dispose();
    },
  };
}
