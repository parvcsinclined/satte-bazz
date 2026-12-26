// Cards and chips are recordings (public/sound, see tools/sounds.mjs). Everything else is made on the spot, and so are cards and chips until the recordings have arrived.
import { onChat, onEvent, net, state } from './store.ts';

type Kind = 'shuffle' | 'slide' | 'place' | 'shove' | 'lay' | 'stack' | 'hit' | 'handle';
let ctx: AudioContext | null = null, out: GainNode, room: GainNode, noise: AudioBuffer, takes: Record<Kind, AudioBuffer[]> | null = null;
export const audio = (): AudioContext | null => ctx;
/** Browsers only allow sound after the first touch. */
export function unlock(): void {
  if (ctx) { if (ctx.state !== 'running') void ctx.resume(); return; }
  try {
    ctx = new AudioContext();
    const c = ctx.createDynamicsCompressor(); out = ctx.createGain(); out.gain.value = 0.55; out.connect(c).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // A little of a small room, so that nothing sounds as if it came straight out of the loudspeaker.
    const len = Math.floor(ctx.sampleRate * 0.38), wet = ctx.createBuffer(2, len, ctx.sampleRate), v = ctx.createConvolver(); room = ctx.createGain(); room.gain.value = 0.5;
    for (const k of [0, 1]) { const w = wet.getChannelData(k); let low = 0; for (let i = 0; i < len; i++) { low += (Math.random() * 2 - 1 - low) * 0.45; w[i] = low * Math.exp((-7 * i) / len); } }
    v.buffer = wet; room.connect(v).connect(out);
    void load();
  } catch { ctx = null; }
}
/** The recordings: 8 bits for each moment, louder and softer in uneven steps, as in a telephone line. */
async function load(): Promise<void> {
  try {
    const [index, raw] = await Promise.all([fetch('/sound/table.json').then((r) => r.json() as Promise<{ rate: number } & Record<Kind, [number, number][]>>), fetch('/sound/table.bin').then((r) => { if (!r.ok) throw r.status; return r.arrayBuffer(); })]), all = new Uint8Array(raw), { rate, ...kinds } = index;
    takes = Object.fromEntries(Object.entries(kinds).map(([k, list]) => [k, list.map(([at, n]) => { const b = ctx!.createBuffer(1, n, rate), d = b.getChannelData(0); for (let i = 0; i < n; i++) { const x = (all[at + i] - 128) / 127; d[i] = (Math.sign(x) * (256 ** Math.abs(x) - 1)) / 255; } return b; })])) as Record<Kind, AudioBuffer[]>;
  } catch { /* the sounds made on the spot stay */ }
}
let riffle: GainNode | null = null;
const last: Partial<Record<Kind, number>> = {};
/** Never the same recording twice in a row, and never at quite the same height. False = not here yet. */
function take(kind: Kind, at: number, vol: number, o: { rate?: number; echo?: number; side?: number } = {}): boolean {
  if (!takes) return false;
  const list = takes[kind]; let i = Math.floor(Math.random() * list.length); if (i === last[kind]) i = (i + 1) % list.length; last[kind] = i;
  const t = ctx!.currentTime + at, s = ctx!.createBufferSource(), g = ctx!.createGain(), e = ctx!.createGain(), p = ctx!.createStereoPanner();
  s.buffer = list[i]; s.playbackRate.value = vary(o.rate ?? 1, 0.05); g.gain.value = vary(vol, 0.12); e.gain.value = o.echo ?? 0.25; p.pan.value = o.side ?? (Math.random() - 0.5) * 0.3;
  s.connect(g).connect(p).connect(out); g.connect(e).connect(room); s.start(t); if (kind === 'shuffle') riffle = g; return true;
}
/** Knuckles on a wooden table with cloth on it: a dull blow, the wood that answers, and the skin. */
function rap(at: number, vol: number): void {
  const h = vary(1, 0.05);
  for (const [f, len, v] of [[112, 0.13, 0.62], [186, 0.10, 0.42], [327, 0.065, 0.26], [548, 0.04, 0.13], [905, 0.022, 0.07]]) tone(at, len, f * h * 1.12, v * vol, 'sine', f * h);
  hiss(at, 0.012, 1500, 700, 0.8, 0.42 * vol); hiss(at + 0.004, 0.05, 420, 210, 0.9, 0.3 * vol);
}
const on = (): boolean => !!ctx && ctx.state === 'running' && state().prefs.sound;
const vary = (v: number, by = 0.08): number => v * (1 + (Math.random() * 2 - 1) * by);

function hiss(at: number, len: number, freq: number, to: number, q: number, vol: number): void {
  const t = ctx!.currentTime + at, s = ctx!.createBufferSource(), f = ctx!.createBiquadFilter(), g = ctx!.createGain();
  s.buffer = noise; f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + len * 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(f).connect(g).connect(out); g.connect(room); s.start(t, Math.random() * 0.7, len + 0.02);
}
function tone(at: number, len: number, freq: number, vol: number, type: OscillatorType = 'sine', to = freq): void {
  const t = ctx!.currentTime + at, o = ctx!.createOscillator(), g = ctx!.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(out); g.connect(room); o.start(t); o.stop(t + len + 0.02);
}
const chip = (at: number, vol = 1): void => { const f = vary(3300, 0.12); tone(at, 0.045, f, 0.09 * vol); tone(at, 0.03, f * 1.53, 0.05 * vol); hiss(at, 0.022, 5200, 3800, 1.2, 0.16 * vol); };

export const play = {
  card: (at = 0) => { if (on() && !take('slide', at, 0.42)) hiss(at, vary(0.085), 2400, 5200, 0.8, 0.20); },
  flip: () => { if (!on() || take('place', 0, 0.62)) return; hiss(0, 0.05, 1500, 4200, 0.9, 0.22); hiss(0.05, 0.03, 900, 700, 1.5, 0.3); },
  /** One small stack for a call, more for a raise. */
  chips: (n = 3) => { if (!on()) return; if (take('stack', 0, 0.62)) { take('lay', 0.075, 0.36); if (n > 3) { take('stack', 0.13, 0.56); take('hit', 0.21, 0.34); } return; } for (let i = 0; i < n; i++) chip(i * vary(0.042, 0.4), 1 - i * 0.07); },
  rake: () => { if (!on()) return; if (take('handle', 0, 0.52)) { take('handle', 0.14, 0.4); take('hit', 0.3, 0.26); return; } for (let i = 0; i < 9; i++) chip(0.03 * i + Math.random() * 0.03, 0.55); },
  knock: () => { if (on()) { rap(0, 0.95); rap(0.145, 0.78); } },
  fold: () => { if (on() && !take('shove', 0, 0.5)) hiss(0, 0.17, 1700, 700, 0.7, 0.15); },
  turn: () => { if (!on()) return; tone(0, 0.22, 660, 0.16, 'triangle'); tone(0.11, 0.38, 990, 0.15, 'triangle'); },
  /** somebody is at the door */
  bell: () => { if (!on()) return; tone(0, 0.7, 784, 0.2, 'triangle'); tone(0.24, 0.9, 622, 0.2, 'triangle'); },
  tick: () => { if (on()) tone(0, 0.05, 1250, 0.09, 'triangle'); },
  allin: () => { if (!on()) return; if (take('shove', 0, 0.3, { rate: 0.8 })) { take('handle', 0.02, 0.72, { rate: 0.92 }); for (let i = 0; i < 5; i++) take(i % 2 ? 'hit' : 'stack', 0.1 + i * 0.075, 0.62 - i * 0.06); } else for (let i = 0; i < 12; i++) chip(i * 0.028, 0.9); tone(0.04, 0.8, 82, 0.38, 'sine', 48); },
  win: () => { if (on()) [523, 659, 784, 1047].forEach((f, i) => tone(0.09 * i, 0.55, f, 0.11, 'triangle')); },
  strum: () => { if (on()) [82.4, 110, 146.8, 196, 246.9, 329.6].map((f, i) => [f * [1, 1.122, 1.122, 1, 1, 1][i], i] as const).forEach(([f, i]) => { tone(0.028 * i, 1.7, f, 0.13, 'triangle'); tone(0.028 * i, 0.5, f * 2, 0.04, 'sine'); }); },
  tock: () => { if (!on()) return; tone(0, 0.09, 420, 0.4, 'triangle', 210); hiss(0, 0.03, 1800, 900, 1.2, 0.3); },
  click: () => { if (on()) hiss(0, 0.02, 2600, 1500, 2, 0.4); },
  pop: () => { if (on()) tone(0, 0.09, 520, 0.12, 'sine', 780); },
  /** Lasts until the first card is dealt, see below. */
  shuffle: () => { if (!on()) return; if (take('shuffle', 0, 0.72, { side: 0 })) return; for (let i = 0; i < 14; i++) hiss(0.03 * i + Math.random() * 0.01, 0.03, 2600 + i * 90, 3800, 1.2, 0.11); },
};
export const buzz = (p: number | number[]): void => { if (state().prefs.sound) try { navigator.vibrate?.(p); } catch { /* not on this device */ } };

for (const e of ['pointerdown', 'keydown', 'touchend'] as const) addEventListener(e, unlock, { passive: true });

onEvent((e, v) => {
  switch (e.t) {
    case 'shuffle': return play.shuffle();
    case 'deal': if (riffle) { riffle.gain.setTargetAtTime(0, ctx!.currentTime, 0.05); riffle = null; } for (let i = 0; i < e.seats.length * 2; i++) play.card(i * 0.085); return;
    case 'act': if (e.kind === 'fold') play.fold(); else if (e.kind === 'check') play.knock(); else if (e.allIn) play.allin(); else play.chips(e.kind === 'call' ? 3 : 5); return;
    case 'collect': return play.rake();
    case 'board': e.cards.forEach((_, i) => setTimeout(() => play.flip(), i * 130)); return;
    case 'show': return play.flip();
    case 'win': play.rake(); if (e.pot.winners.some((w) => w.seat === v.me.seat)) play.win(); return;
  }
});
onChat((m) => { if (m.kind !== 'sys' && m.from !== net.id) play.pop(); });
