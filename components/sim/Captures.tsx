"use client";

/**
 * Captures, as Roblox has them: a camera button at the right of the view (and C) takes a screenshot of the view
 * without the page's buttons, bubbles and prompts in it, and the pause menu keeps every capture in a gallery. A
 * capture picked from it opens in a viewer, as Roblox's carousel, that goes through them one by one and saves,
 * shares or deletes the one shown. The pictures themselves are taken by the simulator (Sim.capture) and kept in the
 * browser (./captureStore.ts).
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { CaptureStore, captureFileName, makeCapture, type Capture } from "./captureStore";
import styles from "./Captures.module.css";

/** A capture as the page shows it: the capture and the address of its small copy. */
export interface CaptureView {
  capture: Capture;
  thumb: string;
}

/** A swipe across the picture in the viewer at least this long (CSS pixels), and more across than up or down, goes to the next one. */
const SWIPE = 40;

/** When a capture was taken, as the viewer and the gallery say it: "Dec 10, 2026, 5:12 AM" in the visitor's own way. */
export function takenAt(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The captures kept, newest first, with what keeps them: `add` makes a capture of the picture `Sim.capture` took and
 * keeps it, `remove` lets one go. The small copies' addresses are made as captures come and let go as they go.
 */
export function useCaptures(world: string): {
  captures: readonly CaptureView[];
  add(image: Blob): Promise<CaptureView | null>;
  remove(id: string): Promise<void>;
} {
  const storeRef = useRef<CaptureStore | null>(null);
  const thumbs = useRef(new Map<string, string>());
  const [captures, setCaptures] = useState<readonly CaptureView[]>([]);

  /** Shows `list`, making addresses for captures new to it and letting go of those of captures gone from it. */
  const show = useCallback((list: readonly Capture[]) => {
    const kept = new Set(list.map((capture) => capture.id));
    for (const [id, url] of thumbs.current) {
      if (kept.has(id)) continue;
      URL.revokeObjectURL(url);
      thumbs.current.delete(id);
    }
    const views = list.map((capture) => {
      let thumb = thumbs.current.get(capture.id);
      if (thumb === undefined) {
        thumb = URL.createObjectURL(capture.thumb);
        thumbs.current.set(capture.id, thumb);
      }
      return { capture, thumb };
    });
    setCaptures(views);
    return views;
  }, []);

  useEffect(() => {
    const store = new CaptureStore();
    storeRef.current = store;
    let live = true;
    void store.load().then((list) => {
      if (live) show(list);
    });
    const urls = thumbs.current;
    return () => {
      live = false;
      storeRef.current = null;
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [show]);

  const add = useCallback(
    async (image: Blob) => {
      const store = storeRef.current;
      const capture = await makeCapture(image, world);
      if (!store || !capture || storeRef.current !== store) return null;
      const views = show(await store.add(capture));
      return views.find((view) => view.capture.id === capture.id) ?? null;
    },
    [world, show],
  );

  const remove = useCallback(
    async (id: string) => {
      const store = storeRef.current;
      if (!store) return;
      const list = await store.remove(id);
      if (storeRef.current === store) show(list);
    },
    [show],
  );

  return { captures, add, remove };
}

/** A camera, for the capture button and the gallery's empty line. */
export function CameraIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M8.6 6.2 10 4.3h4l1.4 1.9h3.1a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V8.2a2 2 0 0 1 2-2z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12.8" r="3.7" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

/**
 * Roblox's capture button, at the right of the view: a click or a tap takes a capture. With a mouse and keys it
 * names its key, C, in its corner, as Roblox's hotbar names the keys of its slots.
 */
export function CaptureButton({ onCapture, keyShown }: { onCapture: () => void; keyShown: boolean }) {
  return (
    <button
      type="button"
      className={styles.button}
      data-sim-ui
      data-sim-capture
      data-sim-over-view
      aria-label="Capture"
      title={keyShown ? "Capture (C)" : "Capture"}
      onClick={onCapture}
      onContextMenu={(event) => event.preventDefault()}
    >
      <CameraIcon className={styles.buttonIcon} />
      {keyShown && (
        <span className={styles.buttonKey} aria-hidden="true">
          C
        </span>
      )}
    </button>
  );
}

/** The screen going white for a moment as a capture is taken, as a camera's flash. A new `key` flashes again. */
export function CaptureFlash() {
  return <div className={styles.flash} aria-hidden="true" data-sim-capture-flash />;
}

/**
 * The captures on the pause menu, as Roblox's menu has them: folded to a line that counts them, and opened to show
 * each, newest first; a click, a tap or A on one opens it in the viewer. The look of the folded line is the badge
 * list's, whose class names are given.
 */
export function CaptureList({
  captures,
  open,
  onToggle,
  onPick,
  how,
  classes,
}: {
  captures: readonly CaptureView[];
  open: boolean;
  onToggle(open: boolean): void;
  onPick(index: number): void;
  /** How to take one and where they are kept, for the line shown while there are none. */
  how: ReactNode;
  classes: { details: string; summary: string; count: string };
}) {
  return (
    <details className={classes.details} data-sim-captures open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      <summary className={classes.summary}>
        Captures <span className={classes.count}>{captures.length === 0 ? "none yet" : String(captures.length)}</span>
      </summary>
      {captures.length === 0 ? (
        <p className={styles.empty}>
          <CameraIcon className={styles.emptyIcon} />
          <span>{how}</span>
        </p>
      ) : (
        <ul className={styles.grid}>
          {captures.map(({ capture, thumb }, index) => (
            <li key={capture.id}>
              <button
                type="button"
                className={styles.tile}
                data-sim-capture-tile={capture.id}
                aria-label={`Capture, ${takenAt(capture.at)}`}
                onClick={() => onPick(index)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser, not a file the site serves */}
                <img src={thumb} alt="" width={capture.width} height={capture.height} draggable={false} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function ChevronIcon({ way }: { way: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.chevron}>
      <path d={way === "left" ? "M14.5 5.5 8 12l6.5 6.5" : "M9.5 5.5 16 12l-6.5 6.5"} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SaveIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.toolIcon}>
      <path d="M12 4v10.5m0 0-4.2-4.2m4.2 4.2 4.2-4.2M5 15.5V19h14v-3.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.toolIcon}>
      <path d="M12 14.5V3.8m0 0L7.8 8m4.2-4.2L16.2 8M8.5 11H6v9h12v-9h-2.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.toolIcon}>
      <path d="M4.5 7h15M9.5 7V4.8h5V7M6.8 7l.9 12.2h8.6l.9-12.2M10.2 10.5v5.5m3.6-5.5v5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The capture as a file, for sharing. */
function captureFile(capture: Capture): File {
  return new File([capture.image], captureFileName(capture), { type: capture.image.type || "image/jpeg" });
}

/** Whether the browser can hand a picture to the device's own sharing (a phone's share sheet), as Roblox shares captures on phones. */
function canShare(capture: Capture): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [captureFile(capture)] });
  } catch {
    return false;
  }
}

/**
 * One capture at a time over the whole view, as Roblox's carousel shows them: when it was taken and which of how
 * many it is, the picture as large as fits, arrows (and the arrow keys, and a swipe) to the newer and older ones,
 * and under it Save, Share where the device can, and Delete, which asks first. Back, Esc or B goes back to the
 * pause menu.
 */
export function CaptureViewer({
  captures,
  index,
  onIndex,
  onClose,
  onDelete,
  title,
  viewerRef,
}: {
  captures: readonly CaptureView[];
  index: number;
  onIndex(index: number): void;
  onClose(): void;
  onDelete(id: string): void;
  /** What a shared capture is called: the world's name. */
  title: string;
  viewerRef?: RefObject<HTMLDivElement | null>;
}) {
  const view = captures[Math.min(index, captures.length - 1)];
  const capture = view?.capture ?? null;
  const [url, setUrl] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const shareable = useMemo(() => (capture ? canShare(capture) : false), [capture]);

  // The full picture's address, made for the capture shown and let go when it changes.
  useEffect(() => {
    if (!capture) return;
    const made = URL.createObjectURL(capture.image);
    setUrl(made);
    setAsking(false);
    setNote(null);
    return () => URL.revokeObjectURL(made);
  }, [capture]);

  // Back has the keys as the viewer opens, so that Enter or A does nothing rash and the arrows go through the captures.
  useEffect(() => {
    backRef.current?.focus();
  }, []);

  // While Delete asks, Keep has the keys, as Roblox's questions put the safe answer first.
  useEffect(() => {
    if (asking) keepRef.current?.focus();
  }, [asking]);

  const step = useCallback(
    (by: number) => {
      const next = Math.min(index, captures.length - 1) + by;
      if (next >= 0 && next < captures.length) onIndex(next);
    },
    [index, captures.length, onIndex],
  );

  // The arrow keys go through the captures wherever the keys are, as after a click has let go of a button.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  if (!capture || !view) return null;

  const share = async () => {
    try {
      await navigator.share({ files: [captureFile(capture)], title });
    } catch (error) {
      // Closing the share sheet without sharing is no failure.
      if (!(error instanceof DOMException && error.name === "AbortError")) setNote("This browser could not share the picture. Save it instead.");
    }
  };

  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") return;
    swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: ReactPointerEvent) => {
    const from = swipe.current;
    swipe.current = null;
    if (!from || from.id !== event.pointerId) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    // A swipe to the left brings the next (older) one in from the right, as on a phone.
    if (Math.abs(dx) >= SWIPE && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

  const when = takenAt(capture.at);
  const shown = Math.min(index, captures.length - 1);
  return (
    <div
      ref={viewerRef}
      className={styles.viewer}
      data-sim-ui
      data-sim-capture-viewer
      role="dialog"
      aria-modal="true"
      aria-label="Capture"
    >
      <div className={styles.bar}>
        <button ref={backRef} type="button" className={styles.back} data-sim-capture-back onClick={onClose}>
          <ChevronIcon way="left" />
          Captures
        </button>
        <span className={styles.where} aria-live="polite">
          <time dateTime={new Date(capture.at).toISOString()}>{when}</time>
          <span className={styles.count}>
            {shown + 1} of {captures.length}
          </span>
        </span>
      </div>

      <div className={styles.stage} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => (swipe.current = null)}>
        {url !== null && (
          // eslint-disable-next-line @next/next/no-img-element -- a picture made in the browser, not a file the site serves
          <img
            key={capture.id}
            className={styles.image}
            src={url}
            alt={`The view, captured ${when}`}
            width={capture.width}
            height={capture.height}
            draggable={false}
            data-sim-capture-image={capture.id}
          />
        )}
        {captures.length > 1 && (
          <>
            <button type="button" className={`${styles.arrow} ${styles.newer}`} aria-label="Newer capture" disabled={shown === 0} data-sim-capture-newer onClick={() => step(-1)}>
              <ChevronIcon way="left" />
            </button>
            <button
              type="button"
              className={`${styles.arrow} ${styles.older}`}
              aria-label="Older capture"
              disabled={shown === captures.length - 1}
              data-sim-capture-older
              onClick={() => step(1)}
            >
              <ChevronIcon way="right" />
            </button>
          </>
        )}
      </div>

      <div className={styles.tools}>
        {asking ? (
          <>
            <span className={styles.ask} role="alert">
              Delete this capture? It cannot be brought back.
            </span>
            <button
              type="button"
              className={`${styles.tool} ${styles.danger}`}
              data-sim-capture-delete-yes
              onClick={() => {
                setAsking(false);
                onDelete(capture.id);
                backRef.current?.focus();
              }}
            >
              <TrashIcon />
              Delete
            </button>
            <button ref={keepRef} type="button" className={styles.tool} data-sim-capture-keep onClick={() => setAsking(false)}>
              Keep
            </button>
          </>
        ) : (
          <>
            <a className={styles.tool} href={url ?? undefined} download={captureFileName(capture)} data-sim-capture-save>
              <SaveIcon />
              Save
            </a>
            {shareable && (
              <button type="button" className={styles.tool} data-sim-capture-share onClick={() => void share()}>
                <ShareIcon />
                Share
              </button>
            )}
            <button type="button" className={styles.tool} data-sim-capture-delete onClick={() => setAsking(true)}>
              <TrashIcon />
              Delete
            </button>
          </>
        )}
        {note !== null && (
          <span className={styles.note} role="status">
            {note}
          </span>
        )}
      </div>
    </div>
  );
}
