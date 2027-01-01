import * as THREE from "three/webgpu";
import { Fn, cross, dFdx, dFdy, dot, normalView, normalize, positionView } from "three/tsl";

/**
 * Bends the shading normal by a height field given in metres (Mikkelsen's
 * surface-gradient bump mapping, from screen-space derivatives), so procedural
 * detail catches the light without any extra geometry.
 */
export const bumpNormal = Fn(([height]: [THREE.Node<"float">]) => bend(dFdx(height), dFdy(height)));

/** The same, but no slope of the height field counts as steeper than `steepest`: a crack a pixel wide would otherwise show as steps. */
export const bumpNormalUpTo = Fn(([height, steepest]: [THREE.Node<"float">, THREE.Node<"float">]) => {
  const limit = (change: THREE.Node<"float">, step: THREE.Node<"float">) => change.clamp(step.negate(), step);
  return bend(limit(dFdx(height), dFdx(positionView).length().mul(steepest)), limit(dFdy(height), dFdy(positionView).length().mul(steepest)));
});

/** The shading normal, bent by how much the height changes from one pixel to the next, across and down. */
function bend(across: THREE.Node<"float">, down: THREE.Node<"float">): THREE.Node<"vec3"> {
  const sigmaX = dFdx(positionView);
  const sigmaY = dFdy(positionView);
  const r1 = cross(sigmaY, normalView);
  const r2 = cross(normalView, sigmaX);
  const det = dot(sigmaX, r1);
  const gradient = det.sign().mul(across.mul(r1).add(down.mul(r2)));
  return normalize(det.abs().mul(normalView).sub(gradient));
}
