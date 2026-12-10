"use client";

/**
 * The avatar editor on foot, laid out as Roblox's: tabs along the top for whole characters, hats, faces, skin tone
 * and shirt colour, and under them a grid of tiles to put on, the worn one ringed with a tick, as Roblox's editor
 * marks what is worn. What is picked is worn at once, as in Roblox, and kept for later visits (sim/walk/avatar.ts).
 * The walk turns the camera to face the walker meanwhile and has them stand clear of the editor
 * (WalkSession.dress); the page around it (FlightHud) opens and closes it.
 *
 * Each tile's picture is drawn here in SVG, in units of the head: its ball is 10 across from the middle, with -y up,
 * so that a hat drawn over the head on its own tile sits on the head of the whole character too.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { CHARACTERS, colourOf, FACES, HATS, sameAvatar, SHIRT_COLOURS, SKIN_TONES, type Avatar, type AvatarColour, type FaceId, type HatId } from "@/sim/walk/avatar";
import { FACE_PARTS, type FacePart } from "@/sim/walk/faces";
import styles from "./AvatarEditor.module.css";

type Tab = "characters" | "hats" | "faces" | "skin" | "shirt";

const TABS: readonly { id: Tab; name: string }[] = [
  { id: "characters", name: "Characters" },
  { id: "hats", name: "Hats" },
  { id: "faces", name: "Faces" },
  { id: "skin", name: "Skin" },
  { id: "shirt", name: "Shirt" },
];

const hex = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

/** One shape of a face (sim/walk/faces.ts) as SVG. */
function FaceShape({ part }: { part: FacePart }) {
  if (part.kind === "ellipse") return <ellipse cx={part.cx} cy={part.cy} rx={part.rx} ry={part.ry} fill={part.fill} />;
  if (part.kind === "rect") return <rect x={part.x} y={part.y} width={part.width} height={part.height} rx={part.r} fill={part.fill} />;
  return (
    <path
      d={part.d}
      fill={part.fill ?? "none"}
      stroke={part.stroke}
      strokeWidth={part.width}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={part.opacity}
    />
  );
}

/** The face's shapes, in the face's own units (degrees round the head). */
function FaceMarks({ face }: { face: FaceId }) {
  return (
    <>
      {FACE_PARTS[face].map((part, i) => (
        <FaceShape key={i} part={part} />
      ))}
    </>
  );
}

/** A hat seen from the front, over a head of radius 10 at the middle, in its own colours (sim/walk/hats.ts). */
function HatMarks({ hat }: { hat: HatId }) {
  switch (hat) {
    case "straw":
      return (
        <g>
          <path d="M -17.2 -3.2 L 0 -11.2 L 17.2 -3.2 Q 0 -0.4 -17.2 -3.2 Z" fill="#d8b46a" />
          <path d="M -5.2 -8.8 Q 0 -8.1 5.2 -8.8 M -10 -6.6 Q 0 -5.3 10 -6.6 M -14.4 -4.5 Q 0 -2.6 14.4 -4.5" fill="none" stroke="#a98545" strokeWidth="0.55" />
          <path d="M -17.2 -3.2 Q 0 -0.4 17.2 -3.2" fill="none" stroke="#a98545" strokeWidth="1" strokeLinecap="round" />
          <circle cx="0" cy="-11.3" r="0.95" fill="#a98545" />
        </g>
      );
    case "cap":
      return (
        <g>
          <path d="M -10.15 -2.6 A 10.5 10.5 0 0 1 10.15 -2.6 Z" fill="#c4281c" />
          <path d="M -10 -2.8 Q 0 -1.3 10 -2.8 Q 13.2 0.6 0 2.3 Q -13.2 0.6 -10 -2.8 Z" fill="#9b1f16" />
          <circle cx="0" cy="-10.6" r="0.95" fill="#c4281c" />
        </g>
      );
    case "cone":
      return (
        <g>
          <rect x="-6.8" y="-11.1" width="13.6" height="1.3" rx="0.3" fill="#d85c14" />
          <path d="M -6 -11.1 L 0 -27.1 L 6 -11.1 Z" fill="#f26b1d" />
          <path d="M -3.9 -16.7 L 3.9 -16.7 L 3.18 -18.6 L -3.18 -18.6 Z M -2.28 -21 L 2.28 -21 L 1.8 -22.3 L -1.8 -22.3 Z" fill="#f0f0ec" />
        </g>
      );
    case "topHat":
      return (
        <g>
          <ellipse cx="0" cy="-8.2" rx="11.2" ry="1.5" fill="#1d1d22" />
          <path d="M -6.2 -8.4 L -6.6 -20.2 L 6.6 -20.2 L 6.2 -8.4 Z" fill="#2a2a31" />
          <ellipse cx="0" cy="-20.2" rx="6.6" ry="1.1" fill="#34343c" />
          <path d="M -6.22 -8.5 L -6.29 -10.5 L 6.29 -10.5 L 6.22 -8.5 Z" fill="#7a1a1a" />
        </g>
      );
    case "crown":
      return (
        <g>
          <path d="M -7 -7.6 L -7 -12.4 L -6.47 -14.2 L -4.6 -11.2 L -2.68 -14.2 L 0 -11.2 L 2.68 -14.2 L 4.6 -11.2 L 6.47 -14.2 L 7 -12.4 L 7 -7.6 Z" fill="#f0b838" />
          {[-6.47, -2.68, 2.68, 6.47].map((x) => (
            <circle key={x} cx={x} cy="-14.2" r="0.75" fill="#ffd25a" />
          ))}
          {[-6.47, -2.68, 2.68, 6.47].map((x, i) => (
            <circle key={`jewel ${x}`} cx={x} cy="-9.4" r="0.8" fill={i % 2 === 0 ? "#d01c2c" : "#2a5bd7"} />
          ))}
        </g>
      );
    case "pilot":
      return (
        <g>
          <rect x="-9.4" y="-9" width="18.8" height="2.7" fill="#1a2238" />
          <path d="M -9.4 -9 L -11.4 -11 L 11.4 -11 L 9.4 -9 Z" fill="#e6e6e1" />
          <ellipse cx="0" cy="-11" rx="11.4" ry="1.6" fill="#f7f7f3" />
          <path d="M -8.4 -6.9 Q 0 -6 8.4 -6.9" fill="none" stroke="#e0b23c" strokeWidth="0.5" />
          <path d="M -9.2 -6.5 Q 0 -5.1 9.2 -6.5 Q 11 -3.5 0 -2.5 Q -11 -3.5 -9.2 -6.5 Z" fill="#111214" />
          <path d="M -0.7 -7.9 L -3.5 -8.7 L -3 -7.5 Z M 0.7 -7.9 L 3.5 -8.7 L 3 -7.5 Z" fill="#e0b23c" />
          <circle cx="0" cy="-7.9" r="0.9" fill="#e0b23c" />
        </g>
      );
    case "propeller":
      return (
        <g>
          <path d="M 0 -10.5 A 10.5 10.5 0 0 0 -9.97 -3.24 L 0 -3.24 Z" fill="#2f6fd6" />
          <path d="M 0 -10.5 A 10.5 10.5 0 0 1 9.97 -3.24 L 0 -3.24 Z" fill="#3e9b4f" />
          <path d="M -9.97 -3.24 Q 0 -1.7 9.97 -3.24" fill="none" stroke="#f5cd30" strokeWidth="1.1" strokeLinecap="round" />
          <path d="M 0 -10.4 L 0 -12.6" stroke="#9a9aa0" strokeWidth="0.8" />
          <ellipse cx="-3.4" cy="-12.6" rx="2.9" ry="0.55" fill="#d8342c" />
          <ellipse cx="3.4" cy="-12.6" rx="2.9" ry="0.55" fill="#d8342c" />
          <circle cx="0" cy="-12.6" r="0.8" fill="#f5cd30" />
        </g>
      );
    default:
      return null;
  }
}

/** A head of radius 10 at the middle in skin tone `skin`, wearing face `face` (a degree of the face to its share of the head). */
function Head({ skin, face }: { skin: string; face: FaceId }) {
  return (
    <g>
      <circle cx="0" cy="0" r="10" fill={skin} />
      <g transform={`scale(${(10 * Math.PI) / 180})`}>
        <FaceMarks face={face} />
      </g>
    </g>
  );
}

/** The whole walker as `avatar` dresses them: the cone, the head and its face, the hat. */
function Character({ avatar }: { avatar: Readonly<Avatar> }) {
  return (
    <svg viewBox="-20 -29 40 71" aria-hidden="true">
      <path d="M -12 40 L 0 5.6 L 12 40 Q 0 42.5 -12 40 Z" fill={hex(colourOf(SHIRT_COLOURS, avatar.shirt))} />
      <Head skin={hex(colourOf(SKIN_TONES, avatar.skin))} face={avatar.face} />
      <HatMarks hat={avatar.hat} />
    </svg>
  );
}

/** A tile of the grid: a picture over a name, ringed and ticked while worn. */
function Tile({ name, worn, id, onPick, children }: { name: string; worn: boolean; id: string; onPick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.tile} data-sim-avatar-item={id} aria-pressed={worn} onClick={onPick}>
      <span className={styles.picture}>{children}</span>
      <span className={styles.name}>{name}</span>
      {worn && (
        <svg className={styles.tick} viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="10" />
          <path d="M 5.5 10.3 L 8.6 13.2 L 14.5 7" />
        </svg>
      )}
    </button>
  );
}

/** Round colour swatches, as Roblox's skin tone picker has them. */
function Swatches({ colours, worn, tab, onPick }: { colours: readonly AvatarColour[]; worn: string; tab: Tab; onPick: (id: string) => void }) {
  return (
    <div className={styles.swatches} role="group" aria-label={tab === "skin" ? "Skin tones" : "Shirt colours"}>
      {colours.map((colour) => (
        <button
          key={colour.id}
          type="button"
          className={styles.swatch}
          style={{ backgroundColor: hex(colour.colour) }}
          data-sim-avatar-item={`${tab}:${colour.id}`}
          aria-pressed={worn === colour.id}
          aria-label={colour.name}
          title={colour.name}
          onClick={() => onPick(colour.id)}
        />
      ))}
    </div>
  );
}

export default function AvatarEditor({
  avatar,
  onChange,
  onDone,
  usingPad,
  panelRef,
  doneClassName,
  onKeyDown,
}: {
  avatar: Readonly<Avatar>;
  onChange: (avatar: Avatar) => void;
  onDone: () => void;
  usingPad: boolean;
  panelRef: RefObject<HTMLElement | null>;
  doneClassName: string;
  /** Keys pressed in the editor, as the arrows that move between its tiles. */
  onKeyDown?: (event: ReactKeyboardEvent<HTMLElement>) => void;
}) {
  const [tab, setTab] = useState<Tab>("characters");
  const gridRef = useRef<HTMLDivElement>(null);
  const skin = hex(colourOf(SKIN_TONES, avatar.skin));
  const wear = (change: Partial<Avatar>) => onChange({ ...avatar, ...change });

  // What is worn on the tab shown has the focus as the editor opens and as tabs change, so that a controller's A
  // and the keys start from it.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const worn = grid.querySelector<HTMLElement>('[aria-pressed="true"]') ?? grid.querySelector<HTMLElement>("button");
    worn?.focus({ preventScroll: false });
    // Only as the editor opens and the tab changes: not each time something is put on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  return (
    <section ref={panelRef} className={styles.editor} data-sim-ui data-sim-avatar role="dialog" aria-labelledby="fly-avatar-title" onKeyDown={onKeyDown}>
      <header className={styles.header}>
        <h1 id="fly-avatar-title" className={styles.title}>
          Avatar
        </h1>
        <button type="button" className={doneClassName} data-sim-avatar-done onClick={onDone}>
          Done
        </button>
      </header>
      <div className={styles.tabs} role="tablist" aria-label="What to change">
        {TABS.map((each) => (
          <button
            key={each.id}
            type="button"
            role="tab"
            className={styles.tab}
            aria-selected={tab === each.id}
            aria-controls="fly-avatar-grid"
            data-sim-avatar-tab={each.id}
            onClick={() => setTab(each.id)}
          >
            {each.name}
          </button>
        ))}
      </div>
      <div ref={gridRef} id="fly-avatar-grid" className={styles.grid} role="tabpanel" aria-label={TABS.find((each) => each.id === tab)?.name}>
        {tab === "characters" &&
          CHARACTERS.map((character) => (
            <Tile key={character.id} id={`characters:${character.id}`} name={character.name} worn={sameAvatar(avatar, character.avatar)} onPick={() => onChange({ ...character.avatar })}>
              <Character avatar={character.avatar} />
            </Tile>
          ))}
        {tab === "hats" &&
          HATS.map((hat) => (
            <Tile key={hat.id} id={`hats:${hat.id}`} name={hat.name} worn={avatar.hat === hat.id} onPick={() => wear({ hat: hat.id })}>
              <svg viewBox="-19 -29 38 41" aria-hidden="true">
                <Head skin={skin} face={avatar.face} />
                <HatMarks hat={hat.id} />
              </svg>
            </Tile>
          ))}
        {tab === "faces" &&
          FACES.map((face) => (
            <Tile key={face.id} id={`faces:${face.id}`} name={face.name} worn={avatar.face === face.id} onPick={() => wear({ face: face.id })}>
              <svg viewBox="-52 -54 104 104" aria-hidden="true">
                <circle cx="0" cy="-2" r="50" fill={skin} />
                <FaceMarks face={face.id} />
              </svg>
            </Tile>
          ))}
        {tab === "skin" && <Swatches colours={SKIN_TONES} worn={avatar.skin} tab="skin" onPick={(id) => wear({ skin: id })} />}
        {tab === "shirt" && <Swatches colours={SHIRT_COLOURS} worn={avatar.shirt} tab="shirt" onPick={(id) => wear({ shirt: id })} />}
      </div>
      <p className={styles.hint}>
        {usingPad ? (
          "The right stick turns the view round. B when you are done."
        ) : (
          <>
            <span className={styles.pointerOnly}>Drag the view to turn it round, and roll the wheel to come closer.</span>
            <span className={styles.touchOnly}>Drag the view to turn it round, and pinch to come closer.</span>
          </>
        )}
      </p>
    </section>
  );
}
