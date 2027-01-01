/**
 * Names the leaderboard does not show. Only the server imports this. A wrong guess costs a visitor no more than a
 * generated name in place of theirs.
 *
 * shortcut: a short English list, and look-alike letters of other scripts get past it; replace it with a moderation
 * service or a way to report a name if the board is abused.
 */

/** Blocked wherever they come in a word: no harmless one has them in it. */
const ANYWHERE = ["fuck", "nigger", "nigga", "faggot", "bitch", "whore", "asshole", "wetback", "tranny", "hitler", "pussy", "motherf", "jerkoff", "blowjob", "dildo"];
/** Blocked only as a word, as they are parts of harmless ones (Scunthorpe, Matsushita, therapist, Siriporn). */
const WHOLE = ["shit", "shitty", "cunt", "retard", "rapist", "porn"];
/** Likewise (class, Dickens, raccoon), and short enough to turn up where two harmless words meet, as in "Ana L". */
const SHORT = ["ass", "fag", "dick", "cock", "cum", "slut", "spic", "chink", "coon", "kike", "gook", "paki", "rape", "nazi", "penis", "vagina", "twat", "wank", "wanker", "tit", "tits", "anal", "kkk"];

/** Any of the words, with any of their letters drawn out, as in "fuuuck". */
const any = (words: string[]) => `(?:${words.map((word) => word.replace(/(.)\1*/g, (run) => `${run}+`)).join("|")})`;
/** The same as a whole word, with what is often put before or after one. */
const whole = (words: string[]) => new RegExp(`^(?:bull|dumb|dip|horse|fat)?${any(words)}(?:s|head|face|hole|bag|wad)?$`);
const inWord = new RegExp(any(ANYWHERE));
const asWord = whole([...WHOLE, ...SHORT]);
const asName = whole([...ANYWHERE, ...WHOLE]);

/** Dick as a first name, as in "Dick Van Dyke". */
const FIRST_NAME = /^dick(?=$| (?!head|face))/;
/** The gap between two letters that stand by themselves, as in "f u c k". */
const SPACED_OUT = /(?<=(?:^|[ _-]).)[ _-]+(?=.(?:[ _-]|$))/gu;

const LEET: Readonly<Record<string, string>> = { 0: "o", 2: "z", 3: "e", 4: "a", 5: "s", 6: "g", 7: "t", 8: "b", 9: "g" };

export function isBlocked(name: string): boolean {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(FIRST_NAME, "").replace(SPACED_OUT, "");
  // Digits by themselves are a number. Among letters a 1 stands for an i or an l, or they are a number too, as in "ass99".
  const words = plain.split(/[ _-]+/).filter((word) => !/^\d*$/.test(word));
  const readings = [...["i", "l"].map((one) => (digit: string) => (digit === "1" ? one : LEET[digit])), () => ""];
  return readings.some((letter) => {
    const read = words.map((word) => word.replace(/[0-9]/g, letter));
    return asName.test(read.join("")) || read.some((word) => inWord.test(word) || asWord.test(word));
  });
}
