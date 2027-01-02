/**
 * The simulator's sounds, made in the browser with the Web Audio API from
 * noise and plain waves: nothing is loaded, and none of it is Roblox's own.
 *
 * On foot the walker's sounds follow Roblox's own rules for its characters
 * (its RbxCharacterSounds script): steps while they walk on the ground, a
 * sound as they leave the ground in a jump, and a thud on landing only from a
 * fall fast enough to hurt, faster than 75 studs a second. A plain jump comes
 * down with its steps, not a thud. Here the steps fall as the drawn feet do,
 * where Roblox loops a recording of footsteps. Beyond Roblox's: a chime as
 * the ticket is taken, a rush of air as the view fades for boarding, a
 * breeze under everything, and the plane waiting at the gate idling, louder
 * the nearer the camera comes, which runs up to full power on its run from
 * the gate. A paper plane swishes from the hand and taps down on the stone.
 * Incense offered at the gate's burner catches with a breath of flame, and
 * as it is planted the burner rings like a bronze bowl struck softly. The
 * walker's cat meows now and then, and purrs when it is petted. Reset, the
 * walker falls apart with an "oof" (a grunt of our own, not Roblox's
 * recording), their head knocking on the stone as it bounces and their body
 * thumping down. A red envelope found rings a quick run of bells going up,
 * over the rustle of its paper. The kite's reel clicks as its line runs off
 * or is wound in, and a tug on the line twangs it. A capture of the view
 * clicks like a camera's shutter. The wind bells under the gate's eaves
 * ring as their clappers strike them, and the walker sits down on a seat
 * with a soft thump.
 * In the air the plane's engine follows the throttle and the
 * speed, every vehicle has the wind, rising with the airspeed, and rock
 * scrapes or crashes. Over the glacier the ice creaks and cracks, far off now
 * and then and close by where some of it is about to fall. Over the warzone guns are heard far off; near by shells burst, a
 * ship's horn sounds and her guns go off, and a fighter howls down and fires.
 *
 * A browser lets a page make sound only once the visitor has clicked, tapped
 * or pressed a key on it, so nothing is made until `unlock()` is called from
 * inside such an event (starting the visit does it). Muted, nothing is made
 * at all; paused, the steady sounds fade out; with the page hidden the sound
 * stops until it is shown again.
 *
 * Each sound is built by a function that only needs somewhere to play
 * (`Voice`), so a script can also play one into an OfflineAudioContext and
 * look at what it makes (`renderSound`, behind `__sim.sound`).
 */

import { createRng } from "../core/rng";

/** Where a sound is played: a context, the node it goes into, when it starts (s, on the context's clock), and some white noise to draw on. */
interface Voice {
  context: BaseAudioContext;
  out: AudioNode;
  at: number;
  noise: AudioBuffer;
  /** 0 to 1, from the simulator's own seed: what makes each time a little different. */
  random: () => number;
}

/**
 * The one-off sounds, by name, and what the number played with each means: for "step" how fast the walker goes,
 * 0 at a walk to 1 at a run; for "land" the speed they come down at (m/s); for "scrape" and "crash" the vehicle's
 * speed (m/s); for "paper", a paper plane coming down or striking something, "meow", and "bonk" and "thump", the
 * walker's head and body striking the floor as they fall apart, and "bell", a wind bell's clapper striking it, how
 * loud, 0 to 1; for "crunch" and "munch", a bite of a tanghulu and of a sweet potato, how much is left after it, 0 to
 * 1; for "creak", ice working under its own weight, and for all that is fired ("far guns" to "rounds"), how loud, 0 to 1; for "reel", the kite's line running off its reel or onto it, how long it runs, 0 to 1 (a second and a
 * half). The others take none.
 */
export type SoundName = "step" | "jump" | "land" | "chime" | "rush" | "scrape" | "crash" | "toss" | "paper" | "light" | "bowl" | "meow" | "purr" | "oof" | "bonk" | "thump" | "find" | "reel" | "tug" | "shutter" | "bell" | "crunch" | "munch" | "paid" | "snatch" | "creak" | "far guns" | "flak" | "gun" | "klaxon" | "splash" | "dive" | "rounds";

/** The one-off sounds, for a script to go through. */
export const SOUND_NAMES: readonly SoundName[] = ["step", "jump", "land", "chime", "rush", "scrape", "crash", "toss", "paper", "light", "bowl", "meow", "purr", "oof", "bonk", "thump", "find", "reel", "tug", "shutter", "bell", "crunch", "munch", "paid", "snatch", "creak", "far guns", "flak", "gun", "klaxon", "splash", "dive", "rounds"];

/** What the steady sounds should be doing, as the walk and the flight say each frame. */
export interface SoundScene {
  /** How much of the plane's engine reaches the camera, 0 to 1: by how far it is from it. */
  engine: number;
  /** How hard the engine is running, 0 (idling) to 1 (full power): its pitch and its brightness. */
  power: number;
  /** The speed of the air past the camera's vehicle (m/s): the wind. */
  airspeed: number;
  /** How much of the breeze to hear, 0 to 1: all of it on foot; in the air none, or what the world gives (WorldModule.breeze). */
  breeze: number;
  /** How much of the ground's rumble to hear, 0 to 1: a vent near the vehicle about to erupt, or erupting. */
  rumble: number;
}

/** How loud everything is together, 0 to 1. Each sound's own level is set against this. */
const MASTER = 0.8;
/** How quickly the master volume fades in and out (s, a time constant). */
const MASTER_EASE = 0.08;
/** How quickly the steady sounds follow what they are asked (s, time constants): their levels, and the engine's speed, which a heavy propeller only changes over a moment. */
const STEADY_EASE = 0.12;
const POWER_EASE = 0.5;
/** Steady sounds fade out over this long once paused (s, a time constant). */
const PAUSE_EASE = 0.25;
/** The steady sounds' controls are only changed when what is asked moves by more than this share, or this long has passed (s). */
const CHANGE_LEAST = 0.01;
const CHANGE_EVERY = 0.1;
/** Seconds of white noise to draw on: long enough that the steady sounds made by looping it never sound like a loop. */
const NOISE_SECONDS = 3;

/**
 * Landing, as Roblox has it, in m/s (a stud is 0.28 m): no sound for a landing slower than `heard` (75 studs a
 * second, a fall of about 4 m), and from there as loud as a share of the way from `quiet` (50) to `loud` (100).
 * A plain jump comes down at 50.
 */
export const LANDING = { heard: 21, quiet: 14, loud: 28 } as const;

/**
 * The engine, a small plane's four cylinders, heard from outside: its firing rate (Hz) idling (800 turns a minute)
 * and at full power (2,650), the ring of its cowling (Hz), and how bright it is (the cut-off of its low-pass
 * filter, Hz) at each.
 */
const FIRING_IDLE = 27;
const FIRING_FULL = 88;
const BODY_IDLE = 320;
const BODY_FULL = 520;
const BRIGHT_IDLE = 700;
const BRIGHT_FULL = 2000;
/**
 * How loud the engine is idling, and how much louder at full power, as a share of that. It is heard all through a
 * flight, so it sits well under the sounds of what happens: at cruise about 10 dB under a footstep, and the idling
 * plane waiting at the gate is a murmur beside it (Caden found it too loud at three times this, 12-10).
 */
const ENGINE_LEVEL = 0.045;
const ENGINE_POWERED = 0.65;
/**
 * The wind: the airspeed (m/s) at which it is at full strength, how loud that is, and how fast it grows with the
 * airspeed below that (its power): gently enough that the carpet's and the dragon's slower flights, which have no
 * engine, are not near silence. Like the engine it is heard all through a flight, so it stays under the one-off sounds.
 */
const WIND_FULL = 70;
const WIND_LEVEL = 0.14;
const WIND_GROWTH = 1.3;
/** The breeze on foot: how loud it is. */
const BREEZE_LEVEL = 0.045;
/** How loud an eruption right beside the vehicle is. */
const RUMBLE_LEVEL = 0.5;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** A few seconds of white noise, the same every time (a fixed seed), so that sounds made from it do not vary between visits. */
function makeNoise(context: BaseAudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(context.sampleRate * NOISE_SECONDS), context.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x2f6b3a91;
  for (let i = 0; i < data.length; i++) {
    // xorshift32
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    data[i] = ((seed >>> 0) / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

/** A burst of the noise from a random place in it, `seconds` long, going into `to`. */
function noiseBurst(voice: Voice, to: AudioNode, seconds: number): AudioBufferSourceNode {
  const source = voice.context.createBufferSource();
  source.buffer = voice.noise;
  source.connect(to);
  source.start(voice.at, voice.random() * Math.max(0, voice.noise.duration - seconds - 0.01), seconds + 0.01);
  return source;
}

/** A gain that rises to `peak` over `attack` seconds from `at` and dies away by 60 dB over `decay` seconds, going into `to`. */
function envelope(voice: Voice, to: AudioNode, peak: number, attack: number, decay: number): GainNode {
  const gain = voice.context.createGain();
  const { at } = voice;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + attack);
  gain.gain.setTargetAtTime(0, at + attack, decay / 6.9);
  gain.connect(to);
  return gain;
}

/** A filter of the given kind, going into `to`. */
function filter(voice: Voice, to: AudioNode, type: BiquadFilterType, frequency: number, q: number): BiquadFilterNode {
  const node = voice.context.createBiquadFilter();
  node.type = type;
  node.frequency.setValueAtTime(frequency, voice.at);
  node.Q.setValueAtTime(q, voice.at);
  node.connect(to);
  return node;
}

/** A plain wave from `at` for `seconds`, its pitch going from `from` to `to` (Hz) over `glide` seconds, into `out`. */
function tone(voice: Voice, out: AudioNode, type: OscillatorType, from: number, to: number, glide: number, seconds: number): OscillatorNode {
  const oscillator = voice.context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(from, voice.at);
  if (to !== from) oscillator.frequency.exponentialRampToValueAtTime(to, voice.at + glide);
  oscillator.connect(out);
  oscillator.start(voice.at);
  oscillator.stop(voice.at + seconds);
  return oscillator;
}

/**
 * A band of the noise round `frequency` (Hz), `seconds` long, rising to `peak` over `attack` seconds and dying away
 * by 60 dB over `decay` seconds, into `to`. Returns its filter, for a sweep.
 */
function noiseBand(voice: Voice, to: AudioNode, frequency: number, q: number, peak: number, attack: number, decay: number, seconds: number): BiquadFilterNode {
  const band = filter(voice, envelope(voice, to, peak, attack, decay), "bandpass", frequency, q);
  noiseBurst(voice, band, seconds);
  return band;
}

/**
 * A step on stone in soft shoes: the heel's dull knock (a band of noise round 250 Hz), the sole's tap on the stone
 * (round 1-1.8 kHz) and a crisp tick of grit under it, all gone in a tenth of a second. Nothing much lower than the
 * knock, which a phone's or a laptop's speaker could not play. `pace` 0 to 1: a stroll's steps are softer and
 * duller than a run's. Each is a little different.
 */
function playStep(voice: Voice, pace: number): void {
  const strength = 0.6 + 0.4 * clamp(pace, 0, 1);
  noiseBand(voice, voice.out, 230 + voice.random() * 60, 0.9, 1.9 * strength, 0.002, 0.07, 0.1);
  noiseBand(voice, voice.out, 1000 + 500 * strength + voice.random() * 300, 0.8, 0.9 * strength, 0.002, 0.08, 0.12);
  noiseBand(voice, voice.out, 4200, 0.8, 0.2 * strength, 0.001, 0.025, 0.04);
}

/** Leaving the ground in a jump: a quick puff of air rising in pitch, and under it a small rising note. */
function playJump(voice: Voice): void {
  const sweep = noiseBand(voice, voice.out, 450, 1.2, 0.75, 0.02, 0.16, 0.2);
  sweep.frequency.exponentialRampToValueAtTime(1800, voice.at + 0.12);
  const lift = envelope(voice, voice.out, 0.14, 0.01, 0.12);
  tone(voice, lift, "triangle", 280, 560, 0.11, 0.16);
}

/**
 * Coming down at `speed` m/s: nothing below LANDING.heard, as in Roblox; above it a thud, louder the harder the
 * landing: a low note falling away under a knock and a scuff that small speakers can play. Returns whether it made
 * a sound.
 */
function playLand(voice: Voice, speed: number): boolean {
  if (speed <= LANDING.heard) return false;
  const hard = clamp((speed - LANDING.quiet) / (LANDING.loud - LANDING.quiet), 0, 1);
  const thud = envelope(voice, voice.out, 0.5 * hard, 0.004, 0.18);
  tone(voice, thud, "sine", 92, 44, 0.09, 0.22);
  noiseBand(voice, voice.out, 160, 1, 1.4 * hard, 0.003, 0.15, 0.2);
  const scuff = envelope(voice, voice.out, 0.3 * hard, 0.003, 0.09);
  noiseBurst(voice, filter(voice, scuff, "lowpass", 1200, 0.7), 0.14);
  return true;
}

/** Taking the ticket: two notes like a small bell, a fifth apart, the second a moment after the first. */
function playChime(voice: Voice): void {
  const notes = [1046.5, 1568];
  notes.forEach((pitch, i) => {
    const note: Voice = { ...voice, at: voice.at + i * 0.11 };
    tone(note, envelope(note, voice.out, 0.13, 0.004, 0.9), "sine", pitch, pitch, 0, 1);
    // A bell's first overtone, which dies sooner.
    tone(note, envelope(note, voice.out, 0.035, 0.002, 0.25), "sine", pitch * 2.76, pitch * 2.76, 0, 0.4);
  });
}

/**
 * A red envelope found: a quick run of bells going up a major chord to the octave, the last left ringing, over a
 * brush of high noise for the rustle of the paper as it is taken.
 */
function playFind(voice: Voice): void {
  const notes = [784, 1046.5, 1318.5, 1568, 2093];
  notes.forEach((pitch, i) => {
    const last = i === notes.length - 1;
    const note: Voice = { ...voice, at: voice.at + i * 0.055 };
    tone(note, envelope(note, voice.out, last ? 0.12 : 0.085, 0.003, last ? 0.8 : 0.22), "sine", pitch, pitch, 0, last ? 1.2 : 0.4);
    // A bell's first overtone, which dies sooner.
    tone(note, envelope(note, voice.out, last ? 0.035 : 0.025, 0.002, 0.07), "sine", pitch * 2.76, pitch * 2.76, 0, 0.2);
  });
  noiseBand(voice, voice.out, 3800, 1.1, 0.16, 0.01, 0.09, 0.14);
}

/**
 * Ice under strain: a groan that slides down and catches, sung through two bands as a great thin sheet would ring it,
 * then a few cracks, each a sharp tick with a short chirp falling away under it, as cracks sound through ice, where the
 * high part of a sound arrives first. `strength` 0 to 1. Each is a little different.
 */
function playCreak(voice: Voice, strength: number): void {
  const loud = clamp(strength, 0, 1);
  if (loud <= 0.01) return;
  const pitch = 150 * (0.85 + voice.random() * 0.4);
  const groan = envelope(voice, voice.out, 0.5 * loud, 0.18, 1.5);
  for (const [band, q] of [[420, 6], [980, 8]]) {
    const body = filter(voice, groan, "bandpass", band, q);
    const bow = tone(voice, body, "sawtooth", pitch, pitch * 0.62, 1.1, 1.6);
    // It catches and slips.
    for (let i = 1; i <= 5; i++) bow.detune.setValueAtTime((voice.random() - 0.5) * 260, voice.at + i * 0.19);
  }
  for (let i = 0; i < 4; i++) {
    const crack: Voice = { ...voice, at: voice.at + 0.25 + i * 0.17 + voice.random() * 0.14 };
    const hard = loud * (0.5 + 0.5 * voice.random());
    noiseBand(crack, voice.out, 3200 + voice.random() * 1600, 1.2, 0.5 * hard, 0.001, 0.05, 0.07);
    tone(crack, envelope(crack, voice.out, 0.16 * hard, 0.001, 0.22), "sine", 2400, 240, 0.12, 0.26);
  }
}

/** The view fading out for boarding: air rushing past, rising and falling away. */
function playRush(voice: Voice): void {
  const gain = voice.context.createGain();
  const { at } = voice;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.26, at + 0.35);
  gain.gain.setTargetAtTime(0, at + 0.45, 0.2);
  gain.connect(voice.out);
  const sweep = filter(voice, gain, "bandpass", 300, 0.9);
  sweep.frequency.exponentialRampToValueAtTime(1800, at + 0.4);
  sweep.frequency.exponentialRampToValueAtTime(600, at + 1.2);
  noiseBurst(voice, sweep, 1.8);
}

/** A vehicle glancing off rock at `speed` m/s: a rough, gritty scrape, louder and brighter the faster. */
function playScrape(voice: Voice, speed: number): void {
  const fast = clamp(speed / 60, 0.2, 1);
  // Grit: the noise through a band that jitters, as it would dragged over uneven stone.
  const band = noiseBand(voice, voice.out, 1400 + 1200 * fast, 1.2, 0.55 * fast, 0.01, 0.3, 0.35);
  for (let i = 1; i <= 4; i++) band.frequency.setValueAtTime((1100 + 1600 * fast) * (0.75 + 0.5 * voice.random()), voice.at + i * 0.04);
  noiseBand(voice, voice.out, 180, 1, 0.9 * fast, 0.003, 0.12, 0.15);
}

/** A vehicle flying into rock: a heavy thump under a crunch that breaks up and dies away, as the view fades. */
function playCrash(voice: Voice, speed: number): void {
  const fast = clamp(speed / 60, 0.4, 1);
  const thump = envelope(voice, voice.out, 0.6 * fast, 0.004, 0.5);
  tone(voice, thump, "sine", 75, 30, 0.3, 0.6);
  noiseBand(voice, voice.out, 130, 0.8, 1.6 * fast, 0.003, 0.45, 0.5);
  const crunch = envelope(voice, voice.out, 0.35 * fast, 0.002, 0.9);
  const body = filter(voice, crunch, "lowpass", 2600, 0.6);
  body.frequency.exponentialRampToValueAtTime(400, voice.at + 0.8);
  noiseBurst(voice, body, 1);
}

/** Throwing a paper plane: the swish of it leaving the hand, rising, and the crackle of the paper. */
function playToss(voice: Voice): void {
  const swish = noiseBand(voice, voice.out, 900, 1.4, 0.55, 0.012, 0.13, 0.16);
  swish.frequency.exponentialRampToValueAtTime(2800, voice.at + 0.1);
  noiseBand(voice, voice.out, 5200, 1.5, 0.12, 0.002, 0.03, 0.05);
}

/** A paper plane coming down on stone, or into something: a light, dry tap of folded paper, `strength` 0 to 1. */
function playPaper(voice: Voice, strength: number): void {
  const loud = clamp(strength, 0, 1);
  noiseBand(voice, voice.out, 2400 + voice.random() * 600, 1.3, 0.5 * loud, 0.001, 0.05, 0.07);
  noiseBand(voice, voice.out, 700, 1, 0.35 * loud, 0.002, 0.04, 0.06);
}

/** Sticks of incense catching at a flame: a soft breath of fire, and a few crackles as the tips take. */
function playLight(voice: Voice): void {
  const breath = noiseBand(voice, voice.out, 1600, 0.7, 0.2, 0.05, 0.45, 0.55);
  breath.frequency.exponentialRampToValueAtTime(2600, voice.at + 0.12);
  breath.frequency.exponentialRampToValueAtTime(1300, voice.at + 0.5);
  for (let i = 0; i < 4; i++) {
    const crackle: Voice = { ...voice, at: voice.at + 0.04 + i * 0.07 + voice.random() * 0.04 };
    noiseBand(crackle, voice.out, 3500 + voice.random() * 1800, 2, 0.1 + voice.random() * 0.06, 0.001, 0.02, 0.03);
  }
}

/**
 * A bronze bowl struck softly, as the bowl-shaped bells of a temple in China ring: a soft knock, then a long hum
 * of the bowl's partials, which are not harmonics of one note but lie further apart (as a bowl's do, near 1, 2.7,
 * 5.2 and 8.4 times the lowest), the higher dying sooner. Each partial is two tones a few hertz apart, so that the
 * hum swells and fades as a real bowl's does, which is never perfectly round. Its lowest note is E4, high enough
 * for a phone's speaker.
 */
const BOWL = { pitch: 329.6, partials: [[1, 0.065, 6, 1.6], [2.71, 0.033, 3.6, 2.7], [5.17, 0.015, 1.8, 4.1], [8.43, 0.007, 0.9, 5.3]] } as const;

function playBowl(voice: Voice): void {
  noiseBand(voice, voice.out, 2900, 1.1, 0.08, 0.001, 0.05, 0.06);
  noiseBand(voice, voice.out, 600, 1, 0.07, 0.002, 0.06, 0.08);
  for (const [ratio, level, decay, beat] of BOWL.partials) {
    const pitch = BOWL.pitch * ratio;
    const hum = envelope(voice, voice.out, level, 0.004, decay);
    tone(voice, hum, "sine", pitch, pitch, 0, decay + 0.1);
    tone(voice, hum, "sine", pitch + beat, pitch + beat, 0, decay + 0.1);
  }
}

/**
 * A small bronze wind bell under a temple's eave, its clapper striking the inside of its lip: a bright tick of metal on
 * metal, then the bell's ring, four partials as far apart as a small cast bell's are (not harmonics of one note), the
 * higher dying sooner, each two tones a few hertz apart so that the ring shimmers as it dies away. No two bells are
 * cast alike, so each strike is a little higher or lower than the last. `strength` 0 to 1, by how hard the clapper
 * struck and how far off the bell is.
 */
const BELL = {
  pitch: 1250,
  spread: 0.08,
  partials: [
    [1, 0.03, 3, 2.1],
    [2.43, 0.017, 1.8, 3.3],
    [4.32, 0.0085, 0.9, 4.6],
    [6.37, 0.0042, 0.45, 6.1],
  ],
} as const;

function playBell(voice: Voice, strength: number): void {
  const loud = clamp(strength, 0, 1);
  if (loud <= 0.01) return;
  const pitch = BELL.pitch * (1 + (voice.random() * 2 - 1) * BELL.spread);
  noiseBand(voice, voice.out, 6500, 1.4, 0.03 * loud, 0.0005, 0.012, 0.02);
  for (const [ratio, level, decay, beat] of BELL.partials) {
    const note = pitch * ratio;
    const ring = envelope(voice, voice.out, level * loud, 0.002, decay);
    tone(voice, ring, "sine", note, note, 0, decay + 0.1);
    tone(voice, ring, "sine", note + beat, note + beat, 0, decay + 0.1);
  }
}

/**
 * A cat's meow, "mi-a-ow": a buzzing voice (a sawtooth wave) that rises in pitch and falls again, sung through two
 * bands that move as a mouth does opening from "ee" to "ah" and closing to "oo", with a breath of noise as it starts.
 * `strength` 0 to 1, by how far off it is. Each is a little higher or lower and longer or shorter than the last.
 */
const MEOW = { time: 0.6, level: 0.28, pitch: [560, 760, 470], low: [380, 950, 520], high: [2300, 1400, 950] } as const;

function playMeow(voice: Voice, strength: number): void {
  const loud = clamp(strength, 0, 1);
  const { context, at } = voice;
  const pitch = 0.9 + voice.random() * 0.2;
  const time = MEOW.time * (0.85 + voice.random() * 0.3);
  const mouth = context.createGain();
  mouth.gain.setValueAtTime(0, at);
  mouth.gain.linearRampToValueAtTime(MEOW.level * loud, at + 0.05);
  mouth.gain.setValueAtTime(MEOW.level * loud, at + time * 0.55);
  mouth.gain.linearRampToValueAtTime(0, at + time);
  mouth.connect(voice.out);
  const upper = context.createGain();
  upper.gain.setValueAtTime(0.55, at);
  upper.connect(mouth);
  const low = filter(voice, mouth, "bandpass", MEOW.low[0], 5);
  const high = filter(voice, upper, "bandpass", MEOW.high[0], 7);
  for (const [band, at3] of [[low, MEOW.low], [high, MEOW.high]] as const) {
    band.frequency.exponentialRampToValueAtTime(at3[1], at + time * 0.22);
    band.frequency.exponentialRampToValueAtTime(at3[2], at + time);
  }
  const buzz = context.createOscillator();
  buzz.type = "sawtooth";
  buzz.frequency.setValueAtTime(MEOW.pitch[0] * pitch, at);
  buzz.frequency.exponentialRampToValueAtTime(MEOW.pitch[1] * pitch, at + time * 0.25);
  buzz.frequency.exponentialRampToValueAtTime(MEOW.pitch[2] * pitch, at + time);
  buzz.connect(low);
  buzz.connect(high);
  buzz.start(at);
  buzz.stop(at + time + 0.05);
  noiseBand(voice, voice.out, 3200, 1, 0.05 * loud, 0.01, 0.12, 0.15);
}

/**
 * A purr: a soft, rumbling buzz, two bands of the noise pulsed PURR.rate times a second as a cat's throat does,
 * louder breathing in than out, three breaths in all. The bands lie round 260 and 520 Hz, high enough for a phone's
 * speaker, which could not play the rumble's own rate.
 */
const PURR = { rate: 26, level: 0.7, breaths: [[0, 1.1, 1], [1.15, 0.85, 0.65], [2.05, 0.95, 0.9]] } as const;

function playPurr(voice: Voice): void {
  const { context, at } = voice;
  const breath = context.createGain();
  breath.gain.setValueAtTime(0, at);
  let end = 0;
  for (const [start, length, level] of PURR.breaths) {
    breath.gain.setValueAtTime(0, at + start);
    breath.gain.linearRampToValueAtTime(level * PURR.level, at + start + 0.18);
    breath.gain.linearRampToValueAtTime(level * PURR.level * 0.8, at + start + length - 0.15);
    breath.gain.linearRampToValueAtTime(0, at + start + length);
    end = Math.max(end, start + length);
  }
  breath.connect(voice.out);
  // Pulsed: a gain swinging between nothing and its full strength with a triangle wave.
  const pulse = context.createGain();
  pulse.gain.setValueAtTime(0.5, at);
  const swing = context.createGain();
  swing.gain.setValueAtTime(0.5, at);
  swing.connect(pulse.gain);
  const rate = context.createOscillator();
  rate.type = "triangle";
  rate.frequency.setValueAtTime(PURR.rate, at);
  rate.connect(swing);
  rate.start(at);
  rate.stop(at + end + 0.05);
  pulse.connect(breath);
  const upper = context.createGain();
  upper.gain.setValueAtTime(0.45, at);
  upper.connect(pulse);
  noiseBurst(voice, filter(voice, pulse, "bandpass", 260, 0.9), end);
  noiseBurst(voice, filter(voice, upper, "bandpass", 520, 1.4), end);
}

/**
 * The walker's "oof" as they fall apart: a short grunt, a buzzing voice (a sawtooth wave) dropping in pitch, sung
 * through three bands that move as a mouth does from "uh" to "oo" (its formants), cut off at the throat and breathed
 * out through the lips as an "f". OOF gives the voice's pitch from and to (Hz), the formants at the start and the end,
 * and its times (s).
 */
const OOF = {
  level: 0.9,
  pitch: [235, 160],
  first: [[640, 1190, 2390], [330, 860, 2240]],
  q: [7, 9, 11],
  gains: [1, 0.55, 0.16],
  glide: 0.13,
  voiced: 0.17,
  end: 0.26,
  breath: [0.16, 0.34],
} as const;

function playOof(voice: Voice): void {
  const { context, at } = voice;
  const pitch = 0.95 + voice.random() * 0.1;
  const mouth = context.createGain();
  mouth.gain.setValueAtTime(0, at);
  mouth.gain.linearRampToValueAtTime(OOF.level, at + 0.012);
  mouth.gain.setValueAtTime(OOF.level, at + OOF.voiced);
  mouth.gain.linearRampToValueAtTime(0, at + OOF.end);
  mouth.connect(voice.out);
  const buzz = context.createOscillator();
  buzz.type = "sawtooth";
  buzz.frequency.setValueAtTime(OOF.pitch[0] * pitch, at);
  buzz.frequency.exponentialRampToValueAtTime(OOF.pitch[1] * pitch, at + OOF.end);
  OOF.first[0].forEach((from, i) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(OOF.gains[i], at);
    gain.connect(mouth);
    const band = filter(voice, gain, "bandpass", from, OOF.q[i]);
    band.frequency.exponentialRampToValueAtTime(OOF.first[1][i], at + OOF.glide);
    buzz.connect(band);
  });
  buzz.start(at);
  buzz.stop(at + OOF.end + 0.02);
  // The "f": breath through the lips as the voice stops, and a catch at the throat as it starts.
  const breath: Voice = { ...voice, at: at + OOF.breath[0] };
  noiseBand(breath, voice.out, 3200, 0.8, 0.07, 0.03, OOF.breath[1] - OOF.breath[0], OOF.breath[1] - OOF.breath[0] + 0.05);
  noiseBand(voice, voice.out, 900, 1.2, 0.12, 0.002, 0.02, 0.03);
}

/**
 * The walker's head striking the stone as it bounces: a hollow knock, as of a plastic ball, two quick notes over a
 * click, higher and louder the harder it strikes (`strength` 0 to 1).
 */
function playBonk(voice: Voice, strength: number): void {
  const loud = clamp(strength, 0, 1);
  if (loud <= 0.01) return;
  const pitch = (430 + 120 * loud) * (0.96 + voice.random() * 0.08);
  tone(voice, envelope(voice, voice.out, 0.32 * loud, 0.002, 0.09), "sine", pitch * 1.25, pitch, 0.02, 0.12);
  tone(voice, envelope(voice, voice.out, 0.1 * loud, 0.001, 0.045), "sine", pitch * 2.63, pitch * 2.5, 0.02, 0.06);
  noiseBand(voice, voice.out, 1900, 1.1, 0.45 * loud, 0.001, 0.025, 0.035);
  noiseBand(voice, voice.out, 380, 1, 0.5 * loud, 0.002, 0.06, 0.08);
}

/** The walker's body coming down on the floor, or a hat (softly): a dull thump and a scuff, `strength` 0 to 1. */
function playThump(voice: Voice, strength: number): void {
  const loud = clamp(strength, 0, 1);
  if (loud <= 0.01) return;
  tone(voice, envelope(voice, voice.out, 0.35 * loud, 0.003, 0.14), "sine", 150, 85, 0.1, 0.18);
  noiseBand(voice, voice.out, 260, 0.9, 1.1 * loud, 0.003, 0.12, 0.15);
  noiseBand(voice, voice.out, 900, 1, 0.3 * loud, 0.002, 0.06, 0.08);
  const scuff = envelope(voice, voice.out, 0.12 * loud, 0.01, 0.12);
  noiseBurst(voice, filter(voice, scuff, "bandpass", 1600, 0.8), 0.14);
}

/**
 * The kite's reel as its line runs off it or is wound in: the click of its pawl on the spool's teeth, quick at first
 * and slowing, for `length` (0 to 1) of a second and a half, with the hiss of the line going.
 */
function playReel(voice: Voice, length: number): void {
  const seconds = 0.25 + 1.25 * clamp(length, 0, 1);
  let t = 0;
  let gap = 0.028;
  for (let i = 0; t < seconds && i < 60; i++) {
    const click: Voice = { ...voice, at: voice.at + t };
    const fade = 1 - (t / seconds) * 0.6;
    noiseBand(click, voice.out, 3400 + (i % 2) * 500, 3, 0.09 * fade, 0.0005, 0.012, 0.02);
    noiseBand(click, voice.out, 1100, 2, 0.05 * fade, 0.0005, 0.015, 0.02);
    t += gap;
    gap *= 1.045;
  }
  const hiss = noiseBand(voice, voice.out, 5200, 0.8, 0.025, 0.05, seconds, seconds);
  hiss.frequency.exponentialRampToValueAtTime(3800, voice.at + seconds);
}

/** A tug on the kite's line: the line twanging taut, low and quick, and the snap of it in the air. */
function playTug(voice: Voice): void {
  tone(voice, envelope(voice, voice.out, 0.12, 0.004, 0.22), "triangle", 196, 165, 0.18, 0.25);
  tone(voice, envelope(voice, voice.out, 0.05, 0.003, 0.12), "sine", 392, 330, 0.12, 0.15);
  noiseBand(voice, voice.out, 1800, 1.2, 0.14, 0.002, 0.06, 0.08);
}

/**
 * A capture of the view: a camera's shutter, as a phone plays it for a photo. The blades snap open with a sharp,
 * bright click over the knock of the body, a quick metal rattle runs on, and they snap shut a little lower a
 * fifteenth of a second later.
 */
function playShutter(voice: Voice): void {
  // Open: a bright snap, a ring of the metal and the knock of the body round it.
  noiseBand(voice, voice.out, 4200, 1.6, 0.42, 0.0005, 0.018, 0.03);
  tone(voice, envelope(voice, voice.out, 0.05, 0.0005, 0.03), "sine", 2700, 2300, 0.02, 0.04);
  noiseBand(voice, voice.out, 1100, 1.2, 0.4, 0.001, 0.035, 0.05);
  // The blades running across.
  const run: Voice = { ...voice, at: voice.at + 0.012 };
  noiseBand(run, voice.out, 6200, 0.9, 0.05, 0.004, 0.05, 0.055);
  // Shut: a little lower and fuller.
  const shut: Voice = { ...voice, at: voice.at + 0.068 };
  noiseBand(shut, voice.out, 3100, 1.4, 0.36, 0.0005, 0.022, 0.035);
  noiseBand(shut, voice.out, 800, 1.1, 0.5, 0.001, 0.05, 0.07);
  tone(shut, envelope(shut, voice.out, 0.06, 0.001, 0.05), "sine", 210, 160, 0.04, 0.07);
}

/**
 * A bite of a tanghulu: the glassy sugar round a hawthorn cracking, a few sharp bright snaps close together over the
 * dull bite into the fruit, and then two chews, the shards crunching, softer. `left` 0 to 1, how much is left after
 * the bite: the last hawthorn, pulled off the bare stick, ends with a scrape of wood. Each a little different.
 */
function playCrunch(voice: Voice, left: number): void {
  for (let i = 0; i < 4; i++) {
    const snap: Voice = { ...voice, at: voice.at + i * 0.014 + voice.random() * 0.01 };
    noiseBand(snap, voice.out, 3000 + voice.random() * 2600, 1.8, 0.3 - i * 0.05, 0.0005, 0.018, 0.03);
  }
  noiseBand(voice, voice.out, 850 + voice.random() * 150, 1, 0.5, 0.002, 0.07, 0.09);
  for (const [after, loud] of [[0.2, 0.55], [0.36, 0.4]]) {
    const chew: Voice = { ...voice, at: voice.at + after + voice.random() * 0.03 };
    noiseBand(chew, voice.out, 2200 + voice.random() * 1500, 1.4, 0.16 * loud, 0.002, 0.035, 0.05);
    noiseBand(chew, voice.out, 650, 1, 0.3 * loud, 0.004, 0.06, 0.08);
  }
  if (left <= 0) {
    const scrape: Voice = { ...voice, at: voice.at + 0.05 };
    noiseBand(scrape, voice.out, 1500, 2.2, 0.08, 0.01, 0.08, 0.1);
  }
}

/**
 * A bite of a roast sweet potato: soft, with no crunch, a low dull bite through the skin into the flesh and a
 * breath out over it (it is hot), then a quiet chew. `left` 0 to 1, how much is left after the bite: the last, from
 * down in its paper, with a rustle of the paper.
 */
function playMunch(voice: Voice, left: number): void {
  noiseBand(voice, voice.out, 520 + voice.random() * 120, 1.1, 0.55, 0.004, 0.09, 0.12);
  noiseBand(voice, voice.out, 1700, 1.2, 0.08, 0.003, 0.05, 0.07);
  const puff: Voice = { ...voice, at: voice.at + 0.08 };
  noiseBand(puff, voice.out, 2600, 0.6, 0.05, 0.04, 0.22, 0.28);
  const chew: Voice = { ...voice, at: voice.at + 0.3 + voice.random() * 0.03 };
  noiseBand(chew, voice.out, 600, 1, 0.22, 0.006, 0.07, 0.09);
  if (left <= 0) {
    const rustle: Voice = { ...voice, at: voice.at + 0.02 };
    noiseBand(rustle, voice.out, 4200, 0.9, 0.07, 0.01, 0.12, 0.15);
  }
}

/**
 * Paid: the little box by a street seller's card that beeps as a payment comes in, scanned with a phone: two quick
 * electronic beeps, the second higher, as square waves softened so as not to be shrill.
 */
function playPaid(voice: Voice): void {
  [1760, 2349].forEach((pitch, i) => {
    const beep: Voice = { ...voice, at: voice.at + i * 0.1 };
    const soft = filter(beep, envelope(beep, voice.out, 0.1, 0.003, 0.09), "lowpass", 3800, 0.7);
    tone(beep, soft, "square", pitch, pitch, 0, 0.085);
  });
}

/**
 * A treat snatched from the walker's hand by a macaque: the swish of its arm whipping past, the stick or the paper
 * torn from the fingers, and the monkey's two quick shrill barks as it makes off, high and falling, each a little
 * different.
 */
function playSnatch(voice: Voice): void {
  // The swish: a band of noise sweeping up as the arm goes by.
  const swish = noiseBand(voice, voice.out, 900, 1.3, 0.34, 0.025, 0.14, 0.18);
  swish.frequency.exponentialRampToValueAtTime(3200, voice.at + 0.13);
  // Torn from the fingers: a dry little rip.
  const rip: Voice = { ...voice, at: voice.at + 0.05 };
  noiseBand(rip, voice.out, 2400, 1.6, 0.24, 0.002, 0.04, 0.06);
  // Two barks, a harsh buzz through the throat's resonance with a rasp of breath over it.
  [0.17, 0.3].forEach((after, i) => {
    const bark: Voice = { ...voice, at: voice.at + after + voice.random() * 0.02 };
    const pitch = (i === 0 ? 1650 : 1500) * (0.94 + voice.random() * 0.12);
    const throat = filter(bark, envelope(bark, voice.out, 0.26, 0.006, 0.07), "bandpass", 2300, 1.4);
    tone(bark, throat, "sawtooth", pitch, pitch * 0.72, 0.06, 0.075);
    noiseBand(bark, voice.out, 3000, 1.5, 0.1, 0.004, 0.05, 0.07);
  });
}

/** Guns beyond the horizon: a dull double thud with no edge to it, and its roll over the water. */
function playFarGuns(voice: Voice, loud: number): void {
  const shots = 1 + Math.floor(voice.random() * 3);
  for (let i = 0; i < shots; i++) {
    const shot: Voice = { ...voice, at: voice.at + i * (0.28 + voice.random() * 0.25) };
    const soft = loud * (0.7 + 0.3 * voice.random());
    tone(shot, envelope(shot, voice.out, 0.55 * soft, 0.03, 0.7), "sine", 62, 36, 0.5, 0.9);
    noiseBand(shot, voice.out, 150, 0.7, 1.5 * soft, 0.04, 0.9, 1.3);
  }
}

/** A shell bursting: a hard flat crack, then a thump, shorter and drier than rock. */
function playFlak(voice: Voice, loud: number): void {
  noiseBand(voice, voice.out, 1900, 0.7, 0.9 * loud, 0.001, 0.05, 0.08);
  noiseBand(voice, voice.out, 340, 0.7, 1.5 * loud, 0.002, 0.2, 0.3);
  tone(voice, envelope(voice, voice.out, 0.6 * loud, 0.002, 0.28), "sine", 130, 44, 0.16, 0.34);
}

/** A ship's big guns together: a blow that is felt, a tearing roar, and a long roll after it. */
function playGun(voice: Voice, loud: number): void {
  for (const [after, hard] of [[0, 1], [0.05, 0.8], [0.11, 0.7]]) {
    const shot: Voice = { ...voice, at: voice.at + after };
    tone(shot, envelope(shot, voice.out, 0.62 * loud * hard, 0.003, 0.75), "sine", 96, 27, 0.45, 0.95);
    noiseBand(shot, voice.out, 900, 0.5, 0.8 * loud * hard, 0.002, 0.14, 0.2);
  }
  const roar = filter(voice, envelope(voice, voice.out, 1.1 * loud, 0.01, 1.7), "lowpass", 1300, 0.5);
  roar.frequency.exponentialRampToValueAtTime(130, voice.at + 1.5);
  noiseBurst(voice, roar, 1.9);
}

/** The horn before a broadside: three harsh blasts, each rising into itself. */
function playKlaxon(voice: Voice, loud: number): void {
  for (let i = 0; i < 3; i++) {
    const blast: Voice = { ...voice, at: voice.at + i * 0.42 };
    const horn = filter(blast, envelope(blast, voice.out, 0.2 * loud, 0.03, 0.34), "bandpass", 760, 1.6);
    tone(blast, horn, "sawtooth", 205, 262, 0.12, 0.38);
    tone(blast, horn, "square", 309, 394, 0.12, 0.38);
  }
}

/** Water thrown up by a shell and coming down again. */
function playSplash(voice: Voice, loud: number): void {
  tone(voice, envelope(voice, voice.out, 0.4 * loud, 0.004, 0.35), "sine", 84, 38, 0.25, 0.45);
  const up = noiseBand(voice, voice.out, 700, 0.6, 0.9 * loud, 0.03, 0.5, 0.8);
  up.frequency.exponentialRampToValueAtTime(2400, voice.at + 0.35);
  noiseBand({ ...voice, at: voice.at + 0.9 }, voice.out, 3000, 0.5, 0.32 * loud, 0.35, 0.8, 1.3);
}

/** A fighter coming down: its engine rising to a howl over the two seconds of its dive, past, and away lower. */
function playDive(voice: Voice, loud: number): void {
  const { at } = voice;
  const gain = voice.context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.34 * loud, at + 2.3);
  gain.gain.setValueAtTime(0.34 * loud, at + 3.6);
  gain.gain.exponentialRampToValueAtTime(0.0008, at + 6.6);
  gain.connect(voice.out);
  const body = filter(voice, gain, "lowpass", 900, 0.8);
  body.frequency.exponentialRampToValueAtTime(3000, at + 2.5);
  body.frequency.setValueAtTime(3000, at + 4.2);
  body.frequency.exponentialRampToValueAtTime(420, at + 5.6);
  for (const [part, wave] of [[1, "sawtooth"], [1.498, "sawtooth"], [2.01, "square"]] as const) {
    const engine = tone(voice, body, wave, 92 * part, 92 * part, 0, 6.7);
    engine.frequency.setValueAtTime(92 * part, at);
    engine.frequency.exponentialRampToValueAtTime(212 * part, at + 3.4);
    engine.frequency.setValueAtTime(212 * part, at + 4.2);
    engine.frequency.exponentialRampToValueAtTime(118 * part, at + 5.1);
  }
}

/** Its guns: a fast hard rattle. */
function playRounds(voice: Voice, loud: number): void {
  for (let i = 0; i < 15; i++) {
    const shot: Voice = { ...voice, at: voice.at + i * 0.062 + voice.random() * 0.008 };
    noiseBand(shot, voice.out, 1500 + 500 * voice.random(), 0.8, 0.62 * loud, 0.001, 0.028, 0.045);
    tone(shot, envelope(shot, voice.out, 0.22 * loud, 0.001, 0.05), "square", 165, 70, 0.04, 0.06);
  }
}

/** Plays a one-off sound. Returns whether it made one: a soft landing makes none. */
function play(name: SoundName, voice: Voice, value: number): boolean {
  if (name === "land") return playLand(voice, value);
  if (name === "toss") playToss(voice);
  else if (name === "paper") playPaper(voice, value);
  else if (name === "step") playStep(voice, value);
  else if (name === "jump") playJump(voice);
  else if (name === "chime") playChime(voice);
  else if (name === "rush") playRush(voice);
  else if (name === "scrape") playScrape(voice, value);
  else if (name === "light") playLight(voice);
  else if (name === "bowl") playBowl(voice);
  else if (name === "meow") playMeow(voice, value);
  else if (name === "purr") playPurr(voice);
  else if (name === "oof") playOof(voice);
  else if (name === "bonk") playBonk(voice, value);
  else if (name === "thump") playThump(voice, value);
  else if (name === "find") playFind(voice);
  else if (name === "reel") playReel(voice, value);
  else if (name === "tug") playTug(voice);
  else if (name === "shutter") playShutter(voice);
  else if (name === "bell") playBell(voice, value);
  else if (name === "crunch") playCrunch(voice, value);
  else if (name === "munch") playMunch(voice, value);
  else if (name === "paid") playPaid(voice);
  else if (name === "snatch") playSnatch(voice);
  else if (name === "creak") playCreak(voice, value);
  else if (name === "far guns") playFarGuns(voice, value);
  else if (name === "flak") playFlak(voice, value);
  else if (name === "gun") playGun(voice, value);
  else if (name === "klaxon") playKlaxon(voice, value);
  else if (name === "splash") playSplash(voice, value);
  else if (name === "dive") playDive(voice, value);
  else if (name === "rounds") playRounds(voice, value);
  else playCrash(voice, value);
  return true;
}

/**
 * The steady sounds, built once and left running, silent until asked for: the plane's engine, the wind and the
 * breeze. Only their volumes, pitches and filters change.
 */
class Steady {
  readonly engineGain: GainNode;
  /** What turns with the engine, with how many times its firing rate each goes at. */
  private readonly firing: [OscillatorNode, number][] = [];
  private readonly engineBody: BiquadFilterNode;
  private readonly engineTone: BiquadFilterNode;
  readonly windGain: GainNode;
  private readonly windBand: BiquadFilterNode;
  readonly breezeGain: GainNode;
  readonly rumbleGain: GainNode;
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(context: BaseAudioContext, out: AudioNode, noise: AudioBuffer) {
    const now = context.currentTime;
    // The engine, heard from outside: a train of exhaust pulses at the firing rate (a wave with many harmonics, so
    // that a small speaker, which plays nothing as low as the firing itself, still plays its beat), every other
    // pulse a little stronger for the uneven lope of a piston engine, through the ring of the cowling and a low-pass
    // filter that opens as the engine works harder; and a crackle of exhaust noise that comes and goes with each
    // firing, which the filter lets through as the engine works harder.
    this.engineGain = context.createGain();
    this.engineGain.gain.setValueAtTime(0, now);
    const shaper = context.createWaveShaper();
    shaper.curve = softClip();
    shaper.connect(this.engineGain);
    this.engineGain.connect(out);
    this.engineTone = context.createBiquadFilter();
    this.engineTone.type = "lowpass";
    this.engineTone.frequency.setValueAtTime(BRIGHT_IDLE, now);
    this.engineTone.Q.setValueAtTime(0.7, now);
    this.engineTone.connect(shaper);
    this.engineBody = context.createBiquadFilter();
    this.engineBody.type = "peaking";
    this.engineBody.frequency.setValueAtTime(BODY_IDLE, now);
    this.engineBody.Q.setValueAtTime(1.1, now);
    this.engineBody.gain.setValueAtTime(9, now);
    this.engineBody.connect(this.engineTone);
    const harmonics = 48;
    const real = new Float32Array(harmonics + 1);
    const imag = new Float32Array(harmonics + 1);
    for (let n = 1; n <= harmonics; n++) imag[n] = n ** -0.35;
    const pulses = context.createOscillator();
    pulses.setPeriodicWave(context.createPeriodicWave(real, imag));
    pulses.frequency.setValueAtTime(FIRING_IDLE, now);
    const loping = context.createGain();
    loping.gain.setValueAtTime(0.8, now);
    pulses.connect(loping).connect(this.engineBody);
    const lope = context.createOscillator();
    lope.type = "square";
    lope.frequency.setValueAtTime(FIRING_IDLE / 2, now);
    const lopeDepth = context.createGain();
    lopeDepth.gain.setValueAtTime(0.2, now);
    lope.connect(lopeDepth).connect(loping.gain);
    const crackle = context.createBufferSource();
    crackle.buffer = noise;
    crackle.loop = true;
    const crackleBand = context.createBiquadFilter();
    crackleBand.type = "bandpass";
    crackleBand.frequency.setValueAtTime(1400, now);
    crackleBand.Q.setValueAtTime(0.7, now);
    const crackleGain = context.createGain();
    crackleGain.gain.setValueAtTime(0.08, now);
    // The crackle's level swings with each firing: a sine at the firing rate added to its gain.
    const pulse = context.createOscillator();
    pulse.type = "sine";
    pulse.frequency.setValueAtTime(FIRING_IDLE, now);
    const swing = context.createGain();
    swing.gain.setValueAtTime(0.08, now);
    pulse.connect(swing).connect(crackleGain.gain);
    crackle.connect(crackleBand).connect(crackleGain).connect(this.engineTone);
    for (const source of [pulses, lope, crackle, pulse]) {
      source.start(now);
      this.sources.push(source);
    }
    this.firing.push([pulses, 1], [lope, 0.5], [pulse, 1]);

    // The wind: noise through a band that rises with the airspeed, over a low rumble.
    this.windGain = context.createGain();
    this.windGain.gain.setValueAtTime(0, now);
    this.windGain.connect(out);
    const wind = context.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    wind.playbackRate.setValueAtTime(0.93, now);
    this.windBand = context.createBiquadFilter();
    this.windBand.type = "bandpass";
    this.windBand.frequency.setValueAtTime(300, now);
    this.windBand.Q.setValueAtTime(0.6, now);
    wind.connect(this.windBand).connect(this.windGain);
    const rumble = context.createBiquadFilter();
    rumble.type = "lowpass";
    rumble.frequency.setValueAtTime(160, now);
    const rumbleGain = context.createGain();
    rumbleGain.gain.setValueAtTime(1.4, now);
    wind.connect(rumble).connect(rumbleGain).connect(this.windGain);
    wind.start(now);
    this.sources.push(wind);

    // The breeze on foot: soft, low noise that swells and fades every few seconds.
    this.breezeGain = context.createGain();
    this.breezeGain.gain.setValueAtTime(0, now);
    this.breezeGain.connect(out);
    const breeze = context.createBufferSource();
    breeze.buffer = noise;
    breeze.loop = true;
    breeze.playbackRate.setValueAtTime(0.71, now);
    const breezeTone = context.createBiquadFilter();
    breezeTone.type = "lowpass";
    breezeTone.frequency.setValueAtTime(520, now);
    const swell = context.createGain();
    swell.gain.setValueAtTime(0.7, now);
    const gust = context.createOscillator();
    gust.type = "sine";
    gust.frequency.setValueAtTime(0.13, now);
    const gustDepth = context.createGain();
    gustDepth.gain.setValueAtTime(0.3, now);
    gust.connect(gustDepth).connect(swell.gain);
    breeze.connect(breezeTone).connect(swell).connect(this.breezeGain);
    breeze.start(now);
    gust.start(now);
    this.sources.push(breeze, gust);

    // The ground's rumble: the noise played slow through two bands, one too low for a phone's speaker and one it can
    // play, beating unevenly as rock breaking up does.
    this.rumbleGain = context.createGain();
    this.rumbleGain.gain.setValueAtTime(0, now);
    this.rumbleGain.connect(out);
    const quake = context.createBufferSource();
    quake.buffer = noise;
    quake.loop = true;
    quake.playbackRate.setValueAtTime(0.5, now);
    const beating = context.createGain();
    beating.gain.setValueAtTime(0.7, now);
    beating.connect(this.rumbleGain);
    for (const [pitch, loud] of [[75, 2.2], [230, 0.8]] as const) {
      const band = context.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.setValueAtTime(pitch, now);
      band.Q.setValueAtTime(0.7, now);
      const gain = context.createGain();
      gain.gain.setValueAtTime(loud, now);
      quake.connect(band).connect(gain).connect(beating);
    }
    for (const [rate, deep] of [[7.3, 0.2], [11.9, 0.16]] as const) {
      const beat = context.createOscillator();
      beat.frequency.setValueAtTime(rate, now);
      const depth = context.createGain();
      depth.gain.setValueAtTime(deep, now);
      beat.connect(depth).connect(beating.gain);
      beat.start(now);
      this.sources.push(beat);
    }
    quake.start(now);
    this.sources.push(quake);
  }

  /** Sets the engine's pitch and brightness for `power` (0 idling, 1 full), easing there from `at` over `ease` seconds (a time constant). */
  setPower(power: number, at: number, ease: number): void {
    const firing = FIRING_IDLE + (FIRING_FULL - FIRING_IDLE) * power;
    for (const [oscillator, ratio] of this.firing) oscillator.frequency.setTargetAtTime(firing * ratio, at, ease);
    this.engineBody.frequency.setTargetAtTime(BODY_IDLE + (BODY_FULL - BODY_IDLE) * power, at, ease);
    this.engineTone.frequency.setTargetAtTime(BRIGHT_IDLE + (BRIGHT_FULL - BRIGHT_IDLE) * power, at, ease);
  }

  /** Sets the wind's band for `airspeed` m/s, easing there from `at`. */
  setAirspeed(airspeed: number, at: number, ease: number): void {
    this.windBand.frequency.setTargetAtTime(220 + 14 * clamp(airspeed, 0, 90), at, ease);
  }

  stop(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
  }
}

/** A gentle curve that rounds off the engine's peaks, as a speaker pushed a little would. */
function softClip(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(1.6 * x) / Math.tanh(1.6);
  }
  return curve;
}

/** The steady sounds' levels for a scene, before the master volume. A script may leave out the breeze and the rumble (renderSound): then there is none. */
export function levels(scene: Readonly<Omit<SoundScene, "breeze" | "rumble"> & Partial<SoundScene>>): { engine: number; wind: number; breeze: number; rumble: number } {
  const wind = clamp(scene.airspeed / WIND_FULL, 0, 1.3);
  return {
    engine: clamp(scene.engine, 0, 1) * ENGINE_LEVEL * (1 + ENGINE_POWERED * clamp(scene.power, 0, 1)),
    wind: WIND_LEVEL * wind ** WIND_GROWTH,
    breeze: BREEZE_LEVEL * clamp(scene.breeze ?? 0, 0, 1),
    rumble: RUMBLE_LEVEL * clamp(scene.rumble ?? 0, 0, 1),
  };
}

/** Events in which a browser lets a page start its sound (a press, a tap, a click), which unlocking listens for in case its own call came too early. */
const GESTURES = ["pointerup", "touchend", "click", "keydown"] as const;

export class Sound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private output: AudioNode | null = null;
  private noise: AudioBuffer | null = null;
  private steady: Steady | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Float32Array<ArrayBuffer> | null = null;
  private muted: boolean;
  private paused = true;
  private hidden = false;
  private listening = false;
  /** What the steady sounds were last set to, and when (s, on the context's clock). */
  private readonly last: SoundScene = { engine: 0, power: 0, airspeed: 0, breeze: 0, rumble: 0 };
  private lastAt = -Infinity;
  private readonly asked: SoundScene = { engine: 0, power: 0, airspeed: 0, breeze: 0, rumble: 0 };
  /** How many times each one-off sound has been heard, for checks. */
  private readonly played: Partial<Record<SoundName, number>> = {};
  private readonly onVisibility = () => {
    this.hidden = document.visibilityState === "hidden";
    this.applyRunning();
  };
  /**
   * A press, a tap or a click: if the sound should be playing but the browser has held it back (the call to unlock
   * came in an event it does not count, such as a finger touching down rather than lifting), it starts it now.
   */
  private readonly onGesture = () => {
    if (this.context?.state === "suspended" && !this.muted && !this.hidden) this.context.resume().catch(() => {});
  };

  constructor(
    muted: boolean,
    private readonly random: () => number,
  ) {
    this.muted = muted;
    this.hidden = document.visibilityState === "hidden";
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  /**
   * Makes sound possible from now on. Call it from inside a click or a key press: a browser lets a page start its
   * sound only then. Muted, it waits for the next such call after unmuting.
   */
  unlock(): void {
    if (this.muted) return;
    if (!this.context) {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      let context: AudioContext;
      try {
        context = new Context({ latencyHint: "interactive" });
      } catch {
        return;
      }
      this.context = context;
      // A compressor holds the loudest moments together, so that a landing over the engine never clips.
      const compressor = context.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, 0);
      compressor.knee.setValueAtTime(8, 0);
      compressor.ratio.setValueAtTime(3, 0);
      compressor.attack.setValueAtTime(0.002, 0);
      compressor.release.setValueAtTime(0.2, 0);
      compressor.connect(context.destination);
      this.output = compressor;
      this.master = context.createGain();
      this.master.gain.setValueAtTime(0, 0);
      this.master.connect(compressor);
      this.noise = makeNoise(context);
      this.steady = new Steady(context, this.master, this.noise);
      this.lastAt = -Infinity;
    }
    if (!this.listening) {
      for (const name of GESTURES) window.addEventListener(name, this.onGesture, { capture: true, passive: true });
      this.listening = true;
    }
    this.applyRunning();
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /**
   * True while sound is on but the browser has not yet let it start: it waits for a click, a tap or a key press.
   * A game controller's buttons do not count, so a visit started with one is silent until then.
   */
  get locked(): boolean {
    return this.context !== null && this.context.state !== "running" && !this.muted && !this.hidden;
  }

  /** Turns all sound off or on. Turning it on from a click or a key press also unlocks it. */
  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    if (!muted) this.unlock();
    this.applyRunning();
  }

  /** While paused the steady sounds fade out; the one-off sounds already playing finish. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.lastAt = -Infinity;
    this.applyScene();
  }

  /** One of the one-off sounds, now: see SoundName for what `value` means for each. */
  play(name: SoundName, value = 0): void {
    const voice = this.voice();
    if (voice && play(name, voice, value)) this.played[name] = (this.played[name] ?? 0) + 1;
  }

  /** What the steady sounds should be doing now, in part or in whole. Cheap to call every frame: the sound is only changed when this does. */
  setScene(scene: Readonly<Partial<SoundScene>>): void {
    Object.assign(this.asked, scene);
    this.applyScene();
  }

  /** For checks: what the sound is doing, what the steady sounds are asked, and how many times each one-off sound has been heard. */
  state(): { context: string; time: number; muted: boolean; paused: boolean; hidden: boolean; scene: SoundScene; played: Partial<Record<SoundName, number>> } {
    return {
      context: this.context?.state ?? "none",
      time: this.context?.currentTime ?? 0,
      muted: this.muted,
      paused: this.paused,
      hidden: this.hidden,
      scene: { ...this.asked },
      played: { ...this.played },
    };
  }

  /** For checks: how loud what is coming out is, over the last 43 ms (2,048 samples at 48 kHz), as its root mean square and its peak. */
  meter(): { rms: number; peak: number } | null {
    const { context, output } = this;
    if (!context || !output) return null;
    if (!this.analyser || !this.samples) {
      this.analyser = context.createAnalyser();
      this.analyser.fftSize = 2048;
      output.connect(this.analyser);
      this.samples = new Float32Array(this.analyser.fftSize);
    }
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    let peak = 0;
    for (const sample of this.samples) {
      sum += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    return { rms: Math.sqrt(sum / this.samples.length), peak };
  }

  dispose(): void {
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.listening) for (const name of GESTURES) window.removeEventListener(name, this.onGesture, { capture: true });
    this.listening = false;
    this.steady?.stop();
    this.steady = null;
    const context = this.context;
    this.context = null;
    this.master = null;
    this.output = null;
    this.analyser = null;
    context?.close().catch(() => {});
  }

  /** Somewhere to play a one-off sound now, if sound can be heard. */
  private voice(): Voice | null {
    const { context, master, noise } = this;
    if (!context || !master || !noise || this.muted || this.hidden || context.state !== "running") return null;
    return { context, out: master, at: context.currentTime + 0.005, noise, random: this.random };
  }

  /** Starts or stops the context and brings the master volume to where it belongs. */
  private applyRunning(): void {
    const { context, master } = this;
    if (!context || !master) return;
    const audible = !this.muted && !this.hidden;
    if (audible && context.state === "suspended") context.resume().catch(() => {});
    master.gain.setTargetAtTime(audible ? MASTER : 0, context.currentTime, MASTER_EASE);
    // Once faded, a silent context is suspended, so it costs nothing.
    if (!audible) {
      window.setTimeout(() => {
        if ((this.muted || this.hidden) && this.context?.state === "running") this.context.suspend().catch(() => {});
      }, MASTER_EASE * 8000);
    }
    this.lastAt = -Infinity;
    this.applyScene();
  }

  private applyScene(): void {
    const { context, steady } = this;
    if (!context || !steady) return;
    const now = context.currentTime;
    const asked = this.asked;
    const last = this.last;
    const moved = (a: number, b: number, size: number) => Math.abs(a - b) > CHANGE_LEAST * size;
    const changed =
      moved(asked.engine, last.engine, 1) || moved(asked.power, last.power, 1) || moved(asked.airspeed, last.airspeed, WIND_FULL) || moved(asked.breeze, last.breeze, 1) || moved(asked.rumble, last.rumble, 1);
    if (!changed && now - this.lastAt < CHANGE_EVERY) return;
    Object.assign(last, asked);
    this.lastAt = now;
    const level = levels(asked);
    const ease = this.paused ? PAUSE_EASE : STEADY_EASE;
    const on = this.paused ? 0 : 1;
    steady.engineGain.gain.setTargetAtTime(level.engine * on, now, ease);
    steady.windGain.gain.setTargetAtTime(level.wind * on, now, ease);
    steady.breezeGain.gain.setTargetAtTime(level.breeze * on, now, ease);
    steady.rumbleGain.gain.setTargetAtTime(level.rumble * on, now, ease);
    steady.setPower(clamp(asked.power, 0, 1), now, POWER_EASE);
    steady.setAirspeed(asked.airspeed, now, STEADY_EASE);
  }
}

/**
 * Plays one sound with `value` (see SoundName), or `seconds` of the steady ones in `scene`, into an
 * OfflineAudioContext at the master volume and hands back the samples, for a script to look at what a sound is
 * like (its loudness, its pitch) without hearing it.
 */
export async function renderSound(what: SoundName | SoundScene, seconds: number, value = 0, sampleRate = 48000): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate);
  const noise = makeNoise(context);
  const out = context.createGain();
  out.gain.setValueAtTime(MASTER, 0);
  out.connect(context.destination);
  if (typeof what === "string") {
    play(what, { context, out, at: 0.01, noise, random: createRng(0, what) }, value);
  } else {
    const steady = new Steady(context, out, noise);
    const level = levels(what);
    steady.engineGain.gain.setValueAtTime(level.engine, 0);
    steady.windGain.gain.setValueAtTime(level.wind, 0);
    steady.breezeGain.gain.setValueAtTime(level.breeze, 0);
    steady.rumbleGain.gain.setValueAtTime(level.rumble, 0);
    steady.setPower(clamp(what.power, 0, 1), 0, 0.001);
    steady.setAirspeed(what.airspeed, 0, 0.001);
  }
  const rendered = await context.startRendering();
  return rendered.getChannelData(0);
}
