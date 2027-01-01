import * as THREE from "three/webgpu";
import { Fn, cos, interleavedGradientNoise, reference, renderGroup, screenCoordinate, sin, texture, vec2 } from "three/tsl";

/**
 * The sun's shadow filter: three's own PCF filter (five hardware-filtered looks into the shadow
 * map on a Vogel disk, the disk turned by a different angle at every pixel so that the steps
 * along a shadow's edge do not band), with the five points of the disk worked out once, here.
 * three works out a sine and a cosine for each point at every pixel; turning the five fixed
 * points takes one of each and gives the same points, to the last bits of a float. So the
 * shadows come out the same, for less work at every pixel of everything that takes them.
 */
const VOGEL_DISK = [0, 1, 2, 3, 4].map((i) => {
  const radius = Math.sqrt((i + 0.5) / 5);
  const angle = i * 2.399963229728653;
  return [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
});
export const sunShadowFilter = Fn(({ depthTexture, shadowCoord, shadow }: { depthTexture: THREE.DepthTexture; shadowCoord: THREE.Node<"vec3">; shadow: THREE.LightShadow }) => {
  const mapSize = reference("mapSize", "vec2", shadow).setGroup(renderGroup);
  const radius = reference("radius", "float", shadow).setGroup(renderGroup);
  const spread = vec2(1).div(mapSize).mul(radius);
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.28318530718);
  const c = cos(turn).toVar();
  const s = sin(turn).toVar();
  const looks = VOGEL_DISK.map(([x, y]) => {
    const offset = vec2(c.mul(x).sub(s.mul(y)), s.mul(x).add(c.mul(y))).mul(spread);
    // A look into a depth texture gives one number, how lit; three's typings call it a vec4.
    return texture(depthTexture, shadowCoord.xy.add(offset)).compare(shadowCoord.z) as unknown as THREE.Node<"float">;
  });
  return looks.slice(1).reduce((sum, look) => sum.add(look), looks[0]).mul(1 / 5);
});
