import type * as THREE from "three/webgpu";

/** The part of three.js's renderer (r187) that builds the nodes a material is drawn with in a shadow pass. */
interface ShadowNodeBuilder {
  _getShadowNodes?: (material: THREE.Material) => unknown;
}

/** Material properties that make three.js keep a material's alpha in its shadow pass. */
interface AlphaSources {
  colorNode?: THREE.Node | null;
  transparent: boolean;
  alphaTest: number;
  transmission?: number;
  transmissionNode?: THREE.Node | null;
  backdropNode?: THREE.Node | null;
}

/**
 * Keeps the colour of opaque materials out of every shadow pass.
 *
 * For each material that casts a shadow, three.js builds the shadow pass's shader with the
 * material's colour in it, so that a cut-out's alpha can shape its shadow. When the material is
 * neither transparent nor alpha-tested, that alpha is set back to 1 before anything uses it, so
 * the whole colour (on the rock, a few thousand noise operations a pixel) is worked out on every
 * texel of every shadow map for nothing, unless the graphics driver notices that the result is
 * unused. Hiding the colour while three.js builds a material's shadow nodes leaves the shadow
 * exactly as it was: the same depth, the same discards (a material's mask is kept), the same
 * moved vertices. The shaders are smaller too, so they compile sooner, and opaque materials that
 * differ only in colour share one shadow shader.
 *
 * Call it once, on a renderer that has been created. It does nothing on a three.js release
 * whose renderer no longer works this way.
 */
export function keepColourOutOfShadows(renderer: THREE.WebGPURenderer): void {
  const target = renderer as unknown as ShadowNodeBuilder;
  const build = target._getShadowNodes;
  if (typeof build !== "function") return;
  target._getShadowNodes = function (this: unknown, material: THREE.Material) {
    const m = material as unknown as AlphaSources;
    const alphaMatters =
      m.transparent ||
      m.alphaTest > 0 ||
      (m.transmission ?? 0) > 0 ||
      Boolean(m.transmissionNode) ||
      Boolean(m.backdropNode);
    if (alphaMatters || !m.colorNode) return build.call(this, material);
    const colorNode = m.colorNode;
    m.colorNode = null;
    try {
      return build.call(this, material);
    } finally {
      m.colorNode = colorNode;
    }
  };
}
