// Paper and book sounds are real recordings (see public/sounds/CREDITS.txt).
// The little "pop" and "cheer" are generated in the browser.
const KEY = 'auroni.muted';
const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');

const NAMES = ['turn-1', 'turn-2', 'turn-3', 'grab', 'cover-open', 'cover-close', 'place'];

// Page turns: `slap` is the moment in the recording when the page hits the pile.
const TURNS = [
  { name: 'turn-1', slap: 0.81, gain: 1 },
  { name: 'turn-2', slap: 0.34, gain: 0.55 },
  { name: 'turn-1', slap: 0.81, gain: 0.9 },
  { name: 'turn-3', slap: 0.3, gain: 0.75 },
];

const files = Object.fromEntries(
  NAMES.map((name) => [
    name,
    fetch(`${base}sounds/${name}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null),
  ]),
);

let ctx = null;
let master = null;
const buffers = {};
let muted = localStorage.getItem(KEY) === '1';
let lastRustle = 0;
let lastTurn = -1;

function audio() {
  if (muted) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    for (const name of NAMES) {
      files[name]
        .then((data) => data && ctx.decodeAudioData(data))
        .then((buffer) => buffer && (buffers[name] = buffer))
        .catch(() => {});
    }
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** Play a recording. `at` delays it, `offset` and `length` pick out a part of it. */
function play(name, { at = 0, offset = 0, length, rate = 1, gain = 1, fade = 0.008 } = {}) {
  const ac = audio();
  const buffer = buffers[name];
  if (!ac || !buffer) return;
  const t = ac.currentTime + at;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const part = Math.min(length ?? buffer.duration - offset, buffer.duration - offset);
  const dur = part / rate;
  const edge = Math.min(fade, dur / 2);
  const amp = ac.createGain();
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(gain, t + edge);
  amp.gain.setValueAtTime(gain, t + dur - edge);
  amp.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(amp).connect(master);
  src.start(t, offset, part);
}

function tone({ at = 0, dur, from, to = from, gain, type = 'sine' }) {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + at;
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  const amp = ac.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(amp).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const vary = (amount) => 1 + (Math.random() - 0.5) * amount;

export const sound = {
  get muted() {
    return muted;
  },
  toggle() {
    muted = !muted;
    try {
      localStorage.setItem(KEY, muted ? '1' : '0');
    } catch {
      // storage full: the choice just is not remembered
    }
    if (!muted) this.pop();
    return muted;
  },
  /** Call from a user gesture so the browser allows audio. */
  unlock() {
    audio();
  },
  /** Fingers catching the corner of a page. */
  grab() {
    play('grab', { rate: vary(0.15), gain: 0.35 });
  },
  /** Paper sliding while it is being dragged. speed is 0..1 */
  rustle(speed) {
    const now = performance.now();
    if (now - lastRustle < 140 || speed < 0.12) return;
    lastRustle = now;
    // short pieces from the quiet, sliding part of the recording
    play('turn-1', { offset: 0.15 + Math.random() * 0.4, length: 0.2, rate: vary(0.2), gain: Math.min(0.7, speed), fade: 0.06 });
  },
  /** A page going over, landing after `seconds`. */
  flip(seconds = 0.9) {
    // never the same recording twice in a row
    let i = Math.floor(Math.random() * (TURNS.length - 1));
    if (i >= lastTurn) i++;
    lastTurn = i;
    const { name, slap, gain } = TURNS[i];
    const rate = Math.min(1.25, Math.max(0.9, slap / seconds)) * vary(0.08);
    play(name, {
      rate,
      gain: gain * vary(0.15),
      at: Math.max(0, seconds - slap / rate),
      offset: Math.max(0, slap - seconds * rate),
    });
  },
  /** A page that was let go early dropping back. */
  land() {
    play('grab', { rate: 0.8, gain: 0.3 });
  },
  /** A hard cover swinging for `seconds`. */
  cover(seconds, closing) {
    if (closing) {
      play('grab', { rate: 0.65, gain: 0.35 });
      play('cover-close', { at: Math.max(0, seconds - 0.05), gain: 0.8 });
    } else {
      play('cover-open', { rate: 0.85, gain: 0.8 });
      play('turn-3', { at: seconds * 0.2, rate: 0.7, gain: 0.35 });
      play('place', { at: Math.max(0, seconds - 0.05), rate: 0.9, gain: 0.35 });
    }
  },
  /** A book swooping off the shelf. */
  whoosh() {
    play('turn-1', { offset: 0.2, rate: 0.8, gain: 0.6, fade: 0.12 });
  },
  /** A book being put down on the table. */
  thump() {
    play('place', { gain: 0.7 });
  },
  /** Many pages at once, used when jumping far. */
  riffle() {
    for (let i = 0; i < 6; i++) {
      play(i % 2 ? 'turn-3' : 'grab', { at: i * 0.065, rate: 1.4 * vary(0.3), gain: 0.5 });
    }
  },
  pop() {
    tone({ dur: 0.09, from: 520, to: 900, gain: 0.14 });
  },
  /** Reward for reaching the end of a book. */
  cheer() {
    [523, 659, 784, 1047].forEach((f, i) => tone({ at: 0.7 + i * 0.11, dur: 0.45, from: f, gain: 0.15, type: 'triangle' }));
  },
};
