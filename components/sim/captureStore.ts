/**
 * The captures taken on visits to the simulator, kept as Roblox's Captures keeps a player's screenshots: each a JPEG
 * of the view as it was drawn (Sim.capture), with a small copy for the gallery, kept in the browser (IndexedDB)
 * between visits as Roblox keeps them in its app's storage, newest first. Roblox names no limit, but a browser's
 * storage has one, so the oldest goes once there are MOST_CAPTURES. Where the browser keeps nothing (no IndexedDB,
 * a private window that refuses it, or a full disk), they are kept for this visit only.
 */

/** The most captures kept: one more and the oldest goes. */
export const MOST_CAPTURES = 30;
/** The gallery's small copies are this many pixels across (twice the width they are shown at, for sharp screens). */
const THUMB_WIDTH = 640;
const THUMB_QUALITY = 0.82;

export interface Capture {
  /** Unique: when it was taken and a random tail. */
  id: string;
  /** When it was taken (ms since 1970). */
  at: number;
  /** The world it was taken in (its id, as "zhangjiajie"), for the name of the file it is saved as. */
  world: string;
  /** The picture's size, in pixels. */
  width: number;
  height: number;
  image: Blob;
  thumb: Blob;
}

const DATABASE = "fly-captures";
const STORE = "captures";

/** Waits for a request to IndexedDB to finish. */
function finished<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Waits for a transaction to be written. */
function written(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DATABASE, 1);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

/** True for something read back from storage that has what a capture has. */
function isCapture(value: unknown): value is Capture {
  const capture = value as Capture;
  return (
    typeof capture === "object" &&
    capture !== null &&
    typeof capture.id === "string" &&
    typeof capture.at === "number" &&
    typeof capture.world === "string" &&
    capture.image instanceof Blob &&
    capture.thumb instanceof Blob
  );
}

const newestFirst = (a: Capture, b: Capture) => b.at - a.at;

export class CaptureStore {
  private readonly database = openDatabase();
  /** Every capture, newest first. Changes go here at once and to the database after. */
  private captures: Capture[] = [];
  private loaded: Promise<Capture[]> | null = null;

  /** Every capture kept, newest first. */
  load(): Promise<Capture[]> {
    this.loaded ??= this.read();
    return this.loaded;
  }

  private async read(): Promise<Capture[]> {
    try {
      const database = await this.database;
      if (database) {
        const stored = await finished(database.transaction(STORE, "readonly").objectStore(STORE).getAll());
        this.captures = stored.filter(isCapture).sort(newestFirst);
      }
    } catch {
      // Nothing kept can be read: start with none.
    }
    return [...this.captures];
  }

  /** Keeps a new capture, letting the oldest go past MOST_CAPTURES. Returns every capture kept, newest first. */
  async add(capture: Capture): Promise<Capture[]> {
    await this.load();
    this.captures = [capture, ...this.captures].sort(newestFirst);
    const gone = this.captures.splice(MOST_CAPTURES);
    await this.write((store) => {
      store.put(capture);
      for (const old of gone) store.delete(old.id);
    });
    return [...this.captures];
  }

  /** Lets a capture go. Returns every capture kept, newest first. */
  async remove(id: string): Promise<Capture[]> {
    await this.load();
    this.captures = this.captures.filter((capture) => capture.id !== id);
    await this.write((store) => store.delete(id));
    return [...this.captures];
  }

  /** Makes a change in the database. If it cannot, the captures are kept here, for this visit. */
  private async write(change: (store: IDBObjectStore) => void): Promise<void> {
    try {
      const database = await this.database;
      if (!database) return;
      const transaction = database.transaction(STORE, "readwrite");
      change(transaction.objectStore(STORE));
      await written(transaction);
    } catch {
      // Full, or refused: the capture stays in the list for this visit.
    }
  }
}

/** A capture of `image`, the view as Sim.capture took it in world `world`, with its small copy for the gallery. Null if the picture cannot be read. */
export async function makeCapture(image: Blob, world: string, at = Date.now()): Promise<Capture | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(image);
  } catch {
    return null;
  }
  const { width, height } = bitmap;
  const scale = Math.min(1, THUMB_WIDTH / width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (context) {
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close();
  const thumb = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", THUMB_QUALITY));
  return {
    id: `${at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at,
    world,
    width,
    height,
    image,
    thumb: thumb ?? image,
  };
}

const twoDigits = (n: number) => String(n).padStart(2, "0");

/** The name a capture is saved under: the world and when it was taken, as "zhangjiajie-2026-12-10-051233.jpg". */
export function captureFileName(capture: Pick<Capture, "world" | "at" | "image">): string {
  const date = new Date(capture.at);
  const day = `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  const time = `${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}${twoDigits(date.getSeconds())}`;
  const kind = capture.image.type === "image/png" ? "png" : "jpg";
  return `${capture.world || "capture"}-${day}-${time}.${kind}`;
}
