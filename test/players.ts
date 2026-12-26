// Players for the tests. They use exactly the network code of the real page (client/src/net.ts).
import assert from 'node:assert/strict';
import path from 'node:path';
import { startServer, type Running } from '../server/index.ts';
import { Net, type FairState } from '../client/src/net.ts';
import { newKeys, type KeyPair } from '../shared/seal.ts';
import type { AskView, ChatMsg, DoorView, View } from '../shared/protocol.ts';

export const root = path.resolve(import.meta.dirname, '..');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(f: () => unknown, what: string, ms = 20000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`Timed out: ${what}`); await sleep(5); } }

export class Player {
  view: View | null = null; cards: number[] | null = null; fair: FairState | null = null; chat: ChatMsg[] = []; raw: string[] = []; net: Net; auto = true; busy = 0; errors: string[] = [];
  keys: KeyPair; hands = new Map<number, number[]>(); fairs = new Map<string, FairState>(); onView: (v: View) => void = () => {}; name: string;
  /** in front of the door, why not at the table any more, and answers only for this device */ door: DoorView | null = null; out: string | null = null; notes: string[] = [];
  /** as the admin: says yes to everybody at once */ yes = true;
  /** `far`: comes through the link for everyone, not from the laptop itself */
  constructor(srv: Running, name: string, keys = newKeys(), far = false) {
    this.name = name; this.keys = keys;
    this.net = new Net(`http://127.0.0.1:${srv.port}`, keys, {
      status: () => {}, chat: (m) => this.chat.push(...m), out: (why) => { this.view = null; this.door = null; this.out = why; }, door: (d) => { this.door = d; this.view = null; }, note: (t) => this.notes.push(t),
      view: (v, cards, fair) => { this.view = v; this.door = null; this.out = null; if (this.yes) for (const a of v.asks) void this.answer(a); this.cards = cards; this.fair = fair; if (fair) this.fairs.set(fair.hand, fair); if (cards && v.hand) this.hands.set(v.hand.no, cards); this.onView(v); if (this.auto) void this.play(); },
    }, far ? { extraHeaders: { 'x-forwarded-for': '203.0.113.9' } } : {});
    this.net.socket.onAny((e, ...a) => this.raw.push(JSON.stringify([e, ...a])));
  }
  async play() {
    const v = this.view!, l = v.me.legal; if (!l || !v.hand || this.busy === v.hand.step) return; this.busy = v.hand.step;
    const x = Math.random(), kind = l.canRaise && x < .22 ? 'raise' : l.canCheck ? 'check' : x < .8 ? 'call' : 'fold';
    const r = await this.net.cmd({ c: 'act', hand: v.hand.no, step: v.hand.step, kind, to: kind === 'raise' ? (x < .03 ? l.maxTo : l.minTo) : undefined }); if (!r.ok) this.errors.push(r.error);
  }
  /** The answer to exactly this question, or to what this person asks right now. */
  answer(a: Pick<AskView, 'id' | 'wish'> & Partial<AskView>, ok = true) { const q = this.view?.asks.find((x) => x.id === a.id && x.wish === a.wish); return this.net.cmd({ c: 'host', cmd: { do: 'admit', id: a.id, n: a.n ?? q?.n ?? -1, gets: a.gets ?? q?.gets ?? 0, ok } }); }
  get seat(): number { return this.view?.me.seat ?? -1; }
  /** Everything this device found wrong so far. */
  get problems(): string[] { return [...this.fairs.values()].flatMap((f) => f.problem ?? []); }
  /** Like a phone in a pocket: nothing gets through until it wakes up, then everything at once and in order. */
  nap(): () => void {
    const s = this.net.socket as never as Record<string, (p: unknown) => void>, late: [string, unknown][] = [];
    for (const k of ['onevent', 'onack']) s[k] = (p) => { late.push([k, p]); };
    return () => { delete s.onevent; delete s.onack; for (const [k, p] of late) s[k](p); };
  }
}
export const boot = (speed = .02, dataDir: string | null = null) => startServer({ root, port: 0, host: '127.0.0.1', dataDir, speed, limit: false });
export async function table(srv: Running, n: number, settings = {}) {
  const ps = Array.from({ length: n }, (_, i) => new Player(srv, `P${i}`)); const r = await ps[0].net.create({ name: 'P0', look: 0, table: 'Test', settings: { turn: 0, ...settings } });
  assert.ok(r.ok); for (const p of ps.slice(1)) { const j = await p.net.join(r.code, p.name, 1, { play: true }); assert.ok(j.ok && j.outside); await until(() => p.seat >= 0, `${p.name} is let in`); }
  return { ps, code: r.code, /** with all its private parts */ room: srv.rooms.get(r.code) as any };
}
/** Buys in again whenever the chips are gone. */
export const rich = (p: Player) => { const before = p.onView; p.onView = (v) => { before(v); if (v.phase === 'done' && v.seats.find((s) => s.id === p.net.id)?.stack === 0) void p.net.cmd({ c: 'topup' }); }; };
export const start = async (p: Player) => assert.ok((await p.net.cmd({ c: 'host', cmd: { do: 'start' } })).ok);
