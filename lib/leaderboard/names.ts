/** The rules for a pilot's name, the same in the page and on the server. Imports nothing, so both can have it. */

/** What a name can be, as the page says it. */
export const NAME_RULE = "2 to 16 letters, digits, spaces, _\u00a0or\u00a0-";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Letters of any script with the marks some of them are written with, but not enough marks to run over the lines around.
const NAME = /^(?:[\p{L}\p{Nd}]\p{M}{0,3}|[ _-])+$/u;
/** Letters that draw nothing, such as the Hangul filler: a name of them would look empty. */
const UNSEEN = /\p{Default_Ignorable_Code_Point}/u;

export function isPilotId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** The name as it is kept (trimmed, with single spaces), or null if it is not one. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  const length = [...name].length;
  return length >= 2 && length <= 16 && NAME.test(name) && !UNSEEN.test(name) ? name : null;
}

/** The name of a pilot who gave none, such as "Pilot 4821": always the same for the same id. */
export function generatedName(pilotId: string): string {
  return `Pilot ${1000 + (parseInt(pilotId.slice(0, 8), 16) % 9000)}`;
}
