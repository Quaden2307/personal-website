/**
 * How the walker looks, chosen as a Roblox player chooses their avatar: a hat, a face, a skin tone and the colour of
 * their shirt (the figure's cone), or one of a few whole characters at once, as Roblox's avatar editor offers
 * bundles; and the pet that follows them about, as pets do in Roblox games (sim/walk/pet.ts), or none. The colours are named and coloured as in Roblox's own avatar palette (the body colours its avatar
 * editor offers, from avatar.roblox.com/v1/avatar-rules), besides the gate's own two, which the walker wears to
 * begin with. The choice is kept between visits, as Roblox keeps an avatar on the player's account.
 *
 * The walker draws it (sim/walk/walker.ts, sim/walk/hats.ts, sim/walk/faces.ts) and the page offers it
 * (components/sim/AvatarEditor.tsx). Plain data, so the checks load it without a browser
 * (tools/sim-verify/flight-check.mjs): it imports nothing at run time.
 */

/** Every hat there is, in the order the avatar editor shows them. */
export const HATS = [
  { id: "none", name: "No Hat" },
  { id: "straw", name: "Straw Hat" },
  { id: "cap", name: "Red Cap" },
  { id: "cone", name: "Traffic Cone" },
  { id: "topHat", name: "Top Hat" },
  { id: "crown", name: "Crown" },
  { id: "pilot", name: "Pilot Cap" },
  { id: "propeller", name: "Propeller" },
] as const;

/** Every face there is, in the order the avatar editor shows them. "dots" is the gate's own: two black dots for eyes. */
export const FACES = [
  { id: "dots", name: "Dots" },
  { id: "smile", name: "Smile" },
  { id: "happy", name: "Happy" },
  { id: "wink", name: "Wink" },
  { id: "cool", name: "Cool" },
  { id: "surprised", name: "Surprised" },
] as const;

/** Every pet there is, in the order the avatar editor shows them: none, or Caden's ragdoll cat, which every walker has to begin with. */
export const PETS = [
  { id: "none", name: "No Pet" },
  { id: "ragdoll", name: "Ragdoll Cat" },
] as const;

export type HatId = (typeof HATS)[number]["id"];
export type FaceId = (typeof FACES)[number]["id"];
export type PetId = (typeof PETS)[number]["id"];

/** A colour the walker can wear: its id, its name (Roblox's BrickColor name where it is one of Roblox's) and its colour (sRGB). */
export interface AvatarColour {
  readonly id: string;
  readonly name: string;
  readonly colour: number;
}

/** Skin tones, for the head and the hand: the gate's own, then Roblox's from light to dark, then a few that are not skin at all, as Roblox allows. */
export const SKIN_TONES: readonly AvatarColour[] = [
  { id: "original", name: "Porcelain", colour: 0xf5e6d0 },
  { id: "pastelBrown", name: "Pastel brown", colour: 0xffcc99 },
  { id: "lightOrange", name: "Light orange", colour: 0xeab892 },
  { id: "brickYellow", name: "Brick yellow", colour: 0xd7c59a },
  { id: "nougat", name: "Nougat", colour: 0xcc8e69 },
  { id: "cork", name: "Cork", colour: 0xbc9b5d },
  { id: "darkOrange", name: "Dark orange", colour: 0xa05f35 },
  { id: "brown", name: "Brown", colour: 0x7c5c46 },
  { id: "reddishBrown", name: "Reddish brown", colour: 0x694028 },
  { id: "dirtBrown", name: "Dirt brown", colour: 0x564236 },
  { id: "brightYellow", name: "Bright yellow", colour: 0xf5cd30 },
  { id: "mediumStoneGrey", name: "Medium stone grey", colour: 0xa3a2a5 },
  { id: "pastelBlue", name: "Pastel Blue", colour: 0x80bbdc },
  { id: "mediumGreen", name: "Medium green", colour: 0xa1c48c },
];

/** Shirt colours, for the cone: the gate's own red, then Roblox's. */
export const SHIRT_COLOURS: readonly AvatarColour[] = [
  { id: "original", name: "Gate red", colour: 0xd4503a },
  { id: "brightRed", name: "Bright red", colour: 0xc4281c },
  { id: "brightOrange", name: "Bright orange", colour: 0xda8541 },
  { id: "brightYellow", name: "Bright yellow", colour: 0xf5cd30 },
  { id: "brightGreen", name: "Bright green", colour: 0x4b974b },
  { id: "darkGreen", name: "Dark green", colour: 0x287f47 },
  { id: "brightBluishGreen", name: "Bright bluish green", colour: 0x008f9c },
  { id: "brightBlue", name: "Bright blue", colour: 0x0d69ac },
  { id: "navyBlue", name: "Navy blue", colour: 0x002060 },
  { id: "cyan", name: "Cyan", colour: 0x04afec },
  { id: "brightViolet", name: "Bright violet", colour: 0x6b327c },
  { id: "pink", name: "Pink", colour: 0xff66cc },
  { id: "institutionalWhite", name: "Institutional white", colour: 0xf8f8f8 },
  { id: "black", name: "Black", colour: 0x1b2a35 },
];

/** How the walker themself looks. The colours are ids from SKIN_TONES and SHIRT_COLOURS. */
export interface Look {
  hat: HatId;
  face: FaceId;
  skin: string;
  shirt: string;
}

/** How the walker looks, and the pet that follows them. */
export interface Avatar extends Look {
  pet: PetId;
}

/** How the walker looks to begin with: as the gate's own people do, with the cat. */
export const DEFAULT_AVATAR: Readonly<Avatar> = { hat: "none", face: "dots", skin: "original", shirt: "original", pet: "ragdoll" };

/** Whole characters to put on at once, as Roblox's avatar editor offers bundles: a look, which leaves the pet as it is. The first is how the walker begins. */
export const CHARACTERS: readonly { readonly id: string; readonly name: string; readonly avatar: Readonly<Look> }[] = [
  { id: "gate", name: "Gate Walker", avatar: { hat: "none", face: "dots", skin: "original", shirt: "original" } },
  // Roblox's own default look of old: a bright yellow head over a bright blue body, and its smile.
  { id: "noob", name: "Noob", avatar: { hat: "none", face: "smile", skin: "brightYellow", shirt: "brightBlue" } },
  { id: "pilot", name: "Pilot", avatar: { hat: "pilot", face: "smile", skin: "lightOrange", shirt: "navyBlue" } },
  { id: "hiker", name: "Hiker", avatar: { hat: "straw", face: "happy", skin: "nougat", shirt: "darkGreen" } },
  { id: "royal", name: "Royal", avatar: { hat: "crown", face: "cool", skin: "pastelBrown", shirt: "brightViolet" } },
  { id: "coneHead", name: "Cone Head", avatar: { hat: "cone", face: "surprised", skin: "brown", shirt: "brightOrange" } },
];

/** The colour with id `id` in `list`, or the list's first (the gate's own) if there is none. */
export function colourOf(list: readonly AvatarColour[], id: string): number {
  return (list.find((entry) => entry.id === id) ?? list[0]).colour;
}

/** True if `a` and `b` look the same, whatever their pets. */
export function sameLook(a: Readonly<Look>, b: Readonly<Look>): boolean {
  return a.hat === b.hat && a.face === b.face && a.skin === b.skin && a.shirt === b.shirt;
}

export function sameAvatar(a: Readonly<Avatar>, b: Readonly<Avatar>): boolean {
  return sameLook(a, b) && a.pet === b.pet;
}

/** The avatar `value` describes, with whatever in it is not a hat, face, colour or pet there is replaced by the default's. */
export function readAvatar(value: unknown): Avatar {
  const given = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const pick = <T extends string>(ids: readonly T[], found: unknown, fallback: T): T => (ids.includes(found as T) ? (found as T) : fallback);
  return {
    hat: pick(HATS.map((hat) => hat.id), given.hat, DEFAULT_AVATAR.hat),
    face: pick(FACES.map((face) => face.id), given.face, DEFAULT_AVATAR.face),
    skin: pick(SKIN_TONES.map((tone) => tone.id), given.skin, DEFAULT_AVATAR.skin),
    shirt: pick(SHIRT_COLOURS.map((colour) => colour.id), given.shirt, DEFAULT_AVATAR.shirt),
    pet: pick(PETS.map((pet) => pet.id), given.pet, DEFAULT_AVATAR.pet),
  };
}

/** Where the avatar is kept between visits: the browser's storage, or anything else that holds a string. */
export interface AvatarStore {
  load(): string | null;
  save(text: string): void;
}

/** The avatar `store` holds, or the default where it holds none, or nothing that can be read as one. */
export function loadAvatar(store: AvatarStore | null): Avatar {
  if (!store) return { ...DEFAULT_AVATAR };
  try {
    const text = store.load();
    return text ? readAvatar(JSON.parse(text)) : { ...DEFAULT_AVATAR };
  } catch {
    return { ...DEFAULT_AVATAR };
  }
}

/** Keeps `avatar` in `store`. A browser that keeps nothing (a private window that is full, say) still has it for this visit. */
export function saveAvatar(store: AvatarStore | null, avatar: Readonly<Avatar>): void {
  if (!store) return;
  try {
    store.save(JSON.stringify({ hat: avatar.hat, face: avatar.face, skin: avatar.skin, shirt: avatar.shirt, pet: avatar.pet }));
  } catch {
    // Nothing to do: the avatar is still worn on this visit.
  }
}
