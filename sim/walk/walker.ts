/**
 * The walker on screen: one of the little cone-and-ball people (figure.ts),
 * in a colour of their own, who bobs and waddles from foot to foot as they
 * walk, leans into a run, breathes while standing still, stretches going up
 * in a jump and squashes as they land, and gives a little jump for joy when
 * something good happens. They play Roblox's chat emotes too (emotes.ts): a
 * wave, a point, a cheer, a laugh and three dances. With the camera very close they fade away, and
 * seen through their own eyes they are not drawn at all; their shadow still
 * is.
 *
 * Their shadow is drawn by hand on the ground under them. The scenery's sun
 * draws shadows far too coarsely for something a metre tall, so the walker's
 * is worked out on a sheet laid on the ground at their feet: the shapes a
 * cone and a ball cast along the ground away from the sun, sharp at the feet
 * and softer at the head, and a soft dark patch right under them where little
 * light gets in. The cast part fades in the shade of rock (worked out the way
 * the vehicles' is, sim/flight/lighting.ts), where there is no sun to block.
 * The sheet darkens the ground by multiplying it, toward the colour that
 * shade takes on under the sky, so it looks like the scenery's own shadows.
 */
import * as THREE from "three/webgpu";
import { abs, dot, float, Fn, length, materialColor, mix, positionLocal, select, smoothstep, sqrt, uniform, vec2, vec3 } from "three/tsl";
import type { CollisionField, WalkLight, WalkToPlane } from "../core/types";
import { sunlightAt } from "../flight/lighting";
import { EmoteTrack, stillPose, type Emote, type EmotePose } from "./emotes";
import { createFigure, FIGURE, type FigureColours } from "./figure";
import { WALK } from "./motion";

/** The walker's colours: a red body and a cream head, so they stand out among the people on the plaza. */
export const WALKER_COLOURS: FigureColours = { body: 0xd4503a, head: 0xf5e6d0 };

/** Where the walker is drawn this frame. */
export interface WalkerPose {
  /** The feet (m). */
  x: number;
  y: number;
  z: number;
  /** Radians: 0 faces north, positive turns left. */
  heading: number;
  /** Metres walked so far, which the steps follow. */
  stride: number;
  /** Height of what they stand on (m): below the feet in a jump. The floor, or the top of something standing on it. */
  ground: number;
  /** Their upward speed (m/s), and whether their feet are off the floor. */
  vy: number;
  aloft: boolean;
}

/** Metres from one footfall to the next: short steps at a stroll, longer ones the faster the walker goes. */
const STEP_LENGTH = 0.5;
const STEP_STRETCH = 0.09;
/** How high the body rises between footfalls (m), how far it rocks from side to side, and how far it leans into a run (radians). */
const BOB = 0.045;
const WADDLE = 0.075;
const LEAN = 0.1;
/** How much the body squashes as each foot lands, as a share of its height. */
const SQUASH = 0.035;
/** Turning on the spot steps round too: metres of stride per radian turned. */
const TURN_STRIDE = 0.22;
/** Speed (m/s) at which the walk is in full swing. */
const FULL_SWING = 1.2;
/** A footfall counts for its sound only with the walk at least this far into its swing (0 to 1): not a shuffle round on the spot. */
const FOOTFALL_SWING = 0.3;
/** A jump for joy: how high the feet leave the ground (m), how long it lasts (s), and how much taller the body stretches going up and squashes coming down. */
const HOP_HEIGHT = 0.3;
const HOP_TIME = 0.42;
const HOP_STRETCH = 0.1;
/** A real jump: how much taller the body stretches leaving the ground, how much it squashes on landing, and how quickly that squash springs back (s). */
const JUMP_STRETCH = 0.1;
const LAND_SQUASH = 0.2;
const LAND_TIME = 0.09;

/** The shadow sheet: how far it sits above the ground (m), and its size across and behind the feet. */
const SHADOW_LIFT = 0.02;
const SHADOW_WIDTH = 1.3;
const SHADOW_BEHIND = 0.55;
/** The cast shadow is not drawn with the sun lower than this (sine of its height): it would stretch too far to be right on uneven ground. */
const LOWEST_SUN = 0.12;
/** How dark the soft patch right under the feet is, 0 to 1. */
const CONTACT = 0.42;
/** How quickly the cast shadow fades in and out of the scenery's shade (s). */
const SHADE_TIME = 0.15;
/**
 * The shadow is drawn no further than the floor goes on, so that at the edge of a terrace none of it hangs in the
 * air beyond. The floor is looked at every SHADOW_STEP metres away from the feet; a stretch without floor no
 * longer than SHADOW_GAP is something standing on it; and the shadow may lie SHADOW_PAST beyond the last floor
 * the walker could stand on, where the paving usually goes on a little to a wall or a balustrade.
 */
const SHADOW_STEP = 0.4;
const SHADOW_GAP = 1.5;
const SHADOW_PAST = 0.8;
/**
 * Up on something that stands on the floor (a lantern, a table), or jumping over it, the walker is over no floor,
 * and their shadow lies on the floor round it instead: looked for this far off on every side (m), nearest first.
 */
const ROUND_FAR = [0.6, 0.9, 1.2, 1.5] as const;
const ROUND: readonly (readonly [number, number])[] = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);
/** Showing no more than this the walker is not drawn at all (their opacity, 0 to 1), and their fading in or out is not eased: Roblox's 95% see-through. */
const UNSEEN = 0.05;
/** The fastest the walker fades in or out as the camera comes and goes: this share of the whole a second. Roblox's. */
const FADE_RATE = 2.8;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function smoothstepJs(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

type Floor = WalkToPlane["floor"];

export class Walker {
  readonly object = new THREE.Group();

  private readonly figure = createFigure(WALKER_COLOURS);
  private readonly shadow: THREE.Mesh;
  private readonly shadowGeometry: THREE.BufferGeometry;
  private readonly shadowMaterial: THREE.MeshBasicNodeMaterial;
  /** Metres along the ground away from the sun for each metre of height above it (1 / tan of the sun's height). */
  private readonly along = uniform(1);
  /** The length of the sheet behind the feet (m). */
  private readonly reach = uniform(2);
  /** How much of the sun reaches the walker, 0 to 1. */
  private readonly sunlit = uniform(1);
  /** How high the head's centre is above the feet this frame (m), so its shadow bobs with it. */
  private readonly headHeight = uniform(FIGURE.headHeight);
  /** How high the feet are off the ground this frame (m), in a jump: the shadow moves away from them and the dark under them goes. */
  private readonly lifted = uniform(0);
  /** How far from the feet, away from the sun, the ground to lay the shadow on goes (m). */
  private readonly floorEnd = uniform(1000);
  /** The colour shade takes on under the sky, relative to ground in full sun. */
  private readonly shadeTint = uniform(new THREE.Color(0.42, 0.46, 0.56));
  /** How the spot the walker stands on is lit beyond the sun and the sky (`light`): the share of the sky's light that reaches them, and the light from every side that they give back in their own colour. */
  private readonly skyShare = uniform(1);
  private readonly glow = uniform(new THREE.Color(0, 0, 0));

  private sun: THREE.DirectionalLight | null = null;
  private sky: THREE.HemisphereLight | null = null;
  private readonly toSun = new THREE.Vector3(0.3, 0.7, 0.4).normalize();
  private readonly centre = new THREE.Vector3();
  // Scratch vectors, so that a frame allocates nothing.
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly away = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly origin = new THREE.Vector3();
  private readonly colour = new THREE.Color();
  private lastStride: number | null = null;
  private lastHeading = 0;
  private turnStride = 0;
  /** How far through their steps the walker is (radians): one footfall every π. */
  private phase = 0;
  /** How many times a drawn foot has come down on the ground while walking, for the sound of each step. */
  private footfallCount = 0;
  private pace = 0;
  private swing = 0;
  private time = 0;
  private shade = 1;
  private shadeKnown = false;
  /** Seconds into a jump for joy, or null on the ground. */
  private hopping: number | null = null;
  /** The emotes played over the last moments, and where they have the figure now. */
  private readonly emotes = new EmoteTrack();
  private readonly emoted = stillPose();
  /** The feet were off the floor last frame, and how much of the squash of landing is left, 1 to 0. */
  private wasAloft = false;
  private landing = 0;
  /** The figure's materials, to fade it with, how much of it shows now, 0 to 1, and how much it is asked to. */
  private readonly materials: THREE.Material[] = [];
  private shown = 1;
  private wanted = 1;

  constructor(
    scene: THREE.Scene,
    private readonly collision: CollisionField | undefined,
    /** Nothing in the world stands higher than this (m): the search for shade stops above it. */
    private readonly ceiling: number,
  ) {
    this.object.name = "walker and shadow";
    // A world finds the walker by this name to have its people look at them: the figure itself, which stands
    // where the walker stands and is hidden (`visible`) while the view is through their eyes. Its `userData.emote`
    // names the emote playing, and `userData.emotes` is the walker's EmoteTrack (emotes.ts), for people to join in.
    this.figure.object.name = "walker";
    this.figure.object.rotation.order = "YXZ";
    this.object.add(this.figure.object);
    // The figure can fade (see `fade`). Its materials are see-through kinds from the start, at full strength,
    // so that the first fade does not have the renderer build new shaders for them in the middle of a zoom.
    this.figure.object.traverse((part) => {
      const material = (part as THREE.Mesh).material as THREE.Material | undefined;
      if (!material || this.materials.includes(material)) return;
      material.transparent = true;
      this.materials.push(material);
      // The body and the head take the light of the spot they stand on (`light`); the eyes are flat black anyway.
      const lit = material as THREE.MeshStandardNodeMaterial;
      if (lit.isMeshStandardNodeMaterial) {
        lit.aoNode = this.skyShare;
        lit.emissiveNode = materialColor.mul(this.glow);
      }
    });

    scene.traverse((object) => {
      // The world's sun is on the default layer. A vehicle's own sun, on a layer of its own (sim/flight/lighting.ts), is not it.
      if (!this.sun && (object as THREE.DirectionalLight).isDirectionalLight && object.layers.isEnabled(0)) this.sun = object as THREE.DirectionalLight;
      if (!this.sky && (object as THREE.HemisphereLight).isHemisphereLight) this.sky = object as THREE.HemisphereLight;
    });

    this.shadowGeometry = new THREE.PlaneGeometry(1, 1);
    // Across the feet from -0.5 to 0.5, and from the back of the sheet (0) to its far end (1), away from the sun.
    this.shadowGeometry.translate(0, 0.5, 0);
    this.shadowMaterial = this.createShadowMaterial();
    this.shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
    this.shadow.name = "walker shadow";
    this.shadow.matrixAutoUpdate = false;
    this.shadow.frustumCulled = false;
    this.shadow.castShadow = false;
    this.shadow.receiveShadow = false;
    this.shadow.renderOrder = 1;
    this.object.add(this.shadow);
    scene.add(this.object);
  }

  set visible(visible: boolean) {
    this.object.visible = visible;
  }

  /**
   * Says how much of the walker should show, 1 (all of them) to 0 (nothing, though their shadow stays): they fade
   * as the camera comes right up to them and are gone when it looks through their own eyes. The change is eased
   * over `dt` seconds at FADE_RATE, as in Roblox, so that a camera pushed in close by a wall does not make them
   * blink. Going out of sight altogether and coming back from it are not eased: the view through their eyes
   * must never have their own head in it.
   */
  fade(shown: number, dt: number): void {
    const wanted = clamp(shown, 0, 1);
    this.wanted = wanted;
    let next = wanted;
    if (dt > 0 && wanted > 0 && this.shown > UNSEEN) next = this.shown + clamp(wanted - this.shown, -FADE_RATE * dt, FADE_RATE * dt);
    if (next === this.shown) return;
    this.shown = next;
    this.figure.object.visible = next > UNSEEN;
    for (const material of this.materials) material.opacity = next;
  }

  /**
   * Lights the walker as the spot they stand on is lit, where the world says the sun and the sky are not the whole
   * of it (WalkToPlane.light): in the passage under the mountain they stand in its gold, as the people and the
   * stone around them do.
   */
  light(at: Readonly<WalkLight>): void {
    this.skyShare.value = at.sky;
    this.glow.value.setRGB(at.glow[0], at.glow[1], at.glow[2]);
  }

  /** True while the walker is still fading toward what `fade` last asked for: a paused view should go on being drawn. */
  get fading(): boolean {
    return this.shown !== this.wanted;
  }

  /**
   * Plays one of Roblox's chat emotes from its start, or with null stops the one playing; the figure eases out of
   * whatever it was doing. An emote stops by itself at its end, or as the walker leaves the floor; the walk session
   * stops it when they move.
   */
  emote(emote: Emote | null): void {
    this.emotes.play(emote);
  }

  /** The emote playing, or null. */
  get emoteNow(): Emote | null {
    return this.emotes.now();
  }

  /** How many times a drawn foot has come down on the ground in the walk so far: one more at each step. */
  get footfalls(): number {
    return this.footfallCount;
  }

  /** Forget how the walker was moving, after they have been put somewhere rather than walked there. */
  snap(): void {
    this.emotes.clear();
    this.lastStride = null;
    this.pace = 0;
    this.swing = 0;
    this.shadeKnown = false;
    this.hopping = null;
    this.wasAloft = false;
    this.landing = 0;
  }

  /** A little jump for joy, wherever the walker is and whatever they are doing. */
  hop(): void {
    if (this.hopping === null) this.hopping = 0;
  }

  /** True if the world's sun has moved since the walker's shadow was last laid out, so a paused view should lay it out again. */
  sunMoved(): boolean {
    const sun = this.sun;
    if (!sun) return false;
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    const direction = this.from.setFromMatrixPosition(sun.matrixWorld).sub(this.to.setFromMatrixPosition(sun.target.matrixWorld));
    return direction.lengthSq() > 1e-8 && direction.normalize().dot(this.toSun) < 1 - 1e-7;
  }

  update(pose: Readonly<WalkerPose>, floor: Floor, dt: number): void {
    this.time += dt;
    // How fast the walker is really going, from how far they got: pushing against a wall moves no feet.
    let stride = pose.stride;
    if (this.lastStride === null) {
      this.lastStride = stride;
      this.lastHeading = pose.heading;
    }
    let turned = pose.heading - this.lastHeading;
    turned -= Math.PI * 2 * Math.round(turned / (Math.PI * 2));
    this.turnStride += Math.abs(turned) * TURN_STRIDE;
    this.lastHeading = pose.heading;
    stride += this.turnStride;
    const moved = stride - this.lastStride;
    this.lastStride = stride;
    if (dt > 0) {
      const speed = moved / dt;
      this.pace += (speed - this.pace) * (1 - Math.exp(-dt / 0.12));
    }
    const swingNow = smoothstepJs(0.1, FULL_SWING, this.pace);
    this.swing += (swingNow - this.swing) * (dt > 0 ? 1 - Math.exp(-dt / 0.1) : 1);
    const swing = this.swing;

    // One footfall every step length: rising between them, rocking onto each foot in turn, squashing a little as it lands.
    const stepsBefore = Math.floor(this.phase / Math.PI);
    this.phase += (Math.max(0, moved) / (STEP_LENGTH + STEP_STRETCH * Math.max(0, this.pace))) * Math.PI;
    if (!pose.aloft && swing > FOOTFALL_SWING && Math.floor(this.phase / Math.PI) > stepsBefore) this.footfallCount++;
    const phase = this.phase;
    const lift = Math.abs(Math.sin(phase));
    const landing = (1 - lift) ** 3;
    const breathing = Math.sin(this.time * 2.2) * 0.012 * (1 - swing);
    const squash = SQUASH * landing * swing;
    // A jump for joy: up and down again, stretching on the way up and squashing on the way down.
    let hop = 0;
    let stretch = 0;
    if (this.hopping !== null) {
      this.hopping += dt;
      const through = this.hopping / HOP_TIME;
      if (through >= 1) {
        this.hopping = null;
      } else {
        hop = 4 * HOP_HEIGHT * through * (1 - through);
        stretch = HOP_STRETCH * Math.sin(through * Math.PI * 2);
      }
    }
    // A real jump: taller and thinner while rising, and a squash as the feet meet the floor again, which springs back.
    if (this.wasAloft && !pose.aloft) this.landing = 1;
    this.wasAloft = pose.aloft;
    if (dt > 0) this.landing *= Math.exp(-dt / LAND_TIME);
    if (pose.aloft) stretch += JUMP_STRETCH * clamp(pose.vy / WALK.jump, -0.5, 1);
    stretch -= LAND_SQUASH * this.landing;
    // An emote, on top of all that.
    const emoted = this.playEmote(pose.aloft, dt);
    const base = this.floorUnder(pose, floor);
    this.lifted.value = hop + emoted.rise + Math.max(0, pose.y - base);
    const body = this.figure.object;
    body.position.set(pose.x, pose.y + BOB * lift * swing + hop + emoted.rise, pose.z);
    body.rotation.set(-LEAN * clamp(this.pace / WALK.run, 0, 1) * swing - emoted.lean, pose.heading + emoted.yaw, WADDLE * Math.sin(phase) * swing - emoted.roll);
    const tall = 1 - squash + breathing + stretch + emoted.stretch;
    const wide = 1 + squash * 0.5 - (stretch + emoted.stretch) * 0.5;
    body.scale.set(wide, tall, wide);
    // The head rocks a little less than the body, as if balancing.
    this.figure.head.rotation.set(-emoted.headNod, 0, -0.4 * WADDLE * Math.sin(phase) * swing - emoted.headRoll);
    this.headHeight.value = (FIGURE.headHeight + BOB * lift * swing) * body.scale.y + emoted.rise;

    this.placeShadow(pose, base, floor, dt);
  }

  /** Moves the emotes on by `dt` seconds and says where they have the figure. */
  private playEmote(aloft: boolean, dt: number): EmotePose {
    this.emotes.advance(dt);
    // Leaving the floor stops an emote, as in Roblox.
    if (aloft) this.emotes.play(null);
    const data = this.figure.object.userData;
    data.emote = this.emotes.now() ?? undefined;
    data.emotes = this.emotes;
    return this.emotes.poseAt(this.emotes.clock, this.emoted);
  }

  /** Height of the floor under the walker (m), where their shadow lies: round what they stand on, if that is not the floor. */
  private floorUnder(pose: Readonly<WalkerPose>, floor: Floor): number {
    const here = floor(pose.x, pose.z);
    if (here !== null) return here;
    for (const far of ROUND_FAR) {
      let sum = 0;
      let count = 0;
      for (const [ox, oz] of ROUND) {
        const height = floor(pose.x + ox * far, pose.z + oz * far);
        if (height === null) continue;
        sum += height;
        count++;
      }
      if (count > 0) return sum / count;
    }
    return pose.ground;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.figure.dispose();
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
  }

  /** Lays the shadow sheet on the floor under the feet, at height `base`, pointing away from the sun, tilted with the floor. */
  private placeShadow(pose: Readonly<WalkerPose>, base: number, floor: Floor, dt: number): void {
    const sun = this.sun;
    if (sun) {
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      const direction = this.from.setFromMatrixPosition(sun.matrixWorld).sub(this.to.setFromMatrixPosition(sun.target.matrixWorld));
      if (direction.lengthSq() > 1e-8) this.toSun.copy(direction.normalize());
      this.shadeTint.value.copy(this.tint(this.colour));
    }
    const toSun = this.toSun;
    const high = Math.max(toSun.y, LOWEST_SUN);
    const along = Math.sqrt(1 - high * high) / high;
    this.along.value = along;
    // Far enough to hold the head's shadow at the top of a jump: its middle falls `along` metres away for each metre
    // of the head's height, and it is stretched away from the sun by one over the sine of the sun's height.
    const air = Math.max(HOP_HEIGHT, pose.y - base + (this.hopping === null ? 0 : HOP_HEIGHT));
    const reach = (FIGURE.headHeight * (1 + HOP_STRETCH) + BOB + air) * along + FIGURE.headRadius / high + 0.15;
    this.reach.value = reach;

    // In the scenery's shade the sun casts nothing, so the walker's own cast shadow goes too.
    if (this.collision && sun && toSun.y > LOWEST_SUN) {
      this.centre.set(pose.x, pose.y + 0.7, pose.z);
      const sunlit = sunlightAt(this.collision, this.centre, toSun, 1, this.ceiling);
      this.shade = this.shadeKnown ? this.shade + (sunlit - this.shade) * (dt > 0 ? 1 - Math.exp(-dt / SHADE_TIME) : 0) : sunlit;
      this.shadeKnown = true;
    } else {
      this.shade = sun && toSun.y > LOWEST_SUN ? 1 : 0;
    }
    this.sunlit.value = this.shade;

    // The slope of the ground under the feet, from the walkable floor around them.
    const here = base;
    const probe = 0.3;
    const height = (x: number, z: number) => floor(x, z) ?? here;
    const slopeX = (height(pose.x + probe, pose.z) - height(pose.x - probe, pose.z)) / (2 * probe);
    const slopeZ = (height(pose.x, pose.z + probe) - height(pose.x, pose.z - probe)) / (2 * probe);
    const normal = this.normal.set(-slopeX, 1, -slopeZ).normalize();
    // Away from the sun along the ground, and across.
    let awayX = -toSun.x;
    let awayZ = -toSun.z;
    const level = Math.hypot(awayX, awayZ);
    if (level < 1e-4) {
      awayX = 0;
      awayZ = 1;
    } else {
      awayX /= level;
      awayZ /= level;
    }
    const away = this.away.set(awayX, slopeX * awayX + slopeZ * awayZ, awayZ).normalize();
    const across = this.across.crossVectors(away, normal).normalize();
    const length = reach + SHADOW_BEHIND;
    const origin = this.origin.set(pose.x, here, pose.z).addScaledVector(normal, SHADOW_LIFT).addScaledVector(away, -SHADOW_BEHIND);
    // How far that way the floor goes on, for the shadow to lie on.
    let end = 0;
    for (let far = SHADOW_STEP; far - end <= SHADOW_GAP && far <= reach; far += SHADOW_STEP) {
      if (floor(pose.x + awayX * far, pose.z + awayZ * far) !== null) end = far;
    }
    this.floorEnd.value = end + SHADOW_STEP > reach ? 1000 : end + SHADOW_PAST;
    this.shadow.matrix.makeBasis(across.multiplyScalar(SHADOW_WIDTH), away.multiplyScalar(length), normal);
    this.shadow.matrix.setPosition(origin);
    this.shadow.matrixWorldNeedsUpdate = true;
  }

  /**
   * The colour of shade relative to sunlight on level ground: the sky's light alone against the sky's and the
   * sun's together, colour by colour. Bluish under a golden sun.
   */
  private tint(out: THREE.Color): THREE.Color {
    const sun = this.sun;
    const sky = this.sky;
    if (!sun) return out.setRGB(0.42, 0.46, 0.56);
    const skyR = sky ? sky.color.r * sky.intensity : 0.3;
    const skyG = sky ? sky.color.g * sky.intensity : 0.33;
    const skyB = sky ? sky.color.b * sky.intensity : 0.4;
    const sunShare = sun.intensity * Math.max(0, this.toSun.y);
    return out.setRGB(
      skyR / Math.max(1e-4, skyR + sun.color.r * sunShare),
      skyG / Math.max(1e-4, skyG + sun.color.g * sunShare),
      skyB / Math.max(1e-4, skyB + sun.color.b * sunShare),
    );
  }

  private createShadowMaterial(): THREE.MeshBasicNodeMaterial {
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

    const along = this.along;
    const reach = this.reach;
    const headHeight = this.headHeight;
    const lifted = this.lifted;
    // Metres on the ground: across the feet, and away from the sun from the feet.
    const across = positionLocal.x.mul(SHADOW_WIDTH);
    const away = positionLocal.y.mul(reach.add(SHADOW_BEHIND)).sub(SHADOW_BEHIND);
    const ground = vec2(across, away);
    // In a jump everything the walker casts moves away from the sun by as much as the feet are off the ground.
    const point = vec2(across, away.sub(lifted.mul(along)));

    // The cone's shadow: from its round base at the feet to where its neck meets the head, as a capsule that narrows.
    const neckHeight = FIGURE.headHeight - FIGURE.headRadius * 0.9;
    const neckRadius = FIGURE.bodyRadius * (1 - neckHeight / FIGURE.bodyHeight);
    const cone = Fn(() => {
      const length_ = along.mul(neckHeight).max(0.01);
      const b = float(FIGURE.bodyRadius - neckRadius).div(length_).clamp(-0.99, 0.99);
      const a = sqrt(float(1).sub(b.mul(b)));
      const q = vec2(abs(point.x), point.y);
      const k = dot(q, vec2(b.negate(), a));
      const toBase = length(q).sub(FIGURE.bodyRadius);
      const toNeck = length(q.sub(vec2(0, length_))).sub(neckRadius);
      const toSide = dot(q, vec2(a, b)).sub(FIGURE.bodyRadius);
      return select(k.lessThan(0), toBase, select(k.greaterThan(a.mul(length_)), toNeck, toSide));
    })();
    // The head's shadow: a ball's, an ellipse stretched away from the sun.
    const high = float(1).div(sqrt(float(1).add(along.mul(along))));
    const headAt = vec2(0, along.mul(headHeight));
    const radii = vec2(FIGURE.headRadius, float(FIGURE.headRadius).div(high));
    const head = length(point.sub(headAt).div(radii)).sub(1).mul(FIGURE.headRadius);
    // The edge is softer the higher the part that casts it: sharp at the feet, softest at the top of the head.
    const height = point.y.div(along.max(0.05)).add(lifted);
    const edge = mix(float(0.025), float(0.09), height.div(FIGURE.headHeight + FIGURE.headRadius).clamp(0, 1));
    // Nothing is cast past where the ground to lay it on ends.
    const onGround = float(1).sub(smoothstep(this.floorEnd.sub(0.3), this.floorEnd, away));
    const cast = float(1).sub(smoothstep(edge.negate(), edge, cone.min(head))).mul(this.sunlit).mul(onGround);
    // Where little light gets in, right under the walker while they stand on the ground.
    const grounded = float(1).sub(smoothstep(0.0, 0.25, lifted));
    const contact = float(1).sub(smoothstep(0.0, 0.48, length(ground))).pow(1.6).mul(CONTACT).mul(grounded);
    const colour = mix(vec3(1, 1, 1), this.shadeTint, cast).mul(mix(float(1), float(0.55), contact));
    material.colorNode = colour;
    material.opacityNode = float(1);
    return material;
  }
}
