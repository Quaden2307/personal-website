"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { Sim } from "@/sim/core/sim";
import type { Course, WalkToPlane } from "@/sim/core/types";
import type { CourseFinish } from "@/sim/flight/course";
import type { Lesson } from "@/sim/flight/school";
import { CLOSE_CALL, type ScoreResult } from "@/sim/flight/closeCall";
import { vehicles } from "@/sim/flight/profile";
import type { RelicSet } from "@/sim/flight/relics";
import type { FlightOptions, FlightReadout, FlightSession, FlightSettings, RunReadout } from "@/sim/flight/session";
import { LOOK_SPEEDS, type Controls, type MenuAction, type PointingMenu } from "@/sim/input/controls";
import type { BubbleView, MarkView, WalkPrompt, WalkReadout, WalkSession, WalkStage } from "@/sim/walk/session";
import { awardText, BADGES, BADGES_KEY, Badges, type Badge, type BadgeId, type BadgeView } from "@/sim/walk/badges";
import type { EnvelopeFind } from "@/sim/walk/envelopes";
import { PHONE_HOTBAR_SLOTS, type SlotView, type ToolId } from "@/sim/walk/backpack";
import { EMOTE_NAMES, EMOTES, WHEEL, wheelSlot as slotPointedAt } from "@/sim/walk/emotes";
import type { TalkView } from "@/sim/walk/talk";
import { CHAT_LONGEST } from "@/sim/walk/voices";
import type { Avatar } from "@/sim/walk/avatar";
import { keep, kept } from "@/sim/core/kept";
import { isDaily, mayBegin } from "@/sim/worlds/daily";
import { LEVELS } from "@/sim/worlds/levels";
import { FINALE } from "@/sim/worlds/warzone/courses";
import { SCHOOL } from "@/sim/worlds/zhangjiajie/school";
import Attack from "./Attack";
import AvatarEditor from "./AvatarEditor";
import { CaptureButton, CaptureFlash, CaptureList, CaptureViewer, useCaptures, type CaptureView } from "./Captures";
import { CourseEnd, CourseHud, CourseList, CoursesHint } from "./Courses";
import { CloseCallCard, ScoreEnd, ScoreHud } from "./CloseCall";
import { countDaily, DailyCard, DailyEnd } from "./Daily";
import { endSeen, GameEnd } from "./GameEnd";
import { keepGhost, race } from "./ghosts";
import { PilotLine, useNaming } from "./Leaderboard";
import { postRun, sendWaiting, serverTime, settleDailies, type Posted } from "./leaderboardClient";
import { LevelList } from "./Levels";
import { createMarkRoom } from "./markRoom";
import { noMedals, PilotPanel } from "./PilotPanel";
import { LessonEnd, SchoolHud, SchoolList } from "./School";
import TuningPanel from "./TuningPanel";
import styles from "./FlightHud.module.css";

/** The keys that do not start the visit from the start card: they move between its buttons, or do nothing alone. */
const LEFT_ALONE = new Set(["Tab", "Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "Fn"]);

/**
 * Behind the start card, under way (on foot or in the air), behind the pause menu, choosing the walker's avatar
 * (opened from the start card or the pause menu, and back to it after), or behind the card that says how a course went.
 */
type Phase = "start" | "running" | "paused" | "dressing" | "finished";

const vehicleIds = Object.keys(vehicles);

/** The options as the page shows them: with the vehicle that is flown, which a course may have lent the pilot. */
const shownOptions = (flight: FlightSession): FlightOptions => ({ ...flight.options, vehicle: flight.profile.id });

/** A day's challenge is begun, or begun again, only on its day, wherever that is asked for. */
const mayBeginNow = (course: Course) => mayBegin(course, serverTime());

/** The end of a lesson's course is for the lesson to say (SchoolHud). */
const nothing = () => {};

/** How long the key hints stay up after the walk or the flight starts or resumes (ms). */
const HINT_TIME = 12000;
/** How long the name of a newly chosen vehicle stays up (ms). */
const VEHICLE_NAME_TIME = 1600;
/** How long it says that a day's challenge has closed (ms). */
const CLOSED_TIME = 5000;
/** The gap between one speaker's stacked bubbles (CSS pixels; Roblox's BubblesSpacing). */
const BUBBLE_GAP = 6;
/** The browser gives the mouse back on the Esc that closes the chat: within this long of that (ms), it is that same press, not a pause. */
const CHAT_ESCAPE = 600;
/** How long a note under the chat bar stays up (ms). */
const CHAT_NOTE_TIME = 5000;
/** The avatar editor stands down the side of the window when it is narrower than this share of it, and lies along the bottom otherwise. */
const AVATAR_SIDE = 0.75;

function Key({ children }: { children: string }) {
  return <kbd className={styles.key}>{children}</kbd>;
}

/** A badge's picture: a medal with a star on two ribbons, in gold once won and grey until then. */
function Medal({ won, className }: { won: boolean; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M17 27 L11 46 L17.5 42.5 L21 47 L24.5 31 Z" fill={won ? "#d64545" : "#8a8f94"} />
      <path d="M31 27 L37 46 L30.5 42.5 L27 47 L23.5 31 Z" fill={won ? "#2f6fd6" : "#7d8287"} />
      <circle cx="24" cy="19" r="15" fill={won ? "#f2b632" : "#a3a8ad"} stroke={won ? "#b87c10" : "#7c8186"} strokeWidth="2.5" />
      <path
        d="M24 9.4 L26.35 15.76 L33.13 16.03 L27.8 20.24 L29.64 26.77 L24 23 L18.36 26.77 L20.2 20.24 L14.87 16.03 L21.65 15.76 Z"
        fill={won ? "#fff6d6" : "#e3e5e8"}
      />
    </svg>
  );
}

/** A red envelope, as hidden about the walk (sim/walk/envelopes.ts): red, its flap rimmed in gold and sealed. */
function EnvelopeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 32" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="29" rx="2.5" fill="#c8102e" stroke="#f4c24c" strokeWidth="1.6" />
      <path d="M2.5 2.5 L12 13.5 L21.5 2.5 Z" fill="#a00b22" stroke="#f4c24c" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="12" cy="13.5" r="3.4" fill="#f4c24c" />
    </svg>
  );
}

/** Small counts in words, for a sentence. */
const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

function countWord(count: number): string {
  return COUNT_WORDS[count] ?? String(count);
}

/** What the start card says of the red envelopes hidden about the walk, found or not: a sentence, or nothing without any. */
function huntLine(hunt: { found: number; total: number } | null): string {
  if (!hunt || hunt.total === 0) return "";
  const total = countWord(hunt.total);
  if (hunt.found === 0) return ` ${total[0].toUpperCase()}${total.slice(1)} red envelopes are hidden round the gate for you to find.`;
  if (hunt.found >= hunt.total) return ` You have found all ${total} red envelopes hidden round the gate.`;
  return ` You have found ${countWord(hunt.found)} of the ${total} red envelopes hidden round the gate.`;
}

/** The most badge notifications up at once, as Roblox has it: a fourth pushes the oldest off. */
const MOST_TOASTS = 3;

/** A notification at the bottom right: a badge won, a capture just taken and kept, or a relic found in the air. */
type Toast = { key: number; badge: Badge } | { key: number; capture: CaptureView } | { key: number; relic: RelicFind };

/** A relic just found: what it is, how many that makes, and where it was. */
interface RelicFind {
  set: RelicSet;
  found: number;
  where: string;
}

/**
 * Every badge there is, on the pause menu: folded to a line that counts those won, and opened to list each, as an
 * experience's page on Roblox lists its badges, with what wins it.
 */
function BadgeList({ badges }: { badges: readonly BadgeView[] }) {
  const won = badges.filter((badge) => badge.won).length;
  return (
    <details className={styles.badges} data-sim-badges>
      <summary className={styles.badgesSummary}>
        Badges <span className={styles.badgesCount}>{`${won} of ${badges.length} won`}</span>
      </summary>
      <ul className={styles.badgeList}>
        {badges.map((badge) => (
          <li key={badge.id} className={styles.badgeRow} data-sim-badge={badge.id} data-won={badge.won ? "" : undefined}>
            <Medal won={badge.won} className={styles.badgeMedal} />
            <span className={styles.badgeWords}>
              <span className={styles.badgeName}>
                {badge.name}
                <span className={styles.visuallyHidden}>{badge.won ? ", won" : ", not won yet"}</span>
              </span>
              <span className={styles.badgeHow}>{badge.description}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

// ----- Roblox's emote wheel ------------------------------------------------------------------------------------

/** The wheel's rim and its middle, and the gap either side of each slot, in the units of its drawing (it is 200 across). */
const WHEEL_RIM = 96;
const WHEEL_MIDDLE = 40;
const WHEEL_GAP = (1.6 * Math.PI) / 180;
/** A controller's stick points at a slot once pushed this far, and its pointer shows from this far out. */
const WHEEL_STICK = 0.5;
const WHEEL_STICK_SHOWN = 0.2;

/** A point `r` from the wheel's middle, `turn` radians clockwise from straight up, in its drawing's units. */
function onWheel(r: number, turn: number): [number, number] {
  return [r * Math.sin(turn), -r * Math.cos(turn)];
}

/** The outline of a slot: the ring between the middle and the rim, an eighth of a turn wide round its own direction. */
function wheelWedge(slot: number): string {
  const middle = (slot * 2 * Math.PI) / WHEEL.length;
  const half = Math.PI / WHEEL.length - WHEEL_GAP;
  const [ax, ay] = onWheel(WHEEL_RIM, middle - half);
  const [bx, by] = onWheel(WHEEL_RIM, middle + half);
  const [cx, cy] = onWheel(WHEEL_MIDDLE, middle + half);
  const [dx, dy] = onWheel(WHEEL_MIDDLE, middle - half);
  const f = (n: number) => n.toFixed(2);
  return `M${f(ax)} ${f(ay)}A${WHEEL_RIM} ${WHEEL_RIM} 0 0 1 ${f(bx)} ${f(by)}L${f(cx)} ${f(cy)}A${WHEEL_MIDDLE} ${WHEEL_MIDDLE} 0 0 0 ${f(dx)} ${f(dy)}Z`;
}

/**
 * Roblox's emote wheel, over the walk: the emotes in eight slots round a middle that names the one pointed at.
 * With the mouse free a slot is picked by pointing at it and clicking, or tapping it; with the mouse held by the
 * page, or with a controller, the page moves the pointer (`dotRef`) and says which slot it points at (`slot`).
 */
function EmoteWheel({
  slot,
  usingPad,
  wheelRef,
  dotRef,
  onPoint,
  onPick,
  onClose,
}: {
  slot: number | null;
  usingPad: boolean;
  wheelRef: RefObject<SVGSVGElement | null>;
  dotRef: RefObject<SVGCircleElement | null>;
  onPoint: (slot: number | null) => void;
  onPick: (slot: number) => void;
  onClose: () => void;
}) {
  const pointed = slot === null ? null : WHEEL[slot];
  return (
    // A click or tap outside the wheel closes it.
    <div className={styles.wheelBack} data-sim-ui data-sim-emote-wheel onClick={onClose}>
      <svg ref={wheelRef} className={styles.wheel} viewBox="-100 -100 200 200" role="menu" aria-label="Emotes" onClick={(event) => event.stopPropagation()}>
        {WHEEL.map((emote, i) => {
          // The slot's number over its name, both in the middle of the slot, so that a long name never runs into it.
          const [nx, ny] = onWheel((WHEEL_RIM + WHEEL_MIDDLE) / 2, (i * 2 * Math.PI) / WHEEL.length);
          return (
            <g
              key={i}
              className={styles.wheelSlot}
              role="menuitem"
              aria-label={emote ? `${i + 1}: ${EMOTE_NAMES[emote]}` : `${i + 1}: empty`}
              aria-disabled={emote ? undefined : true}
              data-slot={i + 1}
              data-picked={slot === i ? "" : undefined}
              data-empty={emote ? undefined : ""}
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch") onPoint(emote ? i : null);
              }}
              onPointerLeave={(event) => {
                if (event.pointerType !== "touch") onPoint(null);
              }}
              onClick={() => (emote ? onPick(i) : onClose())}
            >
              <path d={wheelWedge(i)} />
              {emote && (
                <text x={nx} y={ny + 3} className={styles.wheelName} dominantBaseline="central" textAnchor="middle">
                  {EMOTE_NAMES[emote]}
                </text>
              )}
              <text x={nx} y={emote ? ny - 8.5 : ny} className={styles.wheelNumber} dominantBaseline="central" textAnchor="middle">
                {i + 1}
              </text>
            </g>
          );
        })}
        <circle className={styles.wheelMiddle} r={WHEEL_MIDDLE - 4} onClick={onClose} />
        <text className={styles.wheelPointed} y={pointed ? 0 : -4} dominantBaseline="central" textAnchor="middle">
          {pointed ? EMOTE_NAMES[pointed] : "Emotes"}
        </text>
        {!pointed && usingPad && (
          <text className={styles.wheelHint} y={9} dominantBaseline="central" textAnchor="middle">
            A plays, B closes
          </text>
        )}
        {!pointed && !usingPad && (
          <>
            <text className={`${styles.wheelHint} ${styles.pointerOnly}`} y={9} dominantBaseline="central" textAnchor="middle">
              Pick one
            </text>
            <text className={`${styles.wheelHint} ${styles.touchOnly}`} y={9} dominantBaseline="central" textAnchor="middle">
              Tap one
            </text>
          </>
        )}
        <circle ref={dotRef} className={styles.wheelDot} r={3.5} cx={0} cy={0} visibility="hidden" />
      </svg>
    </div>
  );
}

// ----- The backpack's hotbar, as Roblox's ------------------------------------------------------------------------

/** How long the line over the hotbar that says what a tool just taken out does stays up (ms). */
const TOOL_NOTE_TIME = 3500;
/** How long the line that says how to get up stays up after the walker sits down on a seat (ms). */
const SEAT_NOTE_TIME = 3500;

/**
 * What doing something with each tool takes, with the mouse, with a finger, with a finger when Tap to Move has a tap
 * walk (two fingers tapped together use the tool, as in Roblox) and on a controller.
 */
const TOOL_USES: Record<ToolId, { pointer: string; touch: string; tapToMove: string; pad: string }> = {
  paperPlane: { pointer: "Click to throw it", touch: "Tap where to throw it", tapToMove: "Tap with two fingers where to throw it", pad: "throws it" },
  kite: { pointer: "Click to tug the line", touch: "Tap the view to tug the line", tapToMove: "Tap with two fingers to tug the line", pad: "tugs the line" },
  ticket: { pointer: "Click to show it", touch: "Tap the view to show it", tapToMove: "Tap with two fingers to show it", pad: "shows it" },
  tanghulu: { pointer: "Click to take a bite", touch: "Tap the view to take a bite", tapToMove: "Tap with two fingers to take a bite", pad: "takes a bite" },
  sweetPotato: { pointer: "Click to take a bite", touch: "Tap the view to take a bite", tapToMove: "Tap with two fingers to take a bite", pad: "takes a bite" },
};

/**
 * A tool's picture in its slot, as a Roblox tool's TextureId: a white paper dart, the swallow kite, the ticket with its
 * red stub, a tanghulu's red hawthorns on their stick, and a sweet potato in its paper.
 */
function ToolIcon({ id }: { id: ToolId }) {
  if (id === "tanghulu") {
    // Six hawthorns up a bamboo stick, glossy under their sugar: a highlight on each.
    return (
      <svg className={styles.slotIcon} viewBox="0 0 48 48" aria-hidden="true">
        <g transform="rotate(28 24 24)">
          <rect x="22.9" y="2" width="2.2" height="45" rx="1.1" fill="#d8c08a" stroke="#2b2e31" strokeWidth="0.8" />
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <g key={n}>
              <ellipse cx="24" cy={8 + n * 5.6} rx="3.9" ry="3.4" fill="#b3141c" stroke="#2b2e31" strokeWidth="0.9" />
              <ellipse cx="22.6" cy={6.9 + n * 5.6} rx="1.3" ry="0.9" fill="#ffd9d0" />
            </g>
          ))}
        </g>
      </svg>
    );
  }
  if (id === "sweetPotato") {
    // The potato standing up out of a brown paper sleeve, its top bitten to show the golden flesh.
    return (
      <svg className={styles.slotIcon} viewBox="0 0 48 48" aria-hidden="true">
        <g transform="rotate(18 24 24)">
          <path d="M16.5 15 Q15 8 24 6.5 Q33 8 31.5 15 L31 30 L17 30 Z" fill="#5b2a22" stroke="#2b2e31" strokeWidth="1.1" strokeLinejoin="round" />
          <ellipse cx="24" cy="10.2" rx="6.4" ry="2.6" fill="#f0a23a" stroke="#2b2e31" strokeWidth="0.9" />
          <path d="M20 17 Q21 15.5 22 17 M26.5 21 Q27.5 19.5 28.5 21" fill="none" stroke="#2f140f" strokeWidth="1.1" strokeLinecap="round" />
          <path d="M14.5 26 L33.5 26 L31.5 44 L16.5 44 Z" fill="#b08a5c" stroke="#2b2e31" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M14.5 26 L16.5 28.5 L18.5 26 L20.5 28.5 L22.5 26 L24.5 28.5 L26.5 26 L28.5 28.5 L30.5 26 L32.5 28.5 L33.5 26" fill="none" stroke="#2b2e31" strokeWidth="0.9" strokeLinejoin="round" />
        </g>
      </svg>
    );
  }
  if (id === "kite") {
    // The swallow (sim/walk/kiteView.ts paints it): a black-capped head, wings with a blue sweep and a red tip, a
    // pink peach on the belly, a forked tail banded in colour, and its line trailing off to the corner.
    const outline = { stroke: "#15110f", strokeWidth: 1.2, strokeLinejoin: "round" as const };
    return (
      <svg className={styles.slotIcon} viewBox="0 0 48 48" aria-hidden="true">
        <path d="M24 27 Q31 38 44 44" fill="none" stroke="#e6dccb" strokeWidth="1.1" />
        <path d="M21.6 23 L16.5 41 Q21 37 24 35 Q27 37 31.5 41 L26.4 23 Z" fill="#f3ecdd" {...outline} />
        <path d="M20.2 29.5 H27.8 M19.4 33 H28.6" stroke="#c4282a" strokeWidth="2" />
        {[1, -1].map((side) => (
          <g key={side} transform={side < 0 ? "matrix(-1 0 0 1 48 0)" : undefined}>
            <path d="M26 14.5 Q35 9.5 44 13.5 Q45.5 16 43.5 17.5 Q36 20.5 28.5 26 Z" fill="#f3ecdd" {...outline} />
            <path d="M26.5 15 Q35 10.6 43.6 14 Q39 15.6 28 18.4 Z" fill="#25529e" />
            <circle cx="40.2" cy="17.6" r="2.6" fill="#c4282a" {...outline} strokeWidth={0.8} />
            <path d="M26 14.5 Q35 9.5 44 13.5" fill="none" stroke="#15110f" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        ))}
        <ellipse cx="24" cy="20.5" rx="5.6" ry="6.6" fill="#ee7f86" {...outline} />
        <circle cx="24" cy="11.5" r="4.6" fill="#f3ecdd" {...outline} />
        <path d="M19.6 11 Q24 6.2 28.4 11 Q28 7 24 6.9 Q20 7 19.6 11 Z" fill="#15110f" />
        <circle cx="22.2" cy="11.6" r="1.3" fill="#15110f" />
        <circle cx="25.8" cy="11.6" r="1.3" fill="#15110f" />
      </svg>
    );
  }
  if (id === "paperPlane") {
    return (
      <svg className={styles.slotIcon} viewBox="0 0 48 48" aria-hidden="true">
        <path d="M43 6 L4 23.5 L19.5 28.5 Z" fill="#f4f1e9" stroke="#2b2e31" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M43 6 L19.5 28.5 L28.5 42 Z" fill="#d9d4ca" stroke="#2b2e31" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M19.5 28.5 L24 35.2 L17.5 39 Z" fill="#b8b2a6" stroke="#2b2e31" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className={styles.slotIcon} viewBox="0 0 48 48" aria-hidden="true">
      <g transform="rotate(-16 24 24)">
        <rect x="4.5" y="14" width="39" height="20" rx="2.5" fill="#f3e7cf" stroke="#2b2e31" strokeWidth="1.2" />
        <path d="M7 14.6 H15.5 V33.4 H7 A1.9 1.9 0 0 1 5.1 31.5 V16.5 A1.9 1.9 0 0 1 7 14.6 Z" fill="#c8432f" />
        <path d="M15.5 15.5 V32.5" stroke="#2b2e31" strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="2 1.8" />
        <rect x="20" y="19" width="18" height="2.6" rx="1.3" fill="#8f7d5c" />
        <rect x="20" y="24.4" width="12" height="2.6" rx="1.3" fill="#8f7d5c" />
        <rect x="20" y="29" width="15" height="1.6" rx="0.8" fill="#b9a983" />
      </g>
    </svg>
  );
}

/**
 * The hotbar along the bottom of the view, as Roblox's backpack draws it (its BackpackScript): a dark, half
 * see-through square for each tool carried, side by side in the middle, the one held rimmed in Roblox's blue, the
 * key that picks it at its top left, and its name over it while the mouse is on it. A click or a tap on a square
 * takes its tool out, or puts it away. Played with a controller, LB and RB at the ends say which buttons step along
 * it, and the keys are not shown. On a phone it has room for four (PHONE_HOTBAR_SLOTS), narrowing where the screen is
 * narrow to keep clear of the jump button.
 */
function Hotbar({ slots, usingPad, onSelect }: { slots: readonly SlotView[]; usingPad: boolean; onSelect: (slot: number) => void }) {
  return (
    <div className={styles.hotbar} data-sim-ui data-sim-hotbar role="toolbar" aria-label="Backpack">
      {usingPad && (
        <span className={styles.shoulder} aria-hidden="true">
          <Key>LB</Key>
        </span>
      )}
      {slots.map((view, n) => (
        <button
          key={view.tool.id}
          type="button"
          className={styles.slot}
          data-sim-slot={view.tool.id}
          data-held={view.held ? "" : undefined}
          data-beyond-phone={n >= PHONE_HOTBAR_SLOTS ? "" : undefined}
          aria-pressed={view.held}
          aria-label={`${view.tool.name}: ${view.tool.tip}`}
          // The keys stay with the walk: a click must not leave the square holding them, or Space would press it again.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSelect(view.slot)}
          onContextMenu={(event) => event.preventDefault()}
        >
          <ToolIcon id={view.tool.id} />
          {!usingPad && (
            <span className={`${styles.slotKey} ${styles.pointerOnly}`} aria-hidden="true">
              {view.key}
            </span>
          )}
          <span className={styles.slotTip} aria-hidden="true">
            {view.tool.name}
          </span>
        </button>
      ))}
      {usingPad && (
        <span className={styles.shoulder} aria-hidden="true">
          <Key>RB</Key>
        </span>
      )}
    </div>
  );
}

// ----- Talking to someone, as with Roblox's NPC Dialog -------------------------------------------------------

/** What the bubble over someone the walker can talk to shows, for each of Roblox's dialog purposes. */
const MARK_GLYPH = { help: "?", quest: "!", shop: "$" } as const;
/**
 * How tall that bubble is where it stands (m): Roblox's is 2.9 studs, made a little smaller here for the gate's small
 * people. And the least and the most it is drawn on the screen (CSS pixels): far off it can still be seen and
 * clicked, and close up it does not fill the view.
 */
const MARK_SIZE = 0.62;
const MARK_LEAST = 26;
const MARK_MOST = 58;
/** The gap between that bubble and the speaker's own bubbles, which go over it (CSS pixels). */
const MARK_GAP = 4;
/** How far the held mouse moves to point from one of the walker's choices to the next (CSS pixels). */
const CHOICE_TRAVEL = 40;
/** How long one of Roblox's notes about a conversation stays up (ms). */
const TALK_NOTE_TIME = 2000;
/** Roblox's notes, word for word, for what the walk tells of a conversation. */
const TALK_NOTES = {
  tooFarToTalk: "You are too far away to chat!",
  walkedAway: "Chat ended because you walked away",
  noReply: "Chat ended because you didn't reply",
} as const;

/** Whether two looks at a conversation show the same: the same person, choices and goodbye. */
function sameTalk(a: TalkView | null, b: TalkView | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.voice !== b.voice || a.goodbye !== b.goodbye || a.tone !== b.tone) return false;
  if (a.choices === null || b.choices === null) return a.choices === b.choices;
  return a.choices.length === b.choices.length && a.choices.every((choice, n) => choice === b.choices![n]);
}

/**
 * The walker's choices in a conversation, as Roblox's dialog shows them: in a box at the bottom left (at the left
 * on a touch screen), one line each to click or tap, with the goodbye last. A number key says one at once. With the
 * mouse held by the page, or with a controller, the page moves the pointing (`picked`), and a click or A says the
 * one pointed at.
 */
function TalkChoices({
  view,
  picked,
  usingPad,
  onPoint,
  onPick,
}: {
  view: TalkView;
  picked: number | null;
  usingPad: boolean;
  onPoint: (n: number | null) => void;
  onPick: (n: number) => void;
}) {
  const lines = [...(view.choices ?? []), view.goodbye];
  return (
    <div className={styles.talk} data-sim-ui data-sim-talk data-tone={view.tone} role="menu" aria-label="What to say">
      {lines.map((line, n) => (
        <button
          key={n}
          type="button"
          role="menuitem"
          className={styles.talkChoice}
          data-choice={n + 1}
          data-picked={picked === n ? "" : undefined}
          data-goodbye={n === lines.length - 1 ? "" : undefined}
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") onPoint(n);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") onPoint(null);
          }}
          onClick={() => onPick(n)}
        >
          {/* The key that says it; with a controller, A beside the one pointed at, as Roblox shows. */}
          <span className={`${styles.talkKey} ${styles.pointerOnly}`} aria-hidden="true">
            {usingPad ? picked === n && <Key>A</Key> : <Key>{String(n + 1)}</Key>}
          </span>
          <span>{line}</span>
        </button>
      ))}
    </div>
  );
}

// ----- A card (the start card or the pause menu) played with a game controller ---------------------------------

/** Things on a card whose tops (or bottoms) lie within this of each other are on the same row (CSS pixels). */
const SAME_ROW = 8;

/** The card that is up (the avatar editor and the captures' viewer, over the pause menu, count as one), or null. */
function openCard(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>("[data-sim-capture-viewer]") ??
    document.querySelector<HTMLElement>("[data-sim-start], [data-sim-pause], [data-sim-avatar], [data-sim-course-end], [data-sim-game-end]")
  );
}

/** The arrow keys in the avatar editor, which move between its tiles as the D-pad does. */
const ARROW_WAYS: Readonly<Record<string, MenuAction>> = {
  ArrowUp: "menu-up",
  ArrowDown: "menu-down",
  ArrowLeft: "menu-left",
  ArrowRight: "menu-right",
};

/**
 * What a controller can pick on a card: its buttons, links, inputs and folded lists that are shown, and the rows of a
 * leaderboard, which do nothing but are scrolled to as they are picked.
 */
function pickable(card: HTMLElement): HTMLElement[] {
  return [...card.querySelectorAll<HTMLElement>("button, a[href], input, summary, [data-sim-board-row]")].filter(
    (item) => !(item as HTMLButtonElement).disabled && item.getClientRects().length > 0,
  );
}

/** What is picked on the card, if anything is. */
function picked(card: HTMLElement): HTMLElement | null {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && card.contains(focused) && pickable(card).includes(focused) ? focused : null;
}

/** True for a field that is typed in. */
const isTextField = (item: unknown): item is HTMLInputElement => item instanceof HTMLInputElement && item.type === "text";

/** Presses what is picked with a controller, which cannot type: in a field it is the Enter that takes what is there. */
function press(item: HTMLElement | null | undefined): void {
  if (isTextField(item)) item.form?.requestSubmit();
  else item?.click();
}

/** Moves a slider by `steps` of its own steps, telling the page as a hand on it would. */
function nudgeSlider(slider: HTMLInputElement, steps: number): void {
  const step = Number(slider.step) || 1;
  const value = Math.min(Number(slider.max), Math.max(Number(slider.min), Math.round(Number(slider.value) / step + steps) * step));
  // React keeps its own note of an input's value: set it past React, as the browser would, and say so as a hand would.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(slider, String(Number(value.toFixed(6))));
  slider.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The D-pad or the left stick on a card, as on a console: up and down go to the nearest thing on the row above or
 * below, left and right to the next thing along the row, and left and right on a slider move the slider. With
 * nothing picked, the first thing on the card is.
 */
function moveOnCard(card: HTMLElement, action: MenuAction): void {
  const items = pickable(card);
  const from = picked(card);
  if (!from) {
    items[0]?.focus();
    return;
  }
  const sideways = action === "menu-left" || action === "menu-right";
  if (sideways && from instanceof HTMLInputElement && from.type === "range") {
    nudgeSlider(from, action === "menu-right" ? 1 : -1);
    return;
  }
  const a = from.getBoundingClientRect();
  const ways: { item: HTMLElement; ahead: number; aside: number }[] = [];
  for (const item of items) {
    if (item === from) continue;
    const b = item.getBoundingClientRect();
    // How far on it lies the way asked (the gap between the two), and how far off to the side.
    let ahead: number;
    let aside = 0;
    if (sideways) {
      ahead = action === "menu-right" ? b.left - a.right : a.left - b.right;
      // Along a row only: the two must share some height.
      if (b.bottom <= a.top || b.top >= a.bottom) continue;
    } else {
      ahead = action === "menu-down" ? b.top - a.bottom : a.top - b.bottom;
      aside = Math.max(0, a.left - b.right, b.left - a.right) + Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2) * 0.01;
    }
    if (ahead >= -2) ways.push({ item, ahead, aside });
  }
  // The next row (or the next thing along the row) first, then whatever on it lies nearest across.
  const next = Math.min(...ways.map((way) => way.ahead));
  let best: (typeof ways)[number] | null = null;
  for (const way of ways) if (way.ahead <= next + SAME_ROW && (best === null || way.aside < best.aside)) best = way;
  best?.item.focus();
}

/** A button a finger holds in the air for faster or slower, as Shift and Space are held on a keyboard. */
function SpeedButton({ which, controls, children }: { which: "faster" | "slower"; controls: Controls; children: string }) {
  const letGo = () => controls.setSpeedButton(which, false);
  return (
    <button
      type="button"
      className={styles.round}
      data-sim-speed={which}
      onPointerDown={(event) => {
        // The finger stays the button's wherever it slides to, so that letting go is always heard.
        event.currentTarget.setPointerCapture(event.pointerId);
        controls.setSpeedButton(which, true);
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </button>
  );
}

/**
 * The controls while flying. Where a finger is the pointer there are no keys, so the list says what a finger does
 * instead. `paused`: the list is on the pause menu, which itself holds what "Also" would point to.
 */
function ControlsList({ hovers, paused = false, contest = null }: { hovers: boolean; paused?: boolean; contest?: "course" | "run" | null }) {
  return (
    <>
      <dl className={`${styles.controls} ${styles.pointerOnly}`}>
        <dt>Steer</dt>
        <dd>
          <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key> or the arrow keys
        </dd>
        <dt>Look around</dt>
        <dd>Hold the left mouse button and move the mouse. Let go and the view swings back.</dd>
        <dt>Faster</dt>
        <dd>
          <Key>Shift</Key>
        </dd>
        <dt>Slower</dt>
        <dd>
          <Key>Space</Key>
          {hovers && ", all the way down to a hover"}
        </dd>
        {hovers && (
          <>
            <dt>Slide</dt>
            <dd>
              <Key>Q</Key> <Key>E</Key> while hovering
            </dd>
          </>
        )}
        <dt>Vehicle</dt>
        <dd>
          <Key>V</Key> switches between the plane, the magic carpet and the dragon
        </dd>
        <dt>Capture</dt>
        <dd>
          <Key>C</Key> takes a screenshot of the view, kept in Captures on the pause menu
        </dd>
        <dt>Also</dt>
        <dd>
          <Key>Esc</Key> pause, <Key>R</Key> {contest ? `restart the ${contest}` : "start again"}, {!contest && <><Key>T</Key> tuning, </>}<Key>M</Key> mute
        </dd>
      </dl>
      <dl className={`${styles.controls} ${styles.touchOnly}`}>
        <dt>Steer</dt>
        <dd>Drag a finger anywhere on the screen.</dd>
        <dt>Speed</dt>
        <dd>Hold Faster or Slower, at the bottom right{hovers && ". Slower comes all the way down to a hover"}.</dd>
        <dt>Capture</dt>
        <dd>The camera at the right of the screen takes a screenshot, kept in Captures on the pause menu.</dd>
        {!paused && (
          <>
            <dt>Also</dt>
            <dd>Pause, at the top of the screen, has the magic carpet and the dragon, and a fresh start.</dd>
          </>
        )}
      </dl>
    </>
  );
}

/**
 * The cursor Roblox's Shift Lock puts in the middle of the view (its MouseLockedCursor, 32 pixels across): a white
 * ring with four short ticks pointing out from it, edged in black so that it shows on sky and stone alike.
 */
function ShiftLockCursor() {
  const ticks = "M16 1.5v4.2M16 26.3v4.2M1.5 16h4.2M26.3 16h4.2";
  return (
    <svg viewBox="0 0 32 32" width="32" height="32">
      <g fill="none" stroke="rgba(0, 0, 0, 0.55)" strokeWidth="4.4" strokeLinecap="round">
        <circle cx="16" cy="16" r="9.6" />
        <path d={ticks} />
      </g>
      <g fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
        <circle cx="16" cy="16" r="9.6" />
        <path d={ticks} />
      </g>
    </svg>
  );
}

/**
 * The marker Roblox's Click to Move puts over where the walker is being led, and over where a click had no way to
 * (its waypoint.png, 263 by 311 pixels, drawn on a billboard 42 by 50): a round-headed pin, pale grey shading to
 * white toward the top left of its head and seven tenths opaque, in a soft dark shadow that is not under it.
 */
function WaypointPin() {
  const pin = "M131 286L53.8 196.6A102 102 0 1 1 208.2 196.6Z";
  return (
    <svg viewBox="0 0 263 311" width="42" height="50">
      <defs>
        <radialGradient id="sim-way-pin-fill" gradientUnits="userSpaceOnUse" cx="131" cy="92" r="180">
          <stop offset="0" stopColor="#fefefe" />
          <stop offset="0.33" stopColor="#e8e8e8" />
          <stop offset="0.5" stopColor="#e1e1e1" />
          <stop offset="0.6" stopColor="#d3d3d3" />
          <stop offset="0.88" stopColor="#c0c0c0" />
          <stop offset="1" stopColor="#bdbdbd" />
        </radialGradient>
        <filter id="sim-way-pin-blur" x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="11" />
        </filter>
        <mask id="sim-way-pin-out" maskUnits="userSpaceOnUse" x="0" y="0" width="263" height="311">
          <rect width="263" height="311" fill="#fff" />
          <path d={pin} fill="#000" />
        </mask>
      </defs>
      <g mask="url(#sim-way-pin-out)">
        <path d={pin} fill="#000" fillOpacity="0.45" filter="url(#sim-way-pin-blur)" />
      </g>
      <path d={pin} fill="url(#sim-way-pin-fill)" fillOpacity="0.7" />
    </svg>
  );
}

/**
 * The controls on foot, which are Roblox's, for keys and for a finger as in ControlsList. `shiftLock`: Roblox's Shift
 * Lock Switch is on, so Shift is Shift Lock's rather than a run's. `clickToMove`: Roblox's Click to Move is on (Tap to
 * Move on a touch screen), so a right click or a tap walks there, the mouse is not held, and there is no Shift Lock.
 * `seats`: the walk has seats to sit on.
 */
function WalkControlsList({
  paused = false,
  shiftLock = false,
  clickToMove = false,
  seats = false,
}: {
  paused?: boolean;
  shiftLock?: boolean;
  clickToMove?: boolean;
  seats?: boolean;
}) {
  return (
    <>
      <dl className={`${styles.controls} ${styles.pointerOnly}`}>
        <dt>Move</dt>
        {clickToMove ? (
          <dd>
            Right-click where to go (Control and a click on a Mac): dots show the way. <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key> still walk.
          </dd>
        ) : (
          <dd>
            <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key>, the way the view looks
          </dd>
        )}
        <dt>Look around</dt>
        {clickToMove ? (
          <dd>Drag with a mouse button held.</dd>
        ) : (
          <dd>
            Move the mouse. <Key>Esc</Key> gives it back.
          </dd>
        )}
        <dt>Zoom</dt>
        <dd>Scroll. All the way in is first person.</dd>
        <dt>Jump</dt>
        <dd>
          <Key>Space</Key>
        </dd>
        {shiftLock && !clickToMove ? (
          <>
            <dt>Shift Lock</dt>
            <dd>
              <Key>Shift</Key>: you face the way the view looks, which is over your shoulder
            </dd>
          </>
        ) : (
          <>
            <dt>Run</dt>
            <dd>
              <Key>Shift</Key>
            </dd>
          </>
        )}
        {seats && (
          <>
            <dt>Sit</dt>
            <dd>
              Walk into a seat, or jump onto one. <Key>Space</Key> gets you up.
            </dd>
          </>
        )}
        <dt>Use</dt>
        <dd>
          <Key>E</Key>, at the ticket booth and at the plane, or a click with nothing in hand
        </dd>
        <dt>Tools</dt>
        <dd>
          <Key>1</Key> takes out the paper plane and a click throws it; <Key>2</Key> the kite, which the breeze takes up,
          and a click tugs its line; <Key>3</Key> the ticket, once you have it. The same key puts it away.
        </dd>
        <dt>Chat</dt>
        <dd>
          <Key>/</Key>, type, then <Key>Enter</Key>. People near you may answer a hello.
        </dd>
        <dt>Emotes</dt>
        <dd>
          <Key>.</Key> for the wheel, then a number or a click; or in the chat, {EMOTES.map((emote) => `/e\u00a0${emote}`).join(", ")}
        </dd>
        <dt>Capture</dt>
        <dd>
          <Key>C</Key> takes a screenshot of the view, kept in Captures on the pause menu
        </dd>
        <dt>Also</dt>
        <dd>
          <Key>Esc</Key> pause, <Key>R</Key> respawn, back at the start, <Key>M</Key> mute
        </dd>
      </dl>
      <dl className={`${styles.controls} ${styles.touchOnly}`}>
        <dt>Move</dt>
        <dd>{clickToMove ? "Tap where to go: dots show the way." : "Drag a thumb on the lower left of the screen. All the way out runs."}</dd>
        <dt>Look around</dt>
        <dd>{clickToMove ? "Drag anywhere." : "Drag anywhere else."}</dd>
        <dt>Zoom</dt>
        <dd>Pinch. All the way in is first person.</dd>
        <dt>Jump</dt>
        <dd>The button at the bottom right.</dd>
        {seats && (
          <>
            <dt>Sit</dt>
            <dd>Walk into a seat, or jump onto one. The jump button gets you up.</dd>
          </>
        )}
        <dt>Use</dt>
        <dd>Tap the button that appears at the ticket booth and at the plane.</dd>
        <dt>Tools</dt>
        <dd>
          {clickToMove
            ? "Tap the paper plane at the bottom of the screen, then tap with two fingers where to throw it; or the kite, then tap with two fingers to tug its line. Tap it again to put it away."
            : "Tap the paper plane at the bottom of the screen, then tap where to throw it; or the kite, then tap the view to tug its line. Tap it again to put it away."}
        </dd>
        <dt>Chat</dt>
        <dd>Chat, at the top of the screen. People near you may answer a hello.</dd>
        <dt>Emotes</dt>
        <dd>Emotes, at the top of the screen: tap one to play it.</dd>
        <dt>Capture</dt>
        <dd>The camera at the right of the screen takes a screenshot, kept in Captures on the pause menu.</dd>
        {!paused && (
          <>
            <dt>Also</dt>
            <dd>Pause, at the top of the screen, has Respawn, which takes you back to the start.</dd>
          </>
        )}
      </dl>
    </>
  );
}

/**
 * The controls on a game controller, which replace the lists for keys and for a finger while one is being played
 * with: on foot Roblox's, in the air ours. Buttons are named as on an Xbox controller, as Roblox names them.
 */
function PadControlsList({ walking, hovers, seats = false }: { walking: boolean; hovers: boolean; seats?: boolean }) {
  if (walking) {
    return (
      <dl className={styles.controls} data-sim-pad-controls>
        <dt>Move</dt>
        <dd>The left stick</dd>
        <dt>Look around</dt>
        <dd>The right stick</dd>
        <dt>Zoom</dt>
        <dd>
          Press the right stick in: to first person, then far, then near
        </dd>
        <dt>Jump</dt>
        <dd>
          <Key>A</Key>
        </dd>
        <dt>Run</dt>
        <dd>
          Hold <Key>L2</Key>, or <Key>R2</Key> with nothing in hand
        </dd>
        {seats && (
          <>
            <dt>Sit</dt>
            <dd>
              Walk into a seat, or jump onto one. <Key>A</Key> gets you up.
            </dd>
          </>
        )}
        <dt>Use</dt>
        <dd>
          <Key>X</Key>, at the ticket booth and at the plane
        </dd>
        <dt>Tools</dt>
        <dd>
          <Key>LB</Key> <Key>RB</Key> take out the paper plane, the kite or the ticket, and past the end put it away; <Key>R2</Key>{" "}
          throws the plane or tugs the kite's line
        </dd>
        <dt>Emotes</dt>
        <dd>
          <Key>Y</Key> for the wheel: point with the left stick, <Key>A</Key> plays
        </dd>
        <dt>Also</dt>
        <dd>
          <Key>Start</Key> pause, <Key>Back</Key> respawn, back at the start
        </dd>
        <dt>Menus</dt>
        <dd>
          The D-pad picks, <Key>A</Key> presses, <Key>B</Key> goes back
        </dd>
      </dl>
    );
  }
  return (
    <dl className={styles.controls} data-sim-pad-controls>
      <dt>Steer</dt>
      <dd>The left stick</dd>
      <dt>Look around</dt>
      <dd>The right stick. Let go and the view swings back.</dd>
      <dt>Faster</dt>
      <dd>
        <Key>R2</Key>
      </dd>
      <dt>Slower</dt>
      <dd>
        <Key>L2</Key>
        {hovers && ", all the way down to a hover"}
      </dd>
      {hovers && (
        <>
          <dt>Slide</dt>
          <dd>
            <Key>L1</Key> <Key>R1</Key> while hovering
          </dd>
        </>
      )}
      <dt>Vehicle</dt>
      <dd>
        <Key>Y</Key> switches between the plane, the magic carpet and the dragon
      </dd>
      <dt>Also</dt>
      <dd>
        <Key>Start</Key> pause, <Key>Back</Key> start again
      </dd>
      <dt>Menus</dt>
      <dd>
        The D-pad picks, <Key>A</Key> presses, <Key>B</Key> goes back
      </dd>
    </dl>
  );
}

/**
 * Where the ticket booth lies from where the walk starts, in words for the start card: on a narrow screen such as
 * a phone held upright the booth can be out of the first view, and a walker who misses it climbs to the plane for
 * nothing.
 */
function boothSide(walk: WalkToPlane): string {
  const acrossX = walk.ticket.position[0] - walk.start.position[0];
  const acrossZ = walk.ticket.position[2] - walk.start.position[2];
  // A walker with heading h faces (-sin h, -cos h), and their right hand points along (cos h, -sin h).
  const sin = Math.sin(walk.start.heading);
  const cos = Math.cos(walk.start.heading);
  const angle = (Math.atan2(acrossX * cos - acrossZ * sin, -acrossX * sin - acrossZ * cos) * 180) / Math.PI;
  if (Math.abs(angle) < 15) return "ahead of you";
  if (Math.abs(angle) > 150) return "behind you";
  return angle > 0 ? "on your right" : "on your left";
}

/** What the note at the bottom of the view says at the plane without a ticket. */
const NEED_TICKET = "You need a ticket to board. The booth is down on the plaza.";

/** What a screen reader says there is to do where the walker stands, the talk prompt naming whom to, where the world says. */
function saidPrompt(prompt: "ticket" | "board" | "incense" | "pet" | "talk", name: string | null): string {
  if (prompt === "ticket") return "Take a ticket";
  if (prompt === "board") return "Board the plane";
  if (prompt === "incense") return "Offer incense at the burner";
  if (prompt === "pet") return "Pet the cat";
  return name ? `Talk to ${name}` : "Talk";
}

/**
 * The prompts drawn in the world, as Roblox's ProximityPrompt: what each does (its ActionText) and to what (its
 * ObjectText), what a screen reader calls its button, and whether its key is held down rather than pressed (its
 * HoldDuration, sim/walk/hold.ts).
 */
type WorldPrompt = "ticket" | "board" | "incense" | "pet";
const PROXIMITY: Record<WorldPrompt, { action: string; object: string; label: string; held: boolean }> = {
  ticket: { action: "Take", object: "Ticket", label: "Take Ticket", held: false },
  board: { action: "Board", object: "Plane", label: "Board Plane", held: false },
  incense: { action: "Offer incense", object: "Incense burner", label: "Offer incense at the burner", held: true },
  pet: { action: "Pet", object: "Cat", label: "Pet the cat", held: false },
};
const WORLD_PROMPTS: readonly string[] = Object.keys(PROXIMITY);
const isWorldPrompt = (prompt: WalkPrompt | null): prompt is WorldPrompt => prompt !== null && WORLD_PROMPTS.includes(prompt);

/** Roblox's picture for a tap on a ProximityPrompt (its TouchTapIcon): a finger pressing down, with a ring where it touches. */
function TapIcon() {
  return (
    <svg className={styles.proximityTap} viewBox="0 0 25 31" aria-hidden="true">
      <circle cx="10" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" opacity="0.7" />
      <path
        d="M8.2 8.6a1.8 1.8 0 0 1 3.6 0v6.6l5.6 1.2c1.5.3 2.4 1.7 2.1 3.2l-1.3 6.3a3 3 0 0 1-3 2.4h-4.6a3 3 0 0 1-2.4-1.2l-4.1-5.5a1.7 1.7 0 0 1 2.6-2.2l1.5 1.6z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * The prompt to take the ticket, to board, to offer incense or to pet the cat, as Roblox's ProximityPrompt draws one by default
 * (CoreScripts' ProximityPrompt.lua): drawn over the world where the thing is and over everything in front of it, a
 * dark box 72 pixels tall with rounded corners, its key at the left in a dark circle (E in a key's outline, X on a
 * controller, Roblox's tap picture on a touch screen), and to its right what it acts on in small grey letters over
 * what it does. It is pressed with the mouse or a finger as well, which acts at once as Roblox's does, on the press;
 * a prompt whose key is held (`held`) is held there too, and has the ring round its key that fills as it is held,
 * which the page's frame draws (`data-sim-ring`). The frame places it and shows it (`data-on`, and `inert` while it
 * is not shown), fading as Roblox's does, and says how far a hold has got (`data-hold`). Pressed from the keys (Enter
 * or Space with the focus on it) or by a screen reader, where nothing is held down, it acts at once (`onUse` with
 * `instant`).
 */
function ProximityPrompt({
  kind,
  usingPad,
  onUse,
  onHold,
  promptRef,
}: {
  kind: WorldPrompt;
  usingPad: boolean;
  onUse: (instant: boolean) => void;
  onHold: (held: boolean) => void;
  promptRef: RefObject<HTMLButtonElement | null>;
}) {
  const words = PROXIMITY[kind];
  const letGo = () => onHold(false);
  return (
    <button
      ref={promptRef}
      type="button"
      className={styles.proximity}
      data-sim-ui
      data-sim-proximity={kind}
      data-on="false"
      data-hold="idle"
      inert
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        try {
          // So that letting go is heard wherever the pointer has got to.
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Not every pointer can be captured; letting go over the prompt is heard all the same.
        }
        onHold(true);
        onUse(false);
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
      onClick={(event) => {
        // A press with the mouse or a finger has acted already; one from the keys or a screen reader has not.
        if (event.detail === 0) onUse(true);
      }}
      aria-label={words.label}
    >
      <span className={styles.proximityInput} aria-hidden="true">
        <span className={styles.proximityRound} />
        {words.held && (
          <svg className={styles.proximityRing} viewBox="0 0 58 58">
            <circle cx="29" cy="29" r="26.5" pathLength={1} strokeDasharray="0 1" transform="rotate(-90 29 29)" data-sim-ring />
          </svg>
        )}
        <span className={`${styles.proximityKey} ${styles.pointerOnly}`} data-pad={usingPad ? "" : undefined}>
          {usingPad ? "X" : "E"}
        </span>
        <span className={`${styles.proximityTouch} ${styles.touchOnly}`}>
          <TapIcon />
        </span>
      </span>
      <span className={styles.proximityText} aria-hidden="true">
        <span className={styles.proximityObject}>{words.object}</span>
        <span className={styles.proximityAction}>{words.action}</span>
      </span>
    </button>
  );
}

/**
 * Everything drawn over the view: the start card, the walk's prompts and
 * ticket, speed and height while flying, the pause menu and the tuning panel.
 * The numbers that change every frame are written straight into the page, so
 * React only renders when a panel opens or closes or the walk moves on.
 */
/** Seconds as minutes and seconds, such as 2:07. */
function clockTime(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export default function FlightHud({
  sim,
  flight,
  walk,
  host,
}: {
  sim: Sim;
  flight: FlightSession;
  /** The walk to the plane, where the visit starts on foot. */
  walk: WalkSession | null;
  host: HTMLElement;
}) {
  const [phase, setPhase] = useState<Phase>("start");
  // Where the visit has got to: on foot, boarding, or in the air (always that without a walk).
  const [stage, setStage] = useState<WalkStage>(walk ? "walking" : "flying");
  const [prompt, setPrompt] = useState<WalkPrompt | null>(null);
  const [ticket, setTicket] = useState(false);
  // The walker in pieces after R or Respawn, until they come back at the start (WalkSession.respawn); and Roblox's
  // question before a respawn from the pause menu, up in place of the menu.
  const [fallen, setFallen] = useState(false);
  const [respawnAsked, setRespawnAsked] = useState(false);
  const [options, setOptions] = useState(() => shownOptions(flight));
  const [tuningOpen, setTuningOpen] = useState(false);
  const [hintsShown, setHintsShown] = useState(false);
  const [vehicleShown, setVehicleShown] = useState(0);
  // On foot the mouse looks around once the page holds it. Until the browser lets it, a note says how to get there.
  const [mouseWanted, setMouseWanted] = useState(false);
  // Played with a game controller: the cards, hints and prompt name its buttons instead of keys.
  const [usingPad, setUsingPad] = useState(() => flight.controls.usingPad);
  // Typing in the chat on foot, as in Roblox: "/" or the Chat button opens the bar, Enter sends, Esc closes it.
  const [chatting, setChatting] = useState(false);
  // A note under the chat bar, as for an emote there is none of.
  const [chatNote, setChatNote] = useState<string | null>(null);
  // Roblox's emote wheel on foot: "." (Y on a controller, or the Emotes button) opens it, and a pick plays the
  // emote and closes it. `wheelSlot` is the slot pointed at.
  const [wheelOpen, setWheelOpen] = useState(false);
  const [wheelSlot, setWheelSlot] = useState<number | null>(null);
  const wheelOpenRef = useRef(false);
  const wheelSlotRef = useRef<number | null>(null);
  const wheelClosedAt = useRef(-Infinity);
  const wheelRef = useRef<SVGSVGElement>(null);
  const wheelDotRef = useRef<SVGCircleElement>(null);
  // Sound is on but waits for a click or a key press, as after starting with a controller, whose buttons do not count.
  const [soundLocked, setSoundLocked] = useState(false);
  // A conversation with someone on the walk, as with Roblox's NPC Dialog: what shows of it, which of the walker's
  // choices is pointed at, whom the prompt to talk names, and a note of Roblox's about it, as when the walker walks off.
  const [talk, setTalk] = useState<TalkView | null>(null);
  // Badges just won, each announced at the bottom right for a while as Roblox does (MOST_TOASTS at once), and
  // captures just taken, which say so there too.
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextToast = useRef(0);
  // Roblox's Captures: those kept, newest first; how many have been taken here (each flashes the view); whether one
  // is being taken; and on the pause menu, whether their gallery is open and which one the viewer shows, if it is up.
  const { captures, add: keepCapture, remove: dropCapture } = useCaptures(sim.world.id);
  const [shutter, setShutter] = useState(0);
  const capturingRef = useRef(false);
  const [capturesOpen, setCapturesOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const viewingRef = useRef<number | null>(null);
  viewingRef.current = viewing;
  // The hunt for red envelopes on foot (sim/walk/envelopes.ts): how many are found of how many are hidden, and the
  // card with the blessing in the one just found, up for a few seconds.
  const [hunt, setHunt] = useState(() => walk?.envelopeCount() ?? null);
  const [foundCard, setFoundCard] = useState<{ key: number; find: EnvelopeFind } | null>(null);
  const [talkPicked, setTalkPicked] = useState<number | null>(null);
  const [promptWith, setPromptWith] = useState<string | null>(null);
  // The last prompt drawn in the world (Roblox's ProximityPrompt), kept while it fades out; the frame places and shows it.
  const [worldPrompt, setWorldPrompt] = useState<WorldPrompt | null>(null);
  const proximityRef = useRef<HTMLButtonElement>(null);
  const [talkNote, setTalkNote] = useState<{ text: string; at: number } | null>(null);
  // The backpack's hotbar on foot, as Roblox's: the tools carried and which is held; for a moment after one is taken
  // out, a line that says what doing something with it takes; and while the paper plane is held with the mouse
  // looking around, a ring in the middle of the view where a click throws it.
  const [slots, setSlots] = useState<SlotView[]>(() => walk?.backpackView() ?? []);
  const [toolNote, setToolNote] = useState<{ id: ToolId; at: number } | null>(null);
  // For a moment after the walker sits down on a seat, a line that says how to get up: when they sat, or null.
  const [seatNote, setSeatNote] = useState<number | null>(null);
  // Red light, green light (sim/walk/redLight.ts): the light while a round is on, and how the last round ended.
  const [gameLight, setGameLight] = useState<WalkReadout["game"]>(null);
  const [gameEnd, setGameEnd] = useState<{ kind: "caught" | "won"; key: number; time: number } | null>(null);
  // The red envelope run in the air: how many envelopes the world hangs (0 for no run), where the run stands, the
  // best on record, and how the last one went. What changes every frame is written straight to the page.
  const [runTotal, setRunTotal] = useState(0);
  const [runState, setRunState] = useState<RunReadout["state"]>("waiting");
  const [runBest, setRunBest] = useState(0);
  const [runEnd, setRunEnd] = useState<({ key: number } & NonNullable<RunReadout["result"]>) | null>(null);
  const [runGain, setRunGain] = useState<{ key: number; seconds: number } | null>(null);
  // The course being flown (sim/flight/course.ts), with a number that is new each time one is begun, and how it went
  // once it is finished.
  const [onCourse, setOnCourse] = useState<{ course: Course; key: number } | null>(null);
  // The start card lists the courses in place of the controls.
  // To a pilot with no medals the start card offers flight school first.
  const [newcomer] = useState(noMedals);
  // A day's challenge was to begin again after its day: said for a while, by a number that is new each time.
  const [closed, setClosed] = useState(0);
  useEffect(() => {
    if (closed === 0) return;
    const timer = window.setTimeout(() => setClosed(0), CLOSED_TIME);
    return () => window.clearTimeout(timer);
  }, [closed]);
  const [listing, setListing] = useState(false);
  const listingRef = useRef(false);
  listingRef.current = listing;
  const [courseEnd, setCourseEnd] = useState<CourseFinish | null>(null);
  /** Whether the card that ends the game is to come before the card of the run that did. */
  const [finale, setFinale] = useState(false);
  // The score run being flown (sim/flight/closeCall.ts), by a number that is new each time one is begun, or 0; and how
  // it went once its time is up.
  const [scoring, setScoring] = useState(0);
  const [scoreEnd, setScoreEnd] = useState<ScoreResult | null>(null);
  // The badges of a level without a walk, whose session keeps them otherwise.
  const [ownBadges] = useState(() => (walk ? null : new Badges({ load: () => kept(BADGES_KEY), save: (text) => void keep(BADGES_KEY, text) })));
  // The best just flown, on its way to the leaderboard.
  const postingRef = useRef<Promise<Posted> | null>(null);
  // Who is flying, asked for on the start card the first time.
  const naming = useNaming();
  const { settle: settleName, cancel: keepName, field: nameField } = naming;
  const runMarkRef = useRef<HTMLDivElement>(null);
  const runMarkAwayRef = useRef<HTMLSpanElement>(null);
  const runFoundRef = useRef<HTMLSpanElement>(null);
  const runClockRef = useRef<HTMLSpanElement>(null);
  const runArrowRef = useRef<HTMLSpanElement>(null);
  const runAwayRef = useRef<HTMLSpanElement>(null);
  const heldRef = useRef<ToolId | null>(null);
  const aimRef = useRef<HTMLDivElement>(null);
  const lockRef = useRef<HTMLDivElement>(null);
  // Roblox's Click to Move marks where the walker is being led with a pin that bobs over the spot, and where a click
  // had no way to with one that shakes, drawn over everything as Roblox's billboards are (WalkReadout.wayMark).
  const wayMarkRef = useRef<HTMLDivElement>(null);
  const talkRef = useRef<TalkView | null>(null);
  const talkPickedRef = useRef<number | null>(null);
  /** What the held mouse and a controller point into while the walker's choices are up, kept for when the emote wheel closes over them. */
  const talkMenuRef = useRef<PointingMenu | null>(null);
  const talkClosedAt = useRef(-Infinity);
  const usingPadRef = useRef(usingPad);
  const phaseRef = useRef<Phase>("start");
  const respawnAskedRef = useRef(false);
  respawnAskedRef.current = respawnAsked;
  const stageRef = useRef<WalkStage>(stage);
  const chattingRef = useRef(false);
  const chatClosedAt = useRef(-Infinity);
  const chatRef = useRef<HTMLInputElement>(null);

  const flashRef = useRef<HTMLDivElement>(null);
  const bubblesRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const stickRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const altitudeRef = useRef<HTMLSpanElement>(null);

  const flying = stage === "flying";
  /** The level this world is, if it is one of the game's. */
  const level = LEVELS.find(({ id }) => id === sim.world.id);
  const lesson = onCourse && SCHOOL.find(({ course }) => course === onCourse.course);

  /** Flying, and neither on a course nor on a score run. */
  const free = flying && !onCourse && scoring === 0;

  const go = useCallback(
    (next: Phase) => {
      if (phaseRef.current === next) return;
      // The visit starts once the pilot has a name; what was being typed on the pause menu is left.
      if (next === "running") {
        if (phaseRef.current !== "start") keepName();
        else if (!settleName()) return;
      }
      phaseRef.current = next;
      setRespawnAsked(false);
      viewingRef.current = null;
      setViewing(null);
      // The world goes on behind the start card and the avatar editor (the walker stands still there), and stops
      // behind the pause menu and the card at the end of a course.
      // Roblox's menu opening ends a Click to Move path (MenuOpened, CleanupPath): so does pausing.
      if (next === "paused") {
        sim.pause();
        walk?.stopWay();
      } else if (next === "finished") sim.pause();
      else sim.resume();
      flight.controls.setActive(next === "running");
      if (next === "running") {
        // On foot the page takes hold of the mouse here (setActive), and the sound starts, which a browser only
        // allows from a click or a key press.
        flight.sound.unlock();
        flight.sound.setPaused(false);
      } else {
        flight.controls.releaseAll();
        flight.sound.setPaused(true);
      }
      setPhase(next);
    },
    [sim, flight, walk, settleName, keepName],
  );

  /** Begins a course, from a card. On foot the walk to the plane is skipped. */
  const startCourse = useCallback(
    (course: string | Course) => {
      if (phaseRef.current === "start" && !settleName()) return;
      if (flight.startCourse(course)) go("running");
    },
    [flight, go, settleName],
  );

  const startLesson = useCallback(({ course }: Lesson) => startCourse(course), [startCourse]);

  const freeFlight = useCallback(() => {
    flight.leaveCourse();
    go("running");
  }, [flight, go]);

  // Runs the leaderboard could not be given on an earlier visit go now.
  useEffect(() => void sendWaiting(flight.contests).then(settleDailies), [flight]);

  /** Begins the level's score run, from a card. */
  const startScore = useCallback(() => {
    if (phaseRef.current === "start" && !settleName()) return;
    if (flight.startScore()) go("running");
  }, [flight, go, settleName]);

  const endScore = useCallback(
    (result: ScoreResult) => {
      setScoreEnd(result);
      go("finished");
    },
    [go],
  );

  /** Gives a badge for what is done in the air. True if it is won now. */
  const award = useCallback(
    (id: BadgeId) => {
      if (walk) return walk.award(id);
      if (!ownBadges?.award(id)) return false;
      const badge = BADGES.find((each) => each.id === id)!;
      setToasts((up) => [...up.slice(-(MOST_TOASTS - 1)), { key: nextToast.current++, badge }]);
      return true;
    },
    [walk, ownBadges],
  );

  /** Every relic here found wins its badge: now, or on an earlier visit that ended before it was given. */
  const awardRelics = useCallback(() => {
    const relics = flight.relicReadout();
    if (relics && relics.found === relics.total) award(relics.set.badge);
  }, [flight, award]);

  const endCourse = useCallback(
    (finish: CourseFinish) => {
      setCourseEnd(finish);
      go("finished");
    },
    [go],
  );

  // The courses come up on the start card with the first thing to fly picked.
  useEffect(() => {
    if (listing) document.querySelector<HTMLElement>("[data-sim-start] [data-sim-close-call-fly], [data-sim-start] [data-sim-course]")?.focus({ preventScroll: true });
  }, [listing]);

  // The start card's button has the keys from the first (or the field for a new pilot's name, where there is a keyboard
  // to type it with: a phone would bring its own up over the card), as autoFocus would give it, but without scrolling a card
  // taller than the window (on a phone) down to it: the card opens at its top, with its title and what the visit is.
  const startRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase !== "start") return;
    const typing = nameField.current !== null && !usingPadRef.current && window.matchMedia("(hover: hover)").matches;
    (typing ? nameField : startRef).current?.focus({ preventScroll: true });
  }, [phase, nameField]);

  // A new pilot who types with nothing picked is typing their name. Heard before the controls, for which P is a pause.
  useEffect(() => {
    if (phase !== "start" || !naming.asking || listing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1 || event.key === " " || isTextField(event.target)) return;
      nameField.current?.focus();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase, naming.asking, listing, nameField]);

  // The avatar editor: what the walker wears, the card it was opened from (to go back to), and the panel itself,
  // whose room the walker is kept out of.
  const [avatar, setAvatar] = useState<Avatar | null>(() => (walk ? { ...walk.avatar } : null));
  const dressFromRef = useRef<"start" | "paused">("start");
  const avatarRef = useRef<HTMLElement>(null);

  const openAvatar = useCallback(() => {
    const from = phaseRef.current;
    if (!walk || stageRef.current !== "walking" || (from !== "start" && from !== "paused")) return;
    dressFromRef.current = from;
    setAvatar({ ...walk.avatar });
    go("dressing");
  }, [walk, go]);

  const closeAvatar = useCallback(() => {
    if (phaseRef.current !== "dressing") return;
    walk?.dress(null);
    go(dressFromRef.current);
  }, [walk, go]);

  const wear = useCallback(
    (next: Avatar) => {
      if (!walk) return;
      walk.setAvatar(next);
      setAvatar({ ...walk.avatar });
    },
    [walk],
  );

  /** Opens the chat bar and puts the keys on it: the walker stops where they are while their player types. */
  const openChat = useCallback(() => {
    const input = chatRef.current;
    if (!input || !walk || chattingRef.current || phaseRef.current !== "running" || stageRef.current !== "walking") return;
    if (wheelOpenRef.current) {
      wheelOpenRef.current = false;
      flight.controls.setMenu(null);
      setWheelOpen(false);
    }
    input.value = "";
    flight.controls.releaseAll();
    chattingRef.current = true;
    setChatting(true);
    // At once, within the key press or tap that asked for it, so that a phone brings up its keyboard.
    input.focus();
  }, [flight, walk]);

  /** Closes the chat bar, saying what was typed if `send`. `escaped`: closed by Esc, which may also have taken the mouse back. */
  const closeChat = useCallback(
    (send: boolean, escaped = false) => {
      if (!chattingRef.current) return;
      chattingRef.current = false;
      if (escaped) chatClosedAt.current = performance.now();
      setChatting(false);
      const input = chatRef.current;
      if (!input) return;
      const said = send ? walk?.say(input.value) : null;
      if (said && "unknown" in said) {
        const asked = said.unknown ? `There is no emote called \u201c${said.unknown}\u201d.` : "Which emote?";
        // A no-break space in each, so that no line ends between "/e" and its name.
        setChatNote(`${asked} Try ${EMOTES.map((emote) => `/e\u00a0${emote}`).join(", ")}.`);
      }
      input.value = "";
      input.blur();
    },
    [walk],
  );

  /** Says which slot of the emote wheel is pointed at, re-drawing only when that changes. */
  const pointWheel = useCallback((slot: number | null) => {
    if (wheelSlotRef.current === slot) return;
    wheelSlotRef.current = slot;
    setWheelSlot(slot);
  }, []);

  /** Closes the emote wheel. `escaped`: by Esc, which may also have taken the mouse back. */
  const closeWheel = useCallback(
    (escaped = false) => {
      if (!wheelOpenRef.current) return;
      wheelOpenRef.current = false;
      if (escaped) wheelClosedAt.current = performance.now();
      // Back to the walker's choices in a conversation, if they are up under it.
      flight.controls.setMenu(talkMenuRef.current);
      setWheelOpen(false);
    },
    [flight],
  );

  /** Plays the emote in a slot of the wheel, if it holds one, and closes the wheel. */
  const pickWheel = useCallback(
    (slot: number) => {
      const emote = WHEEL[slot];
      if (emote) walk?.emote(emote);
      closeWheel();
    },
    [walk, closeWheel],
  );

  /**
   * Opens the emote wheel. The page goes on holding the mouse, if it does, and the mouse's movements move a pointer
   * over the wheel instead of the view; a controller's left stick points instead of walking.
   */
  const openWheel = useCallback(() => {
    if (!walk || wheelOpenRef.current || phaseRef.current !== "running" || stageRef.current !== "walking") return;
    closeChat(false);
    wheelOpenRef.current = true;
    wheelSlotRef.current = null;
    setWheelSlot(null);
    setWheelOpen(true);
    // Where the pointer is, in the wheel's own units from its middle, and how many of those a pixel is.
    let x = 0;
    let y = 0;
    const show = (shown: boolean) => {
      const dot = wheelDotRef.current;
      if (!dot) return;
      dot.setAttribute("cx", x.toFixed(2));
      dot.setAttribute("cy", y.toFixed(2));
      dot.setAttribute("visibility", shown ? "visible" : "hidden");
    };
    const menu: PointingMenu = {
      nudge(dx, dy) {
        // A browser holding the mouse also reports moves of nothing now and then, which must not pick anew.
        if (dx === 0 && dy === 0) return;
        const wide = wheelRef.current?.getBoundingClientRect().width ?? 0;
        const perPixel = wide > 0 ? 200 / wide : 1;
        x += dx * perPixel;
        y += dy * perPixel;
        // The pointer stays on the wheel, so that coming back toward the middle is never a long way.
        const out = Math.hypot(x, y);
        if (out > WHEEL_RIM) {
          x *= WHEEL_RIM / out;
          y *= WHEEL_RIM / out;
        }
        show(true);
        pointWheel(slotPointedAt(x, y, WHEEL_MIDDLE));
      },
      point(sx, sy) {
        const out = Math.hypot(sx, sy);
        // Back in the middle, the stick leaves the pointer, and the slot it last pointed at picked, for A.
        if (out <= WHEEL_STICK_SHOWN) {
          show(false);
          return;
        }
        x = (sx / Math.max(1, out)) * WHEEL_RIM;
        y = (sy / Math.max(1, out)) * WHEEL_RIM;
        show(true);
        if (out > WHEEL_STICK) pointWheel(slotPointedAt(sx, sy, 0));
      },
      pick() {
        const slot = wheelSlotRef.current;
        if (slot !== null && WHEEL[slot]) pickWheel(slot);
        else closeWheel();
      },
      back() {
        closeWheel();
      },
    };
    flight.controls.setMenu(menu);
  }, [walk, flight, closeChat, closeWheel, pickWheel, pointWheel]);

  /** Takes what shows of the conversation from the walk again, re-drawing only if that changed. */
  const refreshTalk = useCallback(() => {
    const view = walk?.talkView() ?? null;
    if (sameTalk(view, talkRef.current)) return;
    talkRef.current = view;
    setTalk(view);
  }, [walk]);

  /** Says which of the walker's choices is pointed at, re-drawing only when that changes. */
  const pointTalk = useCallback((n: number | null) => {
    if (talkPickedRef.current === n) return;
    talkPickedRef.current = n;
    setTalkPicked(n);
  }, []);

  /** The walker says choice `n` of those up (the goodbye is one past the last). `escaped`: by Esc, which may also have taken the mouse back. */
  const pickTalk = useCallback(
    (n: number, escaped = false) => {
      if (escaped) talkClosedAt.current = performance.now();
      if (walk?.pick(n)) refreshTalk();
    },
    [walk, refreshTalk],
  );

  /** Starts a conversation with voice `voice`, as a click or a tap on the bubble over their head does. */
  const talkTo = useCallback(
    (voice: number) => {
      if (phaseRef.current !== "running" || !walk?.talkTo(voice)) return;
      refreshTalk();
    },
    [walk, refreshTalk],
  );

  const change = useCallback(
    (next: Partial<FlightSettings>) => {
      flight.setOptions(next);
      setOptions(shownOptions(flight));
    },
    [flight],
  );

  /**
   * Takes a capture of the view, as Roblox's capture button does: the next frame drawn, without what the page draws
   * over it, kept in the gallery and announced at the bottom right, with a flash and a shutter's click. One at a
   * time: a press while one is still being kept does nothing.
   */
  const takeCapture = useCallback(() => {
    if (phaseRef.current !== "running" || capturingRef.current) return;
    capturingRef.current = true;
    // Whether the gate is in the picture is judged from the view as it is now, the frame before the one captured.
    walk?.captured();
    flight.sound.play("shutter");
    setShutter((count) => count + 1);
    void sim
      .capture()
      .then((image) => (image ? keepCapture(image) : null))
      .then((view) => {
        if (view) setToasts((up) => [...up.slice(-(MOST_TOASTS - 1)), { key: nextToast.current++, capture: view }]);
      })
      .catch(() => {})
      .finally(() => {
        capturingRef.current = false;
      });
  }, [sim, flight, walk, keepCapture]);

  /** Closes the captures' viewer, back to the pause menu, with the capture it showed picked in the gallery. */
  const closeViewer = useCallback(() => {
    const shown = viewingRef.current;
    if (shown === null) return;
    viewingRef.current = null;
    setViewing(null);
    const id = captures[Math.min(shown, captures.length - 1)]?.capture.id;
    // Once the pause menu takes the keys again.
    window.requestAnimationFrame(() => {
      const tile = id ? document.querySelector<HTMLElement>(`[data-sim-capture-tile="${id}"]`) : null;
      tile?.focus();
    });
  }, [captures]);

  /** Lets a capture go from the viewer: it shows the next older one, or the one before if that was the last, or closes with none left. */
  const deleteCapture = useCallback(
    (id: string) => {
      setToasts((up) => up.filter((toast) => !("capture" in toast) || toast.capture.capture.id !== id));
      void dropCapture(id);
    },
    [dropCapture],
  );

  // With fewer captures than the viewer's place, as after deleting the last, it shows the last there is, or closes.
  useEffect(() => {
    if (viewing === null || viewing < captures.length) return;
    if (captures.length === 0) closeViewer();
    else setViewing(captures.length - 1);
  }, [viewing, captures.length, closeViewer]);

  // One-off keys, and news from the flight.
  useEffect(() => {
    // A course or a score run has been begun, or left. However it was changed (a card's button, or a script), the card it
    // was changed behind has nothing more to say. The pause menu stays: another vehicle picked there begins it again.
    const begun = (on: boolean) => {
      const before = phaseRef.current === "start" || phaseRef.current === "dressing";
      if (on && before) settleName(true);
      if (phaseRef.current === "finished" || (on && before)) go("running");
    };
    flight.listen({
      onAction(action) {
        const aloft = stageRef.current === "flying";
        if (action === "pause" || action === "menu-back") {
          // Esc, B and Start first put away what was opened on a card: a leaderboard, or the field for another name.
          const back = openCard()?.querySelector<HTMLElement>("[data-sim-back]");
          if (back) {
            back.click();
            return;
          }
        }
        if (phaseRef.current === "dressing") {
          // In the avatar editor Esc, B and Start go back to the card it was opened from; the D-pad moves between
          // its tabs and tiles and A presses the one picked, as on a card. With nothing picked, either starts from
          // what is worn on the tab shown.
          const card = openCard();
          const item = card && picked(card);
          if (action === "pause" || action === "menu-back") closeAvatar();
          else if (action.startsWith("menu-") && card && !item) {
            (card.querySelector<HTMLElement>('[role="tabpanel"] [aria-pressed="true"]') ?? card.querySelector<HTMLElement>('[role="tabpanel"] button'))?.focus();
          } else if (action === "menu-select") item?.click();
          else if (action.startsWith("menu-") && card) moveOnCard(card, action as MenuAction);
          else if (action === "activate") flight.controls.takeTap();
          else if (action === "move-to") flight.controls.takeMoveAt();
          else if (action === "mute") change({ sound: !flight.options.sound });
          return;
        }
        if (phaseRef.current === "paused" && viewingRef.current !== null) {
          // The captures' viewer is a card over the pause menu: Esc, B and Start go back to the menu, the D-pad
          // moves between its buttons and A presses the one picked.
          const card = openCard();
          if (action === "pause" || action === "menu-back") closeViewer();
          else if (action === "menu-select") (card && picked(card))?.click();
          else if (action.startsWith("menu-") && card) moveOnCard(card, action as MenuAction);
          else if (action === "mute") change({ sound: !flight.options.sound });
          return;
        }
        if (phaseRef.current === "finished") {
          // On the card at the end of a course Esc, B and Start fly on freely, R flies the course again, the D-pad moves
          // between the buttons and A presses the one picked, or the first with none picked.
          const card = openCard();
          if (action === "pause" || action === "menu-back") freeFlight();
          else if (action === "reset" && flight.scoreReadout()) startScore();
          else if (action === "reset" && flight.course && mayBeginNow(flight.course)) startCourse(flight.course);
          else if (action === "menu-select") (card && (picked(card) ?? pickable(card)[0]))?.click();
          else if (action.startsWith("menu-") && card) moveOnCard(card, action as MenuAction);
          else if (action === "mute") change({ sound: !flight.options.sound });
          return;
        }
        if (phaseRef.current === "start" && listingRef.current) {
          // With the courses listed on the start card Esc, B and Start put them away again, the D-pad moves between the
          // buttons and A presses the one picked, or the first thing to fly with none picked.
          const card = openCard();
          if (action === "pause" || action === "menu-back") {
            setListing(false);
            card?.querySelector<HTMLElement>("[data-sim-courses-open]")?.focus();
          } else if (action === "menu-select") press(card && (picked(card) ?? card.querySelector<HTMLElement>("[data-sim-close-call-fly], [data-sim-course], [data-sim-back]")));
          else if (action.startsWith("menu-") && card) moveOnCard(card, action as MenuAction);
          return;
        }
        if (action === "pause") go(phaseRef.current === "running" ? "paused" : "running");
        else if (action === "capture") takeCapture();
        else if (action === "menu-select") {
          // A presses what is picked on the card. With nothing picked it starts or resumes, as the card's first button would.
          const card = openCard();
          const item = card && picked(card);
          if (!item) go(phaseRef.current === "running" ? "paused" : "running");
          else if (!(item instanceof HTMLInputElement && item.type === "range")) press(item);
        } else if (action === "menu-back") {
          // B on Roblox's question before a respawn is "Don't Respawn": back to the menu.
          if (phaseRef.current === "paused" && respawnAskedRef.current) setRespawnAsked(false);
          else if (phaseRef.current === "paused") go("running");
        } else if (action.startsWith("menu-")) {
          const card = openCard();
          if (card) moveOnCard(card, action as MenuAction);
        } else if (action === "freed") {
          // Esc, or leaving the window, took the mouse back from looking around: that pauses the walk, unless the
          // Esc was closing the chat or the emote wheel.
          // Esc while the walker's choices are up says goodbye instead, as the wheel's closes it.
          const choices = talkRef.current?.choices;
          if (chattingRef.current || performance.now() - chatClosedAt.current < CHAT_ESCAPE) closeChat(false);
          else if (wheelOpenRef.current || performance.now() - wheelClosedAt.current < CHAT_ESCAPE) closeWheel(true);
          else if (choices) pickTalk(choices.length, true);
          else if (performance.now() - talkClosedAt.current < CHAT_ESCAPE) return;
          else if (phaseRef.current === "running") go("paused");
        } else if (action === "emotes") {
          if (wheelOpenRef.current) closeWheel();
          else openWheel();
        } else if (action === "shift-lock") {
          if (phaseRef.current === "running") walk?.toggleShiftLock();
        } else if (action === "use") {
          if (phaseRef.current === "running") walk?.use();
        } else if (action === "activate") {
          // Where a finger tapped is taken whether or not it is acted on, so that it never stands for a later click.
          const tap = flight.controls.takeTap();
          if (phaseRef.current === "running") walk?.activate(tap);
        } else if (action === "move-to") {
          // Likewise where a right click or a tap with Click to Move was.
          const at = flight.controls.takeMoveAt();
          if (phaseRef.current === "running" && at) walk?.clickToMove(at);
        } else if (action.startsWith("slot-")) {
          if (phaseRef.current === "running") walk?.selectSlot(Number(action.slice("slot-".length)));
        } else if (action === "tools-back" || action === "tools-on") {
          if (phaseRef.current === "running") walk?.shoulder(action === "tools-on" ? 1 : -1);
        } else if (action === "reset") {
          // In the air R starts the flight again. On foot it respawns the walker, as Roblox's reset does, and in the
          // pause menu it asks first, as R in Roblox's menu does: Enter then respawns.
          if (aloft) flight.reset();
          else if (phaseRef.current === "running") walk?.respawn();
          else if (phaseRef.current === "paused") setRespawnAsked(true);
        } else if (action === "mute") {
          // On the start card any key starts the visit, M too, and that is all it does there.
          if (phaseRef.current !== "start") change({ sound: !flight.options.sound });
        }
        // The tuning panel and the other vehicles are for the air.
        if (!aloft) return;
        if (action === "tuning") {
          if (!flight.course && !flight.scoreReadout()) setTuningOpen((open) => !open);
        }
        else if (action === "vehicle") {
          // A course flown in one vehicle keeps to it: its name comes up, to say so.
          if (flight.course?.vehicle) setVehicleShown((count) => count + 1);
          else flight.setVehicle(vehicleIds[(vehicleIds.indexOf(flight.options.vehicle) + 1) % vehicleIds.length]);
        }
      },
      mayBegin: mayBeginNow,
      onEvent(event) {
        if (event === "closed") setClosed((count) => count + 1);
        else if (event === "vehicle") {
          setOptions(shownOptions(flight));
          // The plane waiting at the gate needs no announcing.
          if (stageRef.current === "flying") setVehicleShown((count) => count + 1);
        } else if (event === "finish") {
          // A best goes to the leaderboard at once: the pilot may be off again before the card is up.
          const finish = flight.courseReadout()?.finish;
          const { course } = flight;
          if (!finish || !course) return;
          const daily = isDaily(course.id);
          const counts = finish.record && (daily || flight.courses.includes(course));
          if (daily) countDaily(course);
          // Before it is sent: the leaderboard asks for the recording of a run that goes to its top.
          else if (counts) keepGhost(course, finish.result.vehicle, flight.recording);
          postingRef.current = counts ? postRun(course, finish.result) : null;
          if (course.id === FINALE) {
            award("finale");
            setFinale(!endSeen());
          }
        } else if (event === "course") {
          const course = flight.course;
          setOnCourse((was) => course && { course, key: (was?.key ?? 0) + 1 });
          setCourseEnd(null);
          setFinale(false);
          void race(flight);
          begun(course !== null);
        } else if (event === "score") {
          const readout = flight.scoreReadout();
          setScoring(readout?.attempt ?? 0);
          setScoreEnd(null);
          begun(readout !== null);
        } else if (event === "scored") {
          const result = flight.scoreReadout()?.result;
          const run = flight.closeCall;
          // Only a level's has a board.
          const counts = result?.record && LEVELS.some(({ closeCall }) => closeCall === run);
          postingRef.current = run && result && counts ? postRun(run, { vehicle: result.vehicle, score: result.score, timeMs: CLOSE_CALL.time * 1000 }) : null;
        } else if (event === "relic") {
          const relics = flight.relicReadout();
          if (!relics) return;
          setToasts((up) => [...up.slice(-(MOST_TOASTS - 1)), { key: nextToast.current++, relic: { set: relics.set, found: relics.found, where: relics.set.spots[relics.last].where } }]);
          awardRelics();
        }
      },
    });
    return () => flight.listen({});
  }, [flight, walk, go, change, closeChat, openWheel, closeWheel, pickTalk, closeAvatar, takeCapture, closeViewer, startCourse, startScore, award, awardRelics, freeFlight, settleName]);

  useEffect(() => {
    flight.controls.listenDevice((pad) => {
      usingPadRef.current = pad;
      setUsingPad(pad);
    });
    return () => flight.controls.listenDevice(null);
  }, [flight]);

  // News from the walk: the ticket taken, the plane boarded, the visit started again.
  useEffect(() => {
    if (!walk) return;
    const move = (next: WalkStage) => {
      stageRef.current = next;
      setStage(next);
    };
    walk.listen({
      onBadge(badge) {
        setToasts((up) => [...up.slice(-(MOST_TOASTS - 1)), { key: nextToast.current++, badge }]);
      },
      onFind(find) {
        setHunt({ found: find.count, total: find.total });
        setFoundCard({ key: nextToast.current++, find });
      },
      onEvent(event) {
        if (event === "ticket") setTicket(true);
        else if (event === "tooFarToTalk" || event === "walkedAway" || event === "noReply") setTalkNote({ text: TALK_NOTES[event], at: performance.now() });
        else if (event === "backpack") {
          const next = walk.backpackView();
          const held = next.find((slot) => slot.held)?.tool.id ?? null;
          if (held !== heldRef.current) setToolNote(held === null ? null : { id: held, at: performance.now() });
          heldRef.current = held;
          setSlots(next);
        }
        else if (event === "seated") setSeatNote(performance.now());
        else if (event === "stood") setSeatNote(null);
        else if (event === "boarding") {
          move("boarding");
          setSeatNote(null);
        } else if (event === "boarded") {
          move("flying");
          setFallen(false);
        } else if (event === "fallen") setFallen(true);
        else if (event === "restart") {
          move("walking");
          setTicket(false);
          setTuningOpen(false);
          setFallen(false);
          setSeatNote(null);
        }
      },
    });
    return () => walk.listen({});
  }, [walk]);

  useEffect(awardRelics, [awardRelics]);

  // The start card: any key, or a click on the view, starts the visit. Enter or Space on one of the card's buttons
  // presses that button instead, as the browser has it (the first of them starts the visit too).
  useEffect(() => {
    if (phase !== "start") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || LEFT_ALONE.has(event.key)) return;
      if (isTextField(event.target)) return;
      if (listing) {
        // Picking a course: the arrows move between the buttons, as the D-pad does, and no other key starts the visit.
        const way = ARROW_WAYS[event.key];
        const card = openCard();
        if (!way || !card) return;
        event.preventDefault();
        moveOnCard(card, way);
        // The arrow was the list's: held on as a course begins, it must not steer.
        flight.controls.releaseAll();
        return;
      }
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLElement && event.target.matches("button, summary, a")) return;
      go("running");
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-sim-ui]")) return;
      // The press that leaves the name's field does only that, as a phone's keyboard is put away with.
      if (isTextField(document.activeElement)) {
        document.activeElement.blur();
        return;
      }
      go("running");
    };
    window.addEventListener("keydown", onKey);
    host.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      host.removeEventListener("pointerdown", onPointer);
    };
  }, [phase, host, go, listing, flight]);

  // While the avatar editor is up the walker faces the camera in the room the editor leaves: beside it where it stands
  // down the side of the window, above it where it lies along the bottom. Again whenever either changes size.
  useLayoutEffect(() => {
    const panel = avatarRef.current;
    if (phase !== "dressing" || !walk || !panel) return;
    const frame = () => {
      const view = host.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      if (view.width <= 0 || view.height <= 0) return;
      let left = view.left;
      let right = view.right;
      let bottom = view.bottom;
      if (box.width < view.width * AVATAR_SIDE) {
        if (box.left - view.left < view.right - box.right) left = Math.max(left, box.right);
        else right = Math.min(right, box.left);
      } else bottom = Math.min(bottom, box.top);
      walk.dress({
        x: ((left + right) / 2 - view.left) / view.width * 2 - 1,
        y: 1 - ((view.top + bottom) / 2 - view.top) / view.height * 2,
        tall: (bottom - view.top) / view.height,
      });
    };
    frame();
    const sizes = new ResizeObserver(frame);
    sizes.observe(panel);
    sizes.observe(host);
    return () => sizes.disconnect();
  }, [phase, walk, host]);

  // Looking at another tab pauses the visit.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden && phaseRef.current === "running") go("paused");
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [go]);

  // The key hints show for a while whenever the walk or the flight gets under way.
  useEffect(() => {
    if (phase !== "running" || stage === "boarding") return;
    setHintsShown(true);
    const timer = window.setTimeout(() => setHintsShown(false), HINT_TIME);
    return () => window.clearTimeout(timer);
  }, [phase, stage]);

  // The name of a vehicle chosen with V shows for a moment, so it is clear what changed.
  useEffect(() => {
    if (vehicleShown === 0) return;
    const timer = window.setTimeout(() => setVehicleShown(0), VEHICLE_NAME_TIME);
    return () => window.clearTimeout(timer);
  }, [vehicleShown]);

  // The bubbles over people's heads on the walk, moved by the walk itself each frame it draws, so they keep to the
  // heads as the view turns; and over those the walker can talk to, the bubble that says so, which a click or a tap
  // starts the conversation with.
  useEffect(() => {
    const box = bubblesRef.current;
    if (!walk || !box) return;
    const shown = new Map<number, HTMLDivElement>();
    const marked = new Map<number, HTMLButtonElement>();
    // How tall each bubble is (CSS pixels, before its scale), measured once whenever what it says changes.
    const tall = new Map<number, number>();
    let width = box.clientWidth;
    let height = box.clientHeight;
    const resized = new ResizeObserver(() => {
      width = box.clientWidth;
      height = box.clientHeight;
      tall.clear();
    });
    resized.observe(box);
    const drawMarks = (marks: readonly MarkView[]): Map<number, number> => {
      // How far up the view each speaker's bubbles go to clear the bubble over them (CSS pixels).
      const clear = new Map<number, number>();
      for (const mark of marks) {
        let element = marked.get(mark.voice);
        if (!element) {
          element = document.createElement("button");
          element.type = "button";
          element.tabIndex = -1;
          element.className = styles.mark;
          element.dataset.simUi = "";
          element.dataset.simTalkMark = String(mark.voice);
          const glyph = document.createElement("span");
          glyph.className = styles.markGlyph;
          element.appendChild(glyph);
          // The key that talks to the nearest of them, as Roblox marks the one a controller's X talks to.
          const key = document.createElement("kbd");
          key.className = `${styles.key} ${styles.markKey} ${styles.pointerOnly}`;
          element.appendChild(key);
          const voice = mark.voice;
          element.addEventListener("click", () => talkTo(voice));
          box.appendChild(element);
          marked.set(mark.voice, element);
        }
        const glyph = MARK_GLYPH[mark.purpose];
        if (element.firstChild!.textContent !== glyph) element.firstChild!.textContent = glyph;
        if (element.dataset.tone !== mark.tone) element.dataset.tone = mark.tone;
        const key = element.lastChild as HTMLElement;
        const keyText = mark.nearest ? (usingPadRef.current ? "X" : "E") : "";
        if (key.textContent !== keyText) key.textContent = keyText;
        key.hidden = !mark.nearest;
        const tall = Math.min(MARK_MOST, Math.max(MARK_LEAST, (MARK_SIZE * mark.unit * height) / 2));
        clear.set(mark.voice, tall + MARK_GAP);
        const x = ((mark.x + 1) / 2) * width;
        const y = ((1 - mark.y) / 2) * height;
        element.style.setProperty("--mark", `${tall.toFixed(1)}px`);
        element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
        element.style.opacity = mark.shown.toFixed(3);
        element.style.zIndex = String(Math.max(0, Math.round(10000 - mark.away * 100)));
      }
      for (const [voice, element] of marked) {
        if (clear.has(voice)) continue;
        element.remove();
        marked.delete(voice);
      }
      return clear;
    };
    const draw = (bubbles: readonly BubbleView[], marks: readonly MarkView[]) => {
      const clear = drawMarks(marks);
      // First what each bubble says, then how tall each is, then where it goes: a speaker's newest bubble at the
      // point over their head (over the bubble that says they can be talked to, if there is one) and each older one
      // BUBBLE_GAP above the one after it, as Roblox stacks them, and the nearer speakers' over the further ones'.
      const now = new Map<number, HTMLDivElement>();
      for (const bubble of bubbles) {
        let element = shown.get(bubble.id);
        if (!element) {
          element = document.createElement("div");
          element.className = styles.bubble;
          element.dataset.simBubble = "";
          box.appendChild(element);
          shown.set(bubble.id, element);
        }
        const text = bubble.minimized ? "\u22ef" : bubble.text;
        if (element.textContent !== text) {
          element.textContent = text;
          element.toggleAttribute("data-minimized", bubble.minimized);
          tall.delete(bubble.id);
        }
        element.toggleAttribute("data-older", bubble.stack > 0);
        now.set(bubble.id, element);
      }
      for (const [id, element] of shown) {
        if (now.has(id)) continue;
        element.remove();
        shown.delete(id);
        tall.delete(id);
      }
      for (const [id, element] of now) if (!tall.has(id)) tall.set(id, element.offsetHeight);
      const lifted = new Map<number, number>();
      for (const bubble of [...bubbles].sort((a, b) => a.stack - b.stack)) {
        const element = now.get(bubble.id)!;
        const below = lifted.get(bubble.voice) ?? clear.get(bubble.voice) ?? 0;
        lifted.set(bubble.voice, below + (tall.get(bubble.id)! + BUBBLE_GAP) * bubble.size);
        const x = ((bubble.x + 1) / 2) * width;
        const y = ((1 - bubble.y) / 2) * height - below;
        element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${bubble.size.toFixed(3)})`;
        element.style.opacity = bubble.shown.toFixed(3);
        // Nearer bubbles over further ones, by the centimetre; but in a conversation, what the one talked with says
        // over what the walker said, which the player knows already.
        const answering = talkRef.current !== null && bubble.voice === talkRef.current.voice ? 20000 : 0;
        element.style.zIndex = String(Math.max(0, Math.round(10000 - bubble.away * 100)) + answering);
      }
    };
    walk.showBubbles(draw);
    return () => {
      walk.showBubbles(null);
      resized.disconnect();
      for (const element of shown.values()) element.remove();
      for (const element of marked.values()) element.remove();
    };
  }, [walk, talkTo]);

  // "/" opens the chat on foot, as in Roblox; pausing, boarding or starting again closes it unsent.
  useEffect(() => {
    if (!walk) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (phaseRef.current !== "running" || stageRef.current !== "walking") return;
      // Not typed into the bar it opens.
      event.preventDefault();
      openChat();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [walk, openChat]);

  useEffect(() => {
    if (phase !== "running" || stage !== "walking") {
      closeChat(false);
      closeWheel();
    }
  }, [phase, stage, closeChat, closeWheel]);

  // While the emote wheel is open a number key plays that slot, and Esc or "." closes it. Heard before the
  // controls hear them, so that Esc does not pause and "." does not open the wheel again.
  useEffect(() => {
    if (!wheelOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
      if (digit) {
        const slot = Number(digit[1]) - 1;
        if (slot < WHEEL.length && WHEEL[slot]) pickWheel(slot);
      } else if (event.code === "Escape") {
        closeWheel(true);
      } else if (event.code === "Period") {
        closeWheel();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [wheelOpen, closeWheel, pickWheel]);

  useEffect(() => {
    if (chatNote === null) return;
    const timer = window.setTimeout(() => setChatNote(null), CHAT_NOTE_TIME);
    return () => window.clearTimeout(timer);
  }, [chatNote]);

  // While the walker's choices are up the held mouse and a controller point into them, as into the emote wheel: the
  // mouse points from one to the next as it moves up and down, so do the D-pad and the stick, a click or A says the
  // one pointed at, and B says goodbye. With a controller the first is pointed at to begin with, as in Roblox: set
  // before the choices are first drawn (a layout effect), so they never show a frame with none pointed at.
  const choiceCount = talk?.choices ? talk.choices.length + 1 : 0;
  useLayoutEffect(() => {
    if (choiceCount === 0) return;
    let at = 0;
    pointTalk(usingPadRef.current ? 0 : null);
    // The jump button goes while they are up, and a finger on it must not be left holding a jump.
    flight.controls.setJump(false);
    const menu: PointingMenu = {
      nudge(_dx, dy) {
        if (dy === 0) return;
        at = Math.min(choiceCount - 1, Math.max(0, at + dy / CHOICE_TRAVEL));
        pointTalk(Math.round(at));
      },
      point() {},
      step(way) {
        if (way !== "up" && way !== "down") return;
        const from = talkPickedRef.current;
        at = from === null ? 0 : Math.min(choiceCount - 1, Math.max(0, from + (way === "down" ? 1 : -1)));
        pointTalk(at);
      },
      pick() {
        const n = talkPickedRef.current;
        if (n !== null) pickTalk(n);
      },
      back() {
        pickTalk(choiceCount - 1);
      },
    };
    talkMenuRef.current = menu;
    // Under the emote wheel the choices wait for it to close (closeWheel).
    if (!wheelOpenRef.current) flight.controls.setMenu(menu);
    return () => {
      talkMenuRef.current = null;
      if (!wheelOpenRef.current) flight.controls.setMenu(null);
      pointTalk(null);
    };
  }, [flight, talk, choiceCount, pickTalk, pointTalk]);

  // While the walker's choices are up a number key says that one and Esc says goodbye, heard before the controls hear
  // them, so that Esc does not pause. Not while typing in the chat, nor under the emote wheel, which has the numbers.
  useEffect(() => {
    if (choiceCount === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || wheelOpenRef.current || phaseRef.current !== "running") return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
      if (digit && Number(digit[1]) <= choiceCount) pickTalk(Number(digit[1]) - 1);
      else if (event.code === "Escape") pickTalk(choiceCount - 1, true);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [choiceCount, pickTalk]);

  useEffect(() => {
    if (talkNote === null) return;
    const timer = window.setTimeout(() => setTalkNote(null), TALK_NOTE_TIME);
    return () => window.clearTimeout(timer);
  }, [talkNote]);

  useEffect(() => {
    if (toolNote === null) return;
    const timer = window.setTimeout(() => setToolNote(null), TOOL_NOTE_TIME);
    return () => window.clearTimeout(timer);
  }, [toolNote]);

  useEffect(() => {
    if (seatNote === null) return;
    const timer = window.setTimeout(() => setSeatNote(null), SEAT_NOTE_TIME);
    return () => window.clearTimeout(timer);
  }, [seatNote]);

  // Speed, height, the fades, the walk's prompt, the pointer and a finger's stick, once per frame and only when they change.
  useEffect(() => {
    const readout: FlightReadout = { speed: 0, altitude: 0, heading: 0, throttle: 0, fade: 0, edge: 0 };
    const walking: WalkReadout = {
      stage: "flying",
      prompt: null,
      ticket: false,
      fade: 0,
      with: null,
      talkTurn: 0,
      firstPerson: false,
      aim: { x: 0, y: 0 },
      promptAt: { x: 0, y: 0, shown: false },
      hold: 0,
      holdPhase: "idle",
      fallen: false,
      shiftLock: false,
      wayMark: { kind: null, key: 0, x: 0, y: 0, shown: false, pose: { rise: 0, shift: 0, turn: 0, shade: 1 } },
      game: null,
      gameEnd: { kind: null, key: 0, time: 0 },
    };
    const shown = {
      speed: "",
      altitude: "",
      fade: -1,
      notice: false,
      stick: false,
      ring: 0,
      origin: "",
      line: "",
      look: "",
      prompt: null as WalkPrompt | null,
      game: null as WalkReadout["game"],
      gameEnd: 0,
      runTotal: 0,
      runState: "",
      runBest: -1,
      runEnd: 0,
      runFound: "",
      runClock: "",
      runArrow: "",
      runAway: "",
      runFoundCount: 0,
      runLeft: 0,
      runMark: "",
      runMarkAway: "",
      with: null as string | null,
      worldPrompt: null as WorldPrompt | null,
      proximity: null as HTMLButtonElement | null,
      proximityOn: false,
      proximityAt: "",
      holdRing: null as SVGCircleElement | null,
      holdFill: "",
      hold: "idle",
      talkTurn: -1,
      mouseWanted: false,
      soundLocked: false,
      aim: false,
      aimAt: "",
      shiftLock: false,
      wayMark: "",
      wayMarkAt: "",
    };
    const keepMarkClear = createMarkRoom();
    let handle = 0;
    const tick = () => {
      handle = requestAnimationFrame(tick);
      flight.readout(readout);
      if (walk) walk.readout(walking);
      const aloft = walking.stage === "flying";

      // Speed and height are only on the page in the air: each time they come back they are written afresh.
      const speed = String(Math.round(readout.speed * 3.6));
      if (!speedRef.current) shown.speed = "";
      else if (speed !== shown.speed) {
        speedRef.current.textContent = speed;
        shown.speed = speed;
      }
      const altitude = String(Math.max(0, Math.round(readout.altitude)));
      if (!altitudeRef.current) shown.altitude = "";
      else if (altitude !== shown.altitude) {
        altitudeRef.current.textContent = altitude;
        shown.altitude = altitude;
      }
      // The view fades to mist around a crash, and around boarding the plane.
      const fade = Math.round(Math.max(aloft ? readout.fade : 0, walking.fade) * 50) / 50;
      if (fade !== shown.fade && flashRef.current) {
        flashRef.current.style.opacity = String(fade);
        shown.fade = fade;
      }
      // The red envelope run: its count, its clock, and an arrow to the nearest envelope still hanging.
      const run = flight.runReadout();
      if (run) {
        if (run.total !== shown.runTotal) setRunTotal((shown.runTotal = run.total));
        if (run.state !== shown.runState) setRunState((shown.runState = run.state) as RunReadout["state"]);
        if (run.best !== shown.runBest) setRunBest((shown.runBest = run.best));
        if (run.result && run.runs !== shown.runEnd) {
          shown.runEnd = run.runs;
          setRunEnd({ key: run.runs, ...run.result });
        }
        // Each catch after the first flashes the seconds it put on the clock.
        if (run.found > shown.runFoundCount && run.state === "running" && run.found > 1) {
          setRunGain({ key: run.found + run.runs * 1000, seconds: Math.max(0, Math.round(run.left - shown.runLeft)) });
        }
        // A run over, given up or begun anew leaves no bonus to flash again.
        else if (run.found < shown.runFoundCount) setRunGain(null);
        shown.runFoundCount = run.found;
        shown.runLeft = run.left;
        // The marker over the nearest envelope, or at the view's edge on the way to it.
        const markOn = aloft && phaseRef.current === "running" && run.distance >= 0 && run.state !== "over";
        if (markOn) keepMarkClear(run);
        const mark = markOn ? `${(50 + run.markX * 50).toFixed(1)}% ${(50 - run.markY * 50).toFixed(1)}% ${run.markEdge ? Math.round(run.markTurn / 4) * 4 : "on"}` : "";
        if (!runMarkRef.current) shown.runMark = "-";
        else if (mark !== shown.runMark) {
          shown.runMark = mark;
          const element = runMarkRef.current;
          element.dataset.on = String(markOn);
          if (markOn) {
            element.style.left = `${(50 + run.markX * 50).toFixed(1)}%`;
            element.style.top = `${(50 - run.markY * 50).toFixed(1)}%`;
            element.dataset.edge = String(run.markEdge);
            element.style.setProperty("--turn", `${run.markTurn}deg`);
          }
        }
        const markAway = markOn ? `${Math.round(run.distance / 10) * 10} m` : "";
        if (!runMarkAwayRef.current) shown.runMarkAway = "-";
        else if (markAway !== shown.runMarkAway) runMarkAwayRef.current.textContent = shown.runMarkAway = markAway;
        const found = String(run.found);
        if (!runFoundRef.current) shown.runFound = "";
        else if (found !== shown.runFound) runFoundRef.current.textContent = shown.runFound = found;
        const seconds = Math.ceil(run.left);
        const clock = run.state === "running" ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${seconds <= 10 ? "!" : ""}` : "";
        if (!runClockRef.current) shown.runClock = "-";
        else if (clock !== shown.runClock) {
          shown.runClock = clock;
          runClockRef.current.textContent = clock.replace("!", "");
          runClockRef.current.dataset.low = String(clock.endsWith("!"));
        }
        const arrow = run.distance < 0 ? "" : (Math.round((run.bearing * 180) / Math.PI / 3) * 3).toFixed(0);
        if (!runArrowRef.current) shown.runArrow = "-";
        else if (arrow !== shown.runArrow) {
          shown.runArrow = arrow;
          runArrowRef.current.style.transform = `rotate(${arrow || 0}deg)`;
          runArrowRef.current.style.visibility = arrow ? "visible" : "hidden";
        }
        const rise = Math.round(run.rise / 10) * 10;
        const away = run.distance < 0 ? "" : `${Math.round(run.distance / 10) * 10} m${Math.abs(rise) >= 30 ? (rise > 0 ? `, ${rise} m higher` : `, ${-rise} m lower`) : ""}`;
        if (!runAwayRef.current) shown.runAway = "-";
        else if (away !== shown.runAway) runAwayRef.current.textContent = shown.runAway = away;
      } else {
        // On a course the run is off the page: it is written afresh when it comes back.
        shown.runMark = shown.runMarkAway = shown.runFound = shown.runClock = shown.runArrow = shown.runAway = "-";
        if (shown.runFoundCount > 0) setRunGain(null);
        shown.runFoundCount = 0;
      }

      const notice = aloft && readout.edge > 0.2;
      if (notice !== shown.notice && noticeRef.current) {
        noticeRef.current.dataset.on = String(notice);
        shown.notice = notice;
      }
      if (walking.prompt !== shown.prompt) {
        shown.prompt = walking.prompt;
        setPrompt(walking.prompt);
      }
      if (walking.game !== shown.game) {
        shown.game = walking.game;
        setGameLight(walking.game);
      }
      if (walking.gameEnd.key !== shown.gameEnd) {
        shown.gameEnd = walking.gameEnd.key;
        const { kind, key, time } = walking.gameEnd;
        if (kind) setGameEnd({ kind, key, time });
      }
      if (walking.with !== shown.with) {
        shown.with = walking.with;
        setPromptWith(walking.with);
      }
      if (isWorldPrompt(walking.prompt) && walking.prompt !== shown.worldPrompt) {
        shown.worldPrompt = walking.prompt;
        setWorldPrompt(walking.prompt);
      }
      // Roblox's ProximityPrompt, over the ticket window, the plane, the incense burner or the cat wherever they are on the view.
      const proximity = proximityRef.current;
      if (proximity !== shown.proximity) {
        // Drawn anew (after a flight, say, or for another prompt): it starts hidden, wherever it was last put.
        shown.proximity = proximity;
        shown.proximityOn = false;
        shown.proximityAt = "";
        shown.holdRing = proximity?.querySelector<SVGCircleElement>("[data-sim-ring]") ?? null;
        shown.holdFill = "";
        shown.hold = "idle";
      }
      if (proximity) {
        const on =
          phaseRef.current === "running" &&
          walking.stage === "walking" &&
          isWorldPrompt(walking.prompt) &&
          walking.promptAt.shown &&
          !talkRef.current?.choices &&
          !wheelOpenRef.current;
        // How far a hold has got, as Roblox's prompt shows it: the ring round the key, and the prompt's look while held.
        if (shown.holdRing) {
          const fill = walking.hold.toFixed(3);
          if (fill !== shown.holdFill) {
            shown.holdFill = fill;
            shown.holdRing.setAttribute("stroke-dasharray", `${fill} 1`);
          }
          if (walking.holdPhase !== shown.hold) {
            shown.hold = walking.holdPhase;
            proximity.dataset.hold = walking.holdPhase;
          }
        }
        if (on !== shown.proximityOn) {
          shown.proximityOn = on;
          proximity.dataset.on = String(on);
          // Out of reach of the Tab key and of a screen reader while it is not drawn.
          proximity.inert = !on;
        }
        if (on) {
          const at = `${(50 + walking.promptAt.x * 50).toFixed(2)}% ${(50 - walking.promptAt.y * 50).toFixed(2)}%`;
          if (at !== shown.proximityAt) {
            shown.proximityAt = at;
            const [left, top] = at.split(" ");
            proximity.style.left = left;
            proximity.style.top = top;
          }
        }
      }
      if (walk && walking.talkTurn !== shown.talkTurn) {
        shown.talkTurn = walking.talkTurn;
        refreshTalk();
      }

      // The pointer: an open hand over the view, which closes while it holds the view to look around.
      const look = phaseRef.current === "start" ? "off" : flight.controls.looking ? "held" : "ready";
      if (look !== shown.look) {
        host.dataset.look = look;
        shown.look = look;
      }
      const wanted = flight.controls.mouseWanted;
      if (wanted !== shown.mouseWanted) {
        shown.mouseWanted = wanted;
        setMouseWanted(wanted);
      }
      const locked = flight.sound.locked;
      if (locked !== shown.soundLocked) {
        shown.soundLocked = locked;
        setSoundLocked(locked);
      }
      // Where a click or R2 throws the paper plane held (WalkSession.aimPoint), marked while the mouse looks
      // around or a controller is in use: the middle of the view through the walker's eyes, and just right of their
      // head from behind them. A finger taps where to throw instead.
      const aim =
        phaseRef.current === "running" &&
        walking.stage === "walking" &&
        heldRef.current === "paperPlane" &&
        !walking.shiftLock &&
        (flight.controls.mouseCaptured || flight.controls.usingPad) &&
        !wheelOpenRef.current &&
        !talkRef.current?.choices;
      // Roblox's Shift Lock marks the middle of the view with its own cursor, where a click throws too.
      const shiftLocked = phaseRef.current === "running" && walking.shiftLock && flight.controls.mouseCaptured && !wheelOpenRef.current && !talkRef.current?.choices;
      if (shiftLocked !== shown.shiftLock && lockRef.current) {
        lockRef.current.dataset.on = String(shiftLocked);
        shown.shiftLock = shiftLocked;
      }
      if (aim !== shown.aim && aimRef.current) {
        aimRef.current.dataset.on = String(aim);
        shown.aim = aim;
      }
      if (aim && aimRef.current) {
        const left = `${(50 + walking.aim.x * 50).toFixed(2)}%`;
        const top = `${(50 - walking.aim.y * 50).toFixed(2)}%`;
        if (left + top !== shown.aimAt) {
          shown.aimAt = left + top;
          aimRef.current.style.left = left;
          aimRef.current.style.top = top;
        }
      }

      // Click to Move's marker, where it is on the view, bobbing or shaking as its pose says.
      const wayMark = wayMarkRef.current;
      if (wayMark) {
        const mark = walking.wayMark;
        const on = phaseRef.current === "running" && walking.stage === "walking" && mark.kind !== null && mark.shown;
        const kind = on ? (mark.kind as string) : "";
        if (kind !== shown.wayMark) {
          shown.wayMark = kind;
          wayMark.dataset.on = String(on);
          if (on) wayMark.dataset.kind = kind;
        }
        if (on) {
          const { rise, shift, turn, shade } = mark.pose;
          const at = `${(50 + mark.x * 50).toFixed(2)}% ${(50 - mark.y * 50).toFixed(2)}% ${(shift * 100 - 50).toFixed(1)}% ${(-100 - rise * 100).toFixed(1)}% ${turn.toFixed(1)} ${shade.toFixed(3)}`;
          if (at !== shown.wayMarkAt) {
            shown.wayMarkAt = at;
            wayMark.style.left = `${(50 + mark.x * 50).toFixed(2)}%`;
            wayMark.style.top = `${(50 - mark.y * 50).toFixed(2)}%`;
            // The tip on the spot, raised and moved as Roblox's SizeOffset moves its billboard, and turned about the tip.
            wayMark.style.transform = `translate(${(shift * 100 - 50).toFixed(1)}%, ${(-100 - rise * 100).toFixed(1)}%) rotate(${turn.toFixed(1)}deg)`;
            wayMark.style.filter = shade < 1 ? `brightness(${shade.toFixed(3)})` : "";
          }
        }
      }

      // A finger's stick: a ring where it rests, and a line to the finger.
      const stick = flight.touchStick();
      const active = phaseRef.current === "running" && stick.active;
      const stickElement = stickRef.current;
      if (stickElement && lineRef.current) {
        if (active !== shown.stick) {
          stickElement.dataset.state = active ? "active" : "off";
          shown.stick = active;
        }
        if (active) {
          const ring = Math.round(stick.ring * 2);
          if (ring !== shown.ring) {
            stickElement.style.setProperty("--ring", `${ring}px`);
            shown.ring = ring;
          }
          const origin = `${stick.originX.toFixed(0)}px, ${(-stick.originY).toFixed(0)}px`;
          if (origin !== shown.origin) {
            stickElement.style.transform = `translate(${origin})`;
            shown.origin = origin;
          }
          const length = Math.max(0, Math.hypot(stick.x, stick.y) - ring / 2);
          const angle = Math.atan2(-stick.y, stick.x);
          const line = `${length.toFixed(0)} ${angle.toFixed(3)}`;
          if (line !== shown.line) {
            lineRef.current.style.width = `${length.toFixed(0)}px`;
            lineRef.current.style.transform = `rotate(${angle.toFixed(3)}rad) translateX(${ring / 2}px)`;
            shown.line = line;
          }
        }
      }
    };
    handle = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(handle);
      delete host.dataset.look;
    };
  }, [flight, walk, host, refreshTalk]);

  // After a click on a button or a slider the keys should fly again, not press the button again.
  const releaseFocus = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    const active = document.activeElement;
    // The chat bar keeps the keys, and so do the avatar editor, whose arrows go on from the tile just clicked, and
    // the captures' viewer, where Enter or A presses again what was just clicked.
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !(active instanceof HTMLTextAreaElement) &&
      !isTextField(active) &&
      !active.closest("[data-sim-chat], [data-sim-avatar], [data-sim-capture-viewer]")
    ) {
      active.blur();
    }
  };

  const hovers = vehicles[options.vehicle]?.minSpeed === 0;
  // Not while the walker's choices are up: they take the number keys, and on a phone the corner the hotbar is near.
  const hotbarShown = phase === "running" && stage === "walking" && !fallen && !talk?.choices && slots.length > 0;
  // What the tool just taken out does goes over the hotbar, over what can be done here if that is up too, and in place
  // of the key hints.
  const toolNoteShown = hotbarShown && toolNote !== null;
  // How to get up from a seat goes where a tool's note does, unless one is up.
  const seatNoteShown = phase === "running" && stage === "walking" && !fallen && !talk?.choices && !toolNoteShown && seatNote !== null;
  // Seats are mentioned only where the walk has any.
  const seatsHere = (walk?.seatCount ?? 0) > 0;
  // The captures on the pause menu, on foot and in the air, as Roblox's menu has them.
  const captureList = (
    <CaptureList
      captures={captures}
      open={capturesOpen}
      onToggle={setCapturesOpen}
      onPick={(n) => {
        viewingRef.current = n;
        setViewing(n);
      }}
      how={
        <>
          <span className={styles.pointerOnly}>
            Press <Key>C</Key>, or click the camera at the right of the view, to take a screenshot without the buttons.
          </span>
          <span className={styles.touchOnly}>Tap the camera at the right of the view to take a screenshot without the buttons.</span>{" "}
          They are kept here, in this browser.
        </>
      }
      classes={{ details: styles.badges, summary: styles.badgesSummary, count: styles.badgesCount }}
    />
  );

  return (
    <div
      className={styles.hud}
      data-phase={phase}
      data-stage={stage}
      data-pad={usingPad ? "" : undefined}
      data-wheel={wheelOpen ? "" : undefined}
      data-choices={talk?.choices ? "" : undefined}
      data-hotbar={hotbarShown ? "" : undefined}
      onPointerUp={releaseFocus}
    >
      <div ref={bubblesRef} className={styles.bubbles} aria-hidden="true" />
      <div ref={flashRef} className={styles.flash} aria-hidden="true" />
      {shutter > 0 && <CaptureFlash key={shutter} />}
      <div ref={aimRef} className={styles.aim} data-on="false" data-sim-aim aria-hidden="true" />
      <div ref={lockRef} className={styles.shiftLock} data-on="false" data-sim-shift-lock aria-hidden="true">
        <ShiftLockCursor />
      </div>
      <div ref={wayMarkRef} className={styles.wayMark} data-on="false" data-sim-way-mark aria-hidden="true">
        <WaypointPin />
      </div>

      <div ref={stickRef} className={styles.stick} data-state="off" data-sim-stick aria-hidden="true">
        <div className={styles.ring} />
        <div ref={lineRef} className={styles.line} />
      </div>

      <p ref={noticeRef} className={styles.notice} aria-hidden="true">
        Edge of the level: turn back
      </p>

      {phase !== "start" && flying && (
        <p className={styles.vehicleName} data-on={vehicleShown > 0 && closed === 0} data-sim-vehicle-name aria-live="polite">
          {vehicles[options.vehicle]?.name}
        </p>
      )}

      <p className={styles.vehicleName} data-on={closed > 0} data-sim-closed role="status">
        {closed > 0 && "That challenge has closed: a new day\u2019s is up"}
      </p>

      {phase !== "start" && flying && (
        <div className={styles.readout} data-sim-readout data-sim-over-view>
          <div>
            <span ref={speedRef} className={styles.value}>
              0
            </span>
            <span className={styles.unit}>km/h</span>
          </div>
          <div>
            <span ref={altitudeRef} className={styles.value}>
              0
            </span>
            <span className={styles.unit}>m up</span>
          </div>
        </div>
      )}

      {phase !== "start" && phase !== "finished" && flying && onCourse && (
        <CourseHud key={onCourse.key} flight={flight} course={onCourse.course} running={phase === "running"} onFinish={lesson ? nothing : endCourse} />
      )}
      {phase !== "start" && phase !== "finished" && flying && lesson && (
        <SchoolHud key={lesson.course.id} flight={flight} lesson={lesson} running={phase === "running"} usingPad={usingPad} inverted={options.invertPitch} onDone={endCourse} onLeave={freeFlight} />
      )}
      {phase !== "start" && phase !== "finished" && flying && flight.fought && <Attack flight={flight} running={phase === "running"} />}
      {phase !== "start" && phase !== "finished" && flying && scoring > 0 && <ScoreHud key={scoring} flight={flight} running={phase === "running"} onFinish={endScore} />}
      {phase === "running" && free && <CoursesHint count={flight.courses.length} usingPad={usingPad} />}

      {phase !== "start" && free && runTotal > 0 && (
        <div className={styles.run} data-state={runState} data-sim-run data-sim-over-view role="status">
          <span className={styles.runEnvelope} aria-hidden="true" />
          <span className={styles.runCount}>
            <span ref={runFoundRef}>0</span>
            <span className={styles.runOf}>/{runTotal}</span>
          </span>
          {runState === "running" ? (
            <span className={styles.runClockBox}>
              <span ref={runClockRef} className={styles.runClock} data-sim-run-clock />
              {runGain && runGain.seconds > 0 && (
                <span key={runGain.key} className={styles.runGain} aria-hidden="true">
                  +{runGain.seconds} s
                </span>
              )}
            </span>
          ) : (
            <span className={styles.runHint}>
              {runState === "over" ? "They come back in a moment" : "Fly through a red envelope to start the clock"}
              {runBest > 0 && runState !== "over" ? ` · Best ${runBest}` : ""}
            </span>
          )}
          <span className={styles.runWay}>
            <span ref={runArrowRef} className={styles.runArrow} aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18">
                <path d="M12 3 L19 20 L12 16 L5 20 Z" fill="currentColor" />
              </svg>
            </span>
            <span ref={runAwayRef} data-sim-run-away />
          </span>
        </div>
      )}
      {phase !== "start" && free && runTotal > 0 && (
        <div ref={runMarkRef} className={styles.runMark} data-on="false" data-sim-run-mark aria-hidden="true">
          <span className={styles.runMarkShape} />
          <span ref={runMarkAwayRef} className={styles.runMarkAway} />
        </div>
      )}
      {phase === "running" && free && runEnd && runState === "over" && (
        <p key={runEnd.key} className={styles.runEnd} data-record={runEnd.record} data-sim-run-end aria-live="polite">
          <strong>{runEnd.all ? `All ${runEnd.found} red envelopes in ${clockTime(runEnd.time)}!` : `Time's up: ${runEnd.found} of ${runTotal} red envelopes`}</strong>
          {runEnd.medal && (
            <span className={styles.runMedal} data-medal={runEnd.medal} data-sim-run-medal>
              {runEnd.medal === "gold" ? "Gold" : runEnd.medal === "silver" ? "Silver" : "Bronze"} medal
            </span>
          )}
          <span>{runEnd.record ? "A new best. 恭喜发财!" : `Your best is ${runBest}.`}</span>
        </p>
      )}

      {phase !== "start" && phase !== "dressing" && !flying && (
        <p className={styles.ticket} data-on={ticket} data-sim-ticket aria-live="polite">
          <span className={styles.ticketStub}>Ticket</span>
          <span>One seat on the plane at the gate</span>
        </p>
      )}

      {phase !== "start" && stage === "walking" && (
        <form
          className={styles.chat}
          data-open={chatting ? "" : undefined}
          data-sim-ui
          data-sim-chat
          onSubmit={(event) => {
            event.preventDefault();
            closeChat(true);
          }}
        >
          <input
            ref={chatRef}
            className={styles.chatInput}
            type="text"
            maxLength={CHAT_LONGEST}
            placeholder="Say something, then press Enter"
            aria-label="Chat"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            tabIndex={chatting ? 0 : -1}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              closeChat(false, true);
            }}
            onBlur={() => closeChat(false)}
          />
        </form>
      )}

      {phase === "running" && stage === "walking" && chatNote !== null && !chatting && (
        <p className={styles.chatNote} role="status" data-sim-chat-note>
          {chatNote}
        </p>
      )}

      {phase === "running" && stage === "walking" && talk?.choices && (
        <TalkChoices view={talk} picked={talkPicked} usingPad={usingPad} onPoint={pointTalk} onPick={pickTalk} />
      )}

      {/* Badges just won, as Roblox announces them; held still and out of sight while paused. */}
      {toasts.length > 0 && (
        <div className={styles.toasts} data-paused={phase !== "running" ? "" : undefined} role="status">
          {toasts.map((toast) => (
            <div
              key={toast.key}
              className={styles.toast}
              data-sim-badge-toast={"badge" in toast ? toast.badge.id : undefined}
              data-sim-capture-toast={"capture" in toast ? toast.capture.capture.id : undefined}
              data-sim-relic-toast={"relic" in toast ? toast.relic.found : undefined}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget) setToasts((up) => up.filter((each) => each.key !== toast.key));
              }}
            >
              {"badge" in toast ? (
                <>
                  <Medal won className={styles.toastMedal} />
                  <span className={styles.toastWords}>
                    <span className={styles.toastTitle}>Badge Awarded</span>
                    <span className={styles.toastText}>{awardText(toast.badge)}</span>
                  </span>
                </>
              ) : "relic" in toast ? (
                <span className={styles.toastWords}>
                  <span className={styles.toastTitle}>
                    {`${toast.relic.set.name[0].toUpperCase()}${toast.relic.set.name.slice(1)} found`}
                  </span>
                  <span className={styles.toastText}>
                    {toast.relic.found} of {toast.relic.set.spots.length}, {toast.relic.where}
                  </span>
                </span>
              ) : (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser, not a file the site serves */}
                  <img className={styles.toastShot} src={toast.capture.thumb} alt="" />
                  <span className={styles.toastWords}>
                    <span className={styles.toastTitle}>Screenshot captured</span>
                    <span className={`${styles.toastText} ${styles.toastWhere}`}>Kept in Captures, on the pause menu</span>
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* The red envelopes found so far, at the left, as a Roblox "Find the..." game counts its finds. */}
      {phase !== "start" && phase !== "dressing" && stage === "walking" && hunt !== null && hunt.total > 0 && (
        <p
          className={styles.hunt}
          data-sim-hunt
          data-done={hunt.found >= hunt.total ? "" : undefined}
          aria-label={`Red envelopes found: ${hunt.found} of ${hunt.total}`}
        >
          <EnvelopeIcon key={hunt.found} className={styles.huntIcon} />
          <span className={styles.huntCount} aria-hidden="true">
            {hunt.found}
            <span className={styles.huntOf}>/{hunt.total}</span>
          </span>
        </p>
      )}

      {/* The envelope just found, opened: the blessing in it, where it was, and the count; held still and out of sight while paused. */}
      {foundCard !== null && stage === "walking" && (
        <div
          key={foundCard.key}
          className={styles.found}
          role="status"
          data-sim-found
          data-paused={phase !== "running" ? "" : undefined}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setFoundCard(null);
          }}
        >
          <span className={styles.foundCount}>
            {foundCard.find.count >= foundCard.find.total
              ? `All ${foundCard.find.total} red envelopes found!`
              : `Red envelope ${foundCard.find.count} of ${foundCard.find.total}`}
          </span>
          <span className={styles.foundHanzi} lang="zh-Hans">
            {foundCard.find.blessing.hanzi}
          </span>
          <span className={styles.foundPinyin} lang="zh-Latn-pinyin">
            {foundCard.find.blessing.pinyin}
          </span>
          <span className={styles.foundMeaning}>{foundCard.find.blessing.meaning}</span>
          <span className={styles.foundWhere}>{foundCard.find.name}</span>
        </div>
      )}

      {phase === "running" && stage === "walking" && talkNote !== null && (
        <p key={talkNote.at} className={styles.talkNote} role="status" data-sim-talk-note>
          {talkNote.text}
        </p>
      )}

      {phase === "running" && stage === "walking" && wheelOpen && (
        <EmoteWheel
          slot={wheelSlot}
          usingPad={usingPad}
          wheelRef={wheelRef}
          dotRef={wheelDotRef}
          onPoint={pointWheel}
          onPick={pickWheel}
          onClose={() => closeWheel()}
        />
      )}

      {phase !== "start" && phase !== "dressing" && phase !== "finished" && (
        <div className={styles.corner} data-sim-ui data-sim-over-view>
          {free && (
            <button type="button" className={styles.small} aria-pressed={tuningOpen} onClick={() => setTuningOpen((open) => !open)}>
              Tuning
            </button>
          )}
          {stage === "walking" && (
            <button
              type="button"
              className={styles.small}
              aria-pressed={chatting}
              data-sim-chat-button
              // The bar keeps the keys while the button is pressed, so that pressing it again closes the bar.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (chattingRef.current ? closeChat(false) : openChat())}
            >
              Chat
            </button>
          )}
          {stage === "walking" && (
            <button
              type="button"
              className={styles.small}
              aria-pressed={wheelOpen}
              data-sim-emotes-button
              onClick={() => (wheelOpenRef.current ? closeWheel() : openWheel())}
            >
              Emotes
            </button>
          )}
          <button type="button" className={styles.small} data-sim-mute onClick={() => change({ sound: !options.sound })}>
            {options.sound ? "Mute" : "Unmute"}
          </button>
          <button type="button" className={styles.small} onClick={() => go(phase === "running" ? "paused" : "running")}>
            {phase === "running" ? "Pause" : "Resume"}
          </button>
        </div>
      )}

      {phase === "running" && soundLocked && (
        <p className={styles.soundLocked} data-sim-sound-locked aria-live="polite">
          Press a key or click for sound
        </p>
      )}

      {phase === "running" && stage === "walking" && mouseWanted && !usingPad && (
        <p className={`${styles.clickToLook} ${styles.pointerOnly}`} data-sim-click-to-look aria-live="polite">
          Click to look around with the mouse
        </p>
      )}

      {/* Not while the walker's choices are up: Roblox hides its touch controls then. */}
      {phase === "running" && stage === "walking" && !talk?.choices && (
        <button
          type="button"
          className={`${styles.jump} ${styles.touchOnly}`}
          data-sim-ui
          data-sim-jump
          aria-label="Jump"
          onPointerDown={(event) => {
            // The finger stays the button's wherever it slides to, so that letting go is always heard.
            event.currentTarget.setPointerCapture(event.pointerId);
            flight.controls.setJump(true);
          }}
          onPointerUp={() => flight.controls.setJump(false)}
          onPointerCancel={() => flight.controls.setJump(false)}
          onLostPointerCapture={() => flight.controls.setJump(false)}
          onContextMenu={(event) => event.preventDefault()}
        >
          Jump
        </button>
      )}

      {phase === "running" && stage !== "boarding" && <CaptureButton onCapture={takeCapture} keyShown={!usingPad} />}

      {phase === "running" && flying && (
        <div className={`${styles.speed} ${styles.touchOnly}`} data-sim-ui data-sim-over-view>
          <SpeedButton which="faster" controls={flight.controls}>
            Faster
          </SpeedButton>
          <SpeedButton which="slower" controls={flight.controls}>
            Slower
          </SpeedButton>
        </div>
      )}

      {/* Talking has the key beside the question mark over whom E would talk to, as Roblox's dialog has X. */}
      {phase === "running" && stage === "walking" && worldPrompt !== null && (
        <ProximityPrompt
          key={worldPrompt}
          kind={worldPrompt}
          usingPad={usingPad}
          onUse={(instant) => walk?.use(instant)}
          onHold={(held) => flight.controls.setPromptHeld(held)}
          promptRef={proximityRef}
        />
      )}

      {/* What there is to do where the walker stands, said by a screen reader as it changes: the prompts are drawn in the world. */}
      {phase === "running" && stage === "walking" && (
        <p className={styles.visuallyHidden} data-sim-said-prompt aria-live="polite">
          {prompt === "ticket" || prompt === "board" || prompt === "incense" || prompt === "pet" || prompt === "talk" ? (
            <>
              {saidPrompt(prompt, promptWith)}
              <span className={styles.pointerOnly}>
                , {prompt === "incense" ? "hold " : ""}
                {usingPad ? "X" : "E"}
              </span>
            </>
          ) : null}
        </p>
      )}

      {/* Not while the walker's choices are up, which on a phone or in a narrow window would cover it. */}
      {phase === "running" && stage === "walking" && prompt === "needTicket" && !talk?.choices && (
        <div className={styles.prompt} data-sim-prompt={prompt} aria-live="polite">
          <p className={styles.promptNote}>{NEED_TICKET}</p>
        </div>
      )}

      {hotbarShown && <Hotbar slots={slots} usingPad={usingPad} onSelect={(slot) => walk?.selectSlot(slot)} />}

      {toolNoteShown && (
        <p
          key={toolNote.at}
          className={styles.toolNote}
          data-sim-tool-note={toolNote.id}
          data-over-prompt={prompt === "needTicket" ? "" : undefined}
          aria-live="polite"
        >
          {usingPad ? (
            <span>
              <Key>R2</Key> {TOOL_USES[toolNote.id].pad}
            </span>
          ) : (
            <>
              <span className={styles.pointerOnly}>{TOOL_USES[toolNote.id].pointer}</span>
              <span className={styles.touchOnly}>{options.clickToMove ? TOOL_USES[toolNote.id].tapToMove : TOOL_USES[toolNote.id].touch}</span>
            </>
          )}
        </p>
      )}

      {phase === "running" && stage === "walking" && gameLight && (
        <p className={styles.gameLight} data-light={gameLight} data-sim-game-light role="status">
          <span className={styles.gameLamp} aria-hidden="true" />
          {gameLight === "green" ? "Green light" : gameLight === "turning" ? "Turning round…" : "Red light! Freeze"}
        </p>
      )}
      {phase === "running" && !gameLight && gameEnd && (
        <p key={gameEnd.key} className={styles.gameEnd} data-kind={gameEnd.kind} data-sim-game-end aria-live="polite">
          {gameEnd.kind === "won" ? `You made it in ${gameEnd.time.toFixed(1)} seconds!` : "You were seen moving. Eliminated!"}
        </p>
      )}

      {seatNoteShown && (
        <p key={seatNote} className={styles.toolNote} data-sim-seat-note data-over-prompt={prompt === "needTicket" ? "" : undefined} aria-live="polite">
          {usingPad ? (
            <span>
              <Key>A</Key> gets you up
            </span>
          ) : (
            <>
              <span className={styles.pointerOnly}>
                <Key>Space</Key> gets you up
              </span>
              <span className={styles.touchOnly}>The jump button gets you up</span>
            </>
          )}
        </p>
      )}

      {phase === "running" && flying && !lesson && usingPad && (
        <p className={styles.hints} data-on={hintsShown} data-above="readout" aria-hidden="true">
          <span>Left stick steers</span>
          <span>Right stick looks</span>
          <span>
            <Key>R2</Key> faster
          </span>
          <span>
            <Key>L2</Key> slower
          </span>
          <span>
            <Key>Y</Key> vehicle
          </span>
          <span>
            <Key>Start</Key> pause
          </span>
        </p>
      )}

      {phase === "running" && flying && !lesson && !usingPad && (
        <p className={styles.hints} data-on={hintsShown} data-above="readout" aria-hidden="true">
          <span className={styles.pointerOnly}>
            <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key> steer
          </span>
          <span className={styles.pointerOnly}>Drag to look around</span>
          <span className={styles.pointerOnly}>
            <Key>Shift</Key> faster
          </span>
          <span className={styles.pointerOnly}>
            <Key>Space</Key> slower
          </span>
          <span className={styles.pointerOnly}>
            <Key>V</Key> vehicle
          </span>
          <span className={styles.pointerOnly}>
            <Key>Esc</Key> pause
          </span>
          <span className={styles.touchOnly}>Drag a finger to steer, hold Faster or Slower for speed</span>
        </p>
      )}

      {phase === "running" && stage === "walking" && prompt === null && !talk?.choices && !toolNoteShown && !seatNoteShown && usingPad && (
        <p className={styles.hints} data-on={hintsShown} aria-hidden="true">
          <span>Left stick moves</span>
          <span>Right stick looks</span>
          <span>
            <Key>A</Key> jump
          </span>
          <span>
            <Key>R2</Key> run
          </span>
          <span>
            <Key>LB</Key> <Key>RB</Key> tools
          </span>
          <span>
            <Key>Y</Key> emotes
          </span>
          <span>
            <Key>Start</Key> pause
          </span>
        </p>
      )}

      {phase === "running" && stage === "walking" && prompt === null && !talk?.choices && !toolNoteShown && !seatNoteShown && !usingPad && (
        <p className={styles.hints} data-on={hintsShown} aria-hidden="true">
          {options.clickToMove ? (
            <>
              <span className={styles.pointerOnly}>Right-click moves</span>
              <span className={styles.pointerOnly}>Drag looks</span>
            </>
          ) : (
            <>
              <span className={styles.pointerOnly}>
                <Key>W</Key> <Key>A</Key> <Key>S</Key> <Key>D</Key> move
              </span>
              <span className={styles.pointerOnly}>Mouse looks</span>
            </>
          )}
          <span className={styles.pointerOnly}>Scroll zooms</span>
          <span className={styles.pointerOnly}>
            <Key>Space</Key> jump
          </span>
          <span className={styles.pointerOnly}>
            <Key>Shift</Key> {options.shiftLockSwitch && !options.clickToMove ? "shift lock" : "run"}
          </span>
          <span className={styles.pointerOnly}>
            <Key>1</Key> paper plane
          </span>
          <span className={styles.pointerOnly}>
            <Key>2</Key> kite
          </span>
          <span className={styles.pointerOnly}>
            <Key>/</Key> chat
          </span>
          <span className={styles.pointerOnly}>
            <Key>.</Key> emotes
          </span>
          <span className={styles.pointerOnly}>
            <Key>Esc</Key> pause
          </span>
          <span className={styles.touchOnly}>
            {options.clickToMove
              ? "Tap where to go, drag to look, pinch to zoom; with the paper plane out, a two-finger tap throws it"
              : "Left thumb moves, drag elsewhere to look, pinch to zoom, tap the plane below to throw one"}
          </span>
        </p>
      )}

      {tuningOpen && free && <TuningPanel key={options.vehicle} flight={flight} onClose={() => setTuningOpen(false)} />}

      {phase === "start" && (
        <div className={styles.centre} data-aside={walk ? "true" : undefined}>
          <section className={styles.card} data-sim-ui data-sim-start role="dialog" aria-labelledby="fly-start-title">
            <h1 id="fly-start-title" className={styles.title}>
              {level?.name ?? sim.world.name}
            </h1>
            <p className={styles.lead}>
              {walk
                ? `Take a ticket at the booth${sim.world.walk ? ` ${boothSide(sim.world.walk)}` : ""}, climb the stairs to the gate and board the plane waiting there, then fly where you like or race a course.${huntLine(hunt)}`
                : level
                  ? "Fly where you like, or pick a course and race the clock."
                  : "A plain test valley for tuning how flying feels."}
            </p>
            <PilotLine naming={naming} onEnter={() => (listing ? settleName() : go("running"))} />
            {level && !listing && (
              <>
                {newcomer && <SchoolList current={level.id} flying={undefined} onPick={startLesson} onLeave={settleName} />}
                <DailyCard current={level.id} onPick={startCourse} onLeave={settleName} />
                <PilotPanel name={naming.pilot?.name} />
                <LevelList current={level.id} onLeave={settleName} />
                {!newcomer && <SchoolList current={level.id} flying={undefined} onPick={startLesson} onLeave={settleName} />}
              </>
            )}
            {listing ? (
              <>
                <CloseCallCard flight={flight} onPick={startScore} />
                <CourseList flight={flight} onPick={startCourse} />
              </>
            ) : usingPad ? (
              <PadControlsList walking={walk !== null} hovers={hovers} seats={seatsHere} />
            ) : walk ? (
              <WalkControlsList shiftLock={options.shiftLockSwitch} clickToMove={options.clickToMove} seats={seatsHere} />
            ) : (
              <ControlsList hovers={hovers} />
            )}
            <div className={styles.actions}>
              <button type="button" ref={startRef} data-sim-begin className={`${styles.button} ${styles.primary}`} onClick={() => go("running")}>
                {walk ? "Start walking" : "Start flying"}
              </button>
              {flight.courses.length > 0 && (
                <button type="button" className={styles.button} data-sim-courses-open aria-expanded={listing} onClick={() => setListing(!listing)}>
                  Courses
                </button>
              )}
              {!listing && <span className={`${styles.aside} ${usingPad ? "" : styles.pointerOnly}`}>{usingPad ? "or press A" : naming.asking ? "or press Enter" : "or press any key"}</span>}
              {walk && stage === "walking" && (
                <button type="button" className={`${styles.button} ${styles.end}`} data-sim-avatar-open onClick={openAvatar}>
                  Avatar
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {phase === "dressing" && walk && avatar && (
        <AvatarEditor
          avatar={avatar}
          onChange={wear}
          onDone={closeAvatar}
          usingPad={usingPad}
          panelRef={avatarRef}
          doneClassName={`${styles.button} ${styles.primary}`}
          onKeyDown={(event) => {
            // The arrows move between the editor's tabs and tiles, as the D-pad does, rather than turning the view.
            const way = ARROW_WAYS[event.key];
            if (!way || event.metaKey || event.ctrlKey || event.altKey) return;
            event.preventDefault();
            event.stopPropagation();
            moveOnCard(event.currentTarget, way);
          }}
        />
      )}

      {phase === "paused" && !flying && respawnAsked && (
        <div className={styles.centre}>
          <section className={styles.card} data-sim-ui data-sim-respawn role="alertdialog" aria-labelledby="fly-respawn-title" aria-describedby="fly-respawn-ask">
            <h1 id="fly-respawn-title" className={styles.title}>
              Respawn
            </h1>
            <p id="fly-respawn-ask" className={styles.lead}>
              Are you sure you want to respawn your character? You go back to the start without your ticket.
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className={`${styles.button} ${styles.primary}`}
                autoFocus
                data-sim-respawn-yes
                onClick={() => {
                  walk?.respawn();
                  go("running");
                }}
              >
                Respawn
              </button>
              <button type="button" className={styles.button} data-sim-respawn-no onClick={() => setRespawnAsked(false)}>
                Don&apos;t Respawn
              </button>
            </div>
          </section>
        </div>
      )}

      {phase === "paused" && !flying && !respawnAsked && (
        <div className={styles.centre} inert={viewing !== null}>
          <section className={styles.card} data-sim-ui data-sim-pause role="dialog" aria-labelledby="fly-pause-title">
            <h1 id="fly-pause-title" className={styles.title}>
              Paused
            </h1>
            <div className={styles.actions}>
              <button type="button" className={`${styles.button} ${styles.primary}`} autoFocus onClick={() => go("running")}>
                Resume
              </button>
              <button type="button" className={styles.button} data-sim-respawn-ask disabled={fallen} onClick={() => setRespawnAsked(true)}>
                Respawn
              </button>
              {walk && (
                <button type="button" className={styles.button} data-sim-avatar-open onClick={openAvatar}>
                  Avatar
                </button>
              )}
            </div>

            <PilotLine menu naming={naming} onEnter={settleName} />

            <div className={styles.slider}>
              <label htmlFor="fly-look-speed">Look speed</label>
              <input
                id="fly-look-speed"
                type="range"
                min={LOOK_SPEEDS.least}
                max={LOOK_SPEEDS.most}
                step={0.1}
                value={options.lookSpeed}
                onChange={(event) => change({ lookSpeed: Number(event.target.value) })}
              />
              <output htmlFor="fly-look-speed">{options.lookSpeed.toFixed(1)}×</output>
            </div>
            <label className={styles.check}>
              <input type="checkbox" checked={options.sound} onChange={(event) => change({ sound: event.target.checked })} />
              Sound
            </label>
            {walk && (
              <label className={styles.check} data-sim-click-to-move>
                <input type="checkbox" checked={options.clickToMove} onChange={(event) => change({ clickToMove: event.target.checked })} />
                <span>
                  <span className={styles.pointerOnly}>
                    Click to Move <span className={styles.checkNote}>A right click walks you there, and the mouse stays free</span>
                  </span>
                  <span className={styles.touchOnly}>
                    Tap to Move <span className={styles.checkNote}>A tap walks you there, in place of the thumbstick</span>
                  </span>
                </span>
              </label>
            )}
            {walk && (
              <div className={styles.pointerOnly}>
                <label className={styles.check} data-sim-shift-lock-switch>
                  <input
                    type="checkbox"
                    checked={options.shiftLockSwitch && !options.clickToMove}
                    disabled={options.clickToMove}
                    onChange={(event) => change({ shiftLockSwitch: event.target.checked })}
                  />
                  <span>
                    Shift Lock Switch{" "}
                    <span className={styles.checkNote}>
                      {options.clickToMove ? "Not with Click to Move, as in Roblox" : "Shift turns Shift Lock on and off instead of running"}
                    </span>
                  </span>
                </label>
              </div>
            )}
            {walk && hunt !== null && hunt.total > 0 && (
              <div className={styles.huntRow} data-sim-hunt-row>
                <EnvelopeIcon className={styles.huntRowIcon} />
                <span>
                  Red envelopes <span className={styles.badgesCount}>{`${hunt.found} of ${hunt.total} found`}</span>
                </span>
                {hunt.found > 0 && (
                  <button
                    type="button"
                    className={styles.link}
                    data-sim-hide-envelopes
                    onClick={() => {
                      walk.hideEnvelopes();
                      setHunt(walk.envelopeCount());
                      setFoundCard(null);
                    }}
                  >
                    Hide them again
                  </button>
                )}
              </div>
            )}
            {walk && <BadgeList badges={walk.badgeList()} />}
            {captureList}
            {level && <PilotPanel name={naming.pilot?.name} />}
            {level && <LevelList current={level.id} />}

            {usingPad ? (
              <PadControlsList walking hovers={false} seats={seatsHere} />
            ) : (
              <WalkControlsList paused shiftLock={options.shiftLockSwitch} clickToMove={options.clickToMove} seats={seatsHere} />
            )}

            <div className={styles.links}>
              <a className={styles.link} href="/">
                Back to the main page
              </a>
            </div>
          </section>
        </div>
      )}

      {phase === "paused" && flying && (
        <div className={styles.centre} inert={viewing !== null}>
          <section className={styles.card} data-sim-ui data-sim-pause role="dialog" aria-labelledby="fly-pause-title">
            <h1 id="fly-pause-title" className={styles.title}>
              Paused
            </h1>
            <div className={styles.actions}>
              <button type="button" className={`${styles.button} ${styles.primary}`} autoFocus onClick={() => go("running")}>
                Resume
              </button>
              <button
                type="button"
                className={styles.button}
                data-sim-restart
                disabled={onCourse !== null && !mayBeginNow(onCourse.course)}
                onClick={() => {
                  flight.reset();
                  go("running");
                }}
              >
                {lesson ? "Restart the lesson" : onCourse ? "Restart the course" : scoring ? "Restart the run" : "Start again"}
              </button>
              {!free && (
                <button type="button" className={styles.button} data-sim-free-flight onClick={freeFlight}>
                  Free flight
                </button>
              )}
              {walk && (
                <button
                  type="button"
                  className={styles.button}
                  data-sim-walk-again
                  onClick={() => {
                    walk.restart();
                    go("running");
                  }}
                >
                  Walk from the plaza again
                </button>
              )}
            </div>

            <PilotLine menu naming={naming} onEnter={settleName} />

            {level && <PilotPanel name={naming.pilot?.name} />}

            {level && <DailyCard current={level.id} onPick={startCourse} />}

            <CloseCallCard flight={flight} onPick={startScore} />

            <CourseList flight={flight} onPick={startCourse} />

            {level && <SchoolList current={level.id} flying={lesson?.course.id} onPick={startLesson} />}

            {level && <LevelList current={level.id} />}

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Vehicle</span>
              <div className={styles.segmented} role="group" aria-label="Vehicle">
                {vehicleIds.map((id) => (
                  <button key={id} type="button" aria-pressed={options.vehicle === id} disabled={onCourse?.course.vehicle !== undefined} onClick={() => flight.setVehicle(id)}>
                    {vehicles[id].name}
                  </button>
                ))}
              </div>
            </div>
            {onCourse && <p className={styles.fieldNote}>{onCourse.course.vehicle ? `This one is flown in the ${vehicles[onCourse.course.vehicle].name.toLowerCase()}.` : "Another vehicle restarts the course."}</p>}
            {scoring > 0 && <p className={styles.fieldNote}>Another vehicle restarts the run.</p>}
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={options.invertPitch}
                onChange={(event) => change({ invertPitch: event.target.checked })}
              />
              Invert up and down
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={options.sound} onChange={(event) => change({ sound: event.target.checked })} />
              Sound
            </label>
            <BadgeList badges={(walk?.badgeList() ?? ownBadges?.list())!} />
            {captureList}

            {usingPad ? <PadControlsList walking={false} hovers={hovers} /> : <ControlsList hovers={hovers} paused contest={onCourse ? "course" : scoring ? "run" : null} />}

            <div className={styles.links}>
              {!free ? (
                <span className={styles.fieldLabel} data-sim-tuning-off>
                  No tuning on a {onCourse ? "course" : "score run"}: all fly it as shipped
                </span>
              ) : (
                <button type="button" className={styles.link} onClick={() => setTuningOpen((open) => !open)}>
                  {tuningOpen ? "Hide the tuning panel" : "Show the tuning panel"}
                </button>
              )}
              <a className={styles.link} href="/">
                Back to the main page
              </a>
            </div>
          </section>
        </div>
      )}

      {phase === "finished" && onCourse && courseEnd && (
        <div className={styles.centre}>
          {lesson ? (
            <LessonEnd lesson={lesson} onPick={startLesson} onLeave={freeFlight} />
          ) : isDaily(onCourse.course.id) ? (
            <DailyEnd course={onCourse.course} end={courseEnd} posting={postingRef.current} onPick={startCourse} onLeave={freeFlight} />
          ) : finale ? (
            <GameEnd onFly={freeFlight} onRun={() => setFinale(false)} />
          ) : (
            <CourseEnd flight={flight} course={onCourse.course} end={courseEnd} posting={postingRef.current} onPick={startCourse} onLeave={freeFlight} />
          )}
        </div>
      )}

      {phase === "finished" && scoring > 0 && scoreEnd && (
        <div className={styles.centre}>
          <ScoreEnd flight={flight} result={scoreEnd} posting={postingRef.current} onPick={startScore} onLeave={freeFlight} />
        </div>
      )}

      {phase === "paused" && viewing !== null && captures.length > 0 && (
        <CaptureViewer
          captures={captures}
          index={viewing}
          onIndex={(n) => {
            viewingRef.current = n;
            setViewing(n);
          }}
          onClose={closeViewer}
          onDelete={deleteCapture}
          title={sim.world.name}
        />
      )}
    </div>
  );
}
