/**
 * What the vehicles look like. All three are built in code, so the site needs
 * no model files: a small high-wing plane (sim/flight/plane.ts), a
 * hand-knotted flying carpet that ripples as it goes (sim/flight/carpet.ts),
 * and a Chinese dragon (in sim/flight/dragon/).
 *
 * A vehicle's nose points toward -Z, +Y is up and +X is its right side.
 */
import * as THREE from "three/webgpu";
import { createCarpet } from "./carpet";
import { createDragon } from "./dragon";
import { createPlane } from "./plane";
import type { FlightPath } from "./path";
import type { TrailLook } from "./trails";

/** The streaks a vehicle leaves in the air: where they start, in the vehicle's own coordinates, and how they look. */
export interface Streaks {
  readonly points: readonly Point[];
  readonly tint: number;
  /** How far behind the vehicle the streak has faded out (m). Keep it shorter than the camera's distance. */
  readonly length: number;
  /** Width where the streak leaves the vehicle, and where it ends (m). */
  readonly widthNear: number;
  readonly widthFar: number;
  /** White vapour that frays into wisps (the default), or a magic trail of twinkling motes of light. */
  readonly look?: TrailLook;
}

/** How the vehicle is moving this frame, for the parts that move by themselves. */
export interface MeshMotion {
  /** Seconds since the last drawn frame. */
  dt: number;
  /** Seconds flown. */
  time: number;
  /** Speed as a share of cruise speed. */
  pace: number;
  /** m/s */
  speed: number;
  /** 0 at cruise speed, 1 at full boost, below 0 when slower than cruise. */
  boost: number;
  /** Where the vehicle has flown lately, newest first. */
  path: FlightPath;
}

export interface VehicleMesh {
  /** Placed and turned to the vehicle's pose every frame. */
  readonly object: THREE.Object3D;
  /**
   * Parts drawn where they are in the world instead of riding on `object`,
   * such as the dragon's body, which follows the flown path. Added to the
   * scene beside `object`.
   */
  readonly loose?: THREE.Object3D;
  readonly streaks: Streaks;
  /** Moves the parts that move by themselves. Called after `object` has been placed for the frame. */
  update(motion: Readonly<MeshMotion>): void;
  /** Writes a sphere in world space that holds the whole vehicle this frame (after `update`), for the vehicle's own shadow. */
  bounds(sphere: THREE.Sphere): void;
  /**
   * For a vehicle longer than the chase camera's distance (the dragon), which can swing through the view: moves a
   * world-space point up or down to `margin` metres clear of the vehicle's parts behind the head. Takes and returns
   * the side it keeps the point on, 1 above, -1 below or 0 when clear (see BodyLine.keepOut).
   */
  keepOut?(point: { x: number; y: number; z: number }, margin: number, side: number): number;
  /**
   * For the same vehicles: how far a camera at `from` must step aside, along `across` to `side` (or the nearer side
   * given 0), so their parts behind the head do not hide the head's top at `to` (see BodyLine.hides).
   */
  hides?(
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    margin: number,
    across: { x: number; y: number; z: number },
    side: number,
    aside: { step: number; side: number },
  ): void;
  dispose(): void;
}

export type Point = readonly [x: number, y: number, z: number];

export function createVehicleMesh(id: string): VehicleMesh {
  if (id === "carpet") return createCarpet();
  if (id === "dragon") return createDragon();
  return createPlane();
}
