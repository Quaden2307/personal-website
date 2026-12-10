/**
 * The little people at the gate, drawn very simply: a cone for a body, a ball
 * for a head, and two black dots for eyes. The walker is one of them
 * (sim/walk/walker.ts); the people on the plaza can be built from the same
 * function, so that everyone matches.
 *
 * A figure stands with its feet at its origin and faces -Z, as the vehicles
 * do, so `rotation.y = heading` turns it to a SpawnPoint-style heading. The
 * body and the head take the world's own lights, like the scenery around
 * them; the eyes are flat black, so they read as dots from any side.
 */
import * as THREE from "three/webgpu";

export interface FigureColours {
  /** The cone. */
  body: THREE.ColorRepresentation;
  /** The ball. */
  head: THREE.ColorRepresentation;
}

/** The figure's proportions, in metres: a short, round-headed person, a little over a metre tall. */
export const FIGURE = {
  /** Radius of the cone at the ground. */
  bodyRadius: 0.3,
  /** Height of the cone's tip, which is hidden inside the head. */
  bodyHeight: 0.86,
  headRadius: 0.25,
  /** Height of the head's centre above the feet. */
  headHeight: 1.0,
  /** The eyes: radius, how far apart (centre to centre), and how far above the middle of the face. */
  eyeRadius: 0.028,
  eyeSpacing: 0.17,
  eyeRaise: 0.03,
} as const;

export interface Figure {
  /** Feet at the origin, facing -Z. */
  readonly object: THREE.Group;
  /** The head with its eyes, to nod or tilt on its own. Its origin is the head's centre. */
  readonly head: THREE.Group;
  /** The cone's material and the head's, to colour them anew (the walker's avatar, sim/walk/avatar.ts). */
  readonly body: THREE.MeshStandardNodeMaterial;
  readonly skin: THREE.MeshStandardNodeMaterial;
  /** The two dots for eyes, hidden while another face is painted on the head instead (sim/walk/faces.ts). */
  readonly eyes: readonly THREE.Mesh[];
  dispose(): void;
}

export function createFigure(colours: FigureColours): Figure {
  const owned: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };

  const object = new THREE.Group();
  object.name = "figure";

  const bodyGeometry = keep(new THREE.ConeGeometry(FIGURE.bodyRadius, FIGURE.bodyHeight, 40, 1));
  // Three's cone stands on its middle; lift it so its base is on the ground.
  bodyGeometry.translate(0, FIGURE.bodyHeight / 2, 0);
  const bodyMaterial = keep(new THREE.MeshStandardNodeMaterial({ color: colours.body, roughness: 0.72, metalness: 0 }));
  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
  body.name = "figure body";
  object.add(body);

  const head = new THREE.Group();
  head.name = "figure head";
  head.position.y = FIGURE.headHeight;
  const headMaterial = keep(new THREE.MeshStandardNodeMaterial({ color: colours.head, roughness: 0.6, metalness: 0 }));
  head.add(new THREE.Mesh(keep(new THREE.SphereGeometry(FIGURE.headRadius, 40, 28)), headMaterial));

  // Two black dots on the front of the head, pressed flat against it so they read as painted on.
  const eyeGeometry = keep(new THREE.SphereGeometry(FIGURE.eyeRadius, 16, 12));
  const eyeMaterial = keep(new THREE.MeshBasicNodeMaterial({ color: 0x0b0b0d }));
  const eyes: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eyes.push(eye);
    const x = (side * FIGURE.eyeSpacing) / 2;
    const y = FIGURE.eyeRaise;
    // On the head's surface, a hair inside it.
    const z = -Math.sqrt(FIGURE.headRadius ** 2 - x * x - y * y) + 0.004;
    eye.position.set(x, y, z);
    // Flattened along the line from the head's centre, so each dot lies on the surface.
    eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), eye.position.clone().normalize());
    eye.scale.set(1, 1, 0.4);
    head.add(eye);
  }
  object.add(head);

  for (const mesh of [body, ...head.children]) {
    mesh.castShadow = false;
    mesh.receiveShadow = true;
  }

  return {
    object,
    head,
    body: bodyMaterial,
    skin: headMaterial,
    eyes,
    dispose() {
      object.removeFromParent();
      for (const thing of owned) thing.dispose();
    },
  };
}
