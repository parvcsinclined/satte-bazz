// The line to the server. Knows nothing about the screen, so the tests can use exactly the same code.
import { io, type Socket } from 'socket.io-client';
import { HIDDEN, boardAt, holeAt, type Card } from '../../shared/cards.ts';
import { checkProof, mixOrder, newSeed, seedHash, type Lock, type Seed } from '../../shared/fair.ts';
import type { Box, ChatMsg, Command, DoorView, Hello, Info, LinkBy, PeekView, Reply, View } from '../../shared/protocol.ts';
import { openBytes, proveKey, sealBytes, sharedKey, unseal, type KeyPair } from '../../shared/seal.ts';

/** What this device has checked about the current deal, by itself. */
export interface FairState {
  hand: string;
  /** names of everyone whose device helped to shuffle */
  mixers: string[];
  /**
   * whose devices were asked and did not answer in time, one entry for each. Mostly a phone in a pocket. But somebody who
   * controls the server could also keep an own device silent whenever its number would spoil the order, so it is shown.
   */
  silent: string[];
  /** this device's own seed is part of the shuffle. Not when it came later or only watches */
  mine: boolean;
  /** hands in which this device got cards since the page was opened, and how many of them it helped to shuffle */
  dealt: number;
  helped: number;
  /** how often the connection broke after a deck was locked and before it was dealt. Rare, unless somebody does it on purpose */
  cuts: number;
  /** cards checked in this hand */
  checked: number;
  problem: string | null;
  /** hands with a problem since the page was opened */
  alarms: number;
}
export interface NetEvents {
  status: (s: 'connecting' | 'on' | 'off') => void;
  view: (v: View, cards: Card[] | null, fair: FairState | null) => void;
  chat: (m: ChatMsg[]) => void;
  /** the link for everyone has changed */
  info?: (i: Info) => void;
  /** in front of the door: the admin has to say yes first */
  door?: (d: DoorView) => void;
  /** not at the table any more, and why. `removed`: by the admin, for good */
  out: (why: string, removed: boolean) => void;
  /** an answer that is only for this device */
  note?: (text: string, good: boolean) => void;
}
/** How to come in: with a seat or only to watch. `was`: as the player this person already is there, on another device. */
export interface How { play?: boolean; was?: string }
const SILENCE = 'No answer from the table. Check your connection.';

export class Net {
  id = '';
  /** a bit of somebody's voice has arrived */
  onVoice: ((from: string, data: Uint8Array) => void) | null = null;
  private hearing = true;
  readonly socket: Socket;
  private key: Uint8Array | null = null;
  /** where this device belongs. The rest of `How` is only kept until it has come in */
  private table: ({ code: string; name: string; look: number } & How) | null = null;
  /** the seed for the next shuffle. The server knows only its fingerprint */
  private seed = newSeed();
  /** the last seed this device has told, for which socket, whether the server had it in time, and whether it was used */
  private told = { seed: '', as: '', arrived: false, used: true };
  private lock: Lock | null = null;
  /** how many decks were locked since this device came to the table. The first may be from before, so it may miss that one */
  private locks = 0;
  /** the locked deck has not been dealt yet */
  private open = false;
  private order: number[] | null = null;
  private fair: FairState | null = null;
  /** cards that have proved themselves, by their place in the mixed deck */
  private proven = new Map<number, Card>();
  private counted = '';
  private dealt = 0;
  private helped = 0;
  private cuts = 0;
  private alarms = 0;
  private ready: Promise<void>;
  private setReady!: () => void;
  private readonly keys: KeyPair;
  private readonly on: NetEvents;

  /** `more`: only for the tests, to look like somebody who comes from far away */
  constructor(url: string | undefined, keys: KeyPair, on: NetEvents, more: object = {}) {
    this.keys = keys;
    this.on = on;
    this.ready = new Promise((r) => { this.setReady = r; });
    const opts = { reconnectionDelay: 400, reconnectionDelayMax: 2500, timeout: 8000, transports: ['websocket', 'polling'], tryAllTransports: true, ...more };
    const s = this.socket = url ? io(url, { ...opts, forceNew: true }) : io(opts);
    on.status('connecting');
    s.on('hello', (h: Hello) => void this.hello(h));
    s.on('disconnect', (why) => {
      this.key = null; this.locks = 0;
      if (this.open) { this.cuts++; this.open = false; }
      this.ready = new Promise((r) => { this.setReady = r; });
      on.status('off');
      // Every other break is mended by the library itself.
      if (why === 'io server disconnect') setTimeout(() => s.connect(), 1500);
    });
    s.on('view', (v: View) => this.gotView(v));
    s.on('chat', (m: ChatMsg[]) => on.chat(m));
    s.on('info', (i: Info) => on.info?.(i));
    s.on('voice', (from: string, box: ArrayBuffer) => { const data = this.key && this.onVoice && openBytes(this.key, new Uint8Array(box)); if (data) this.onVoice!(from, data); });
    s.on('door', (d: DoorView) => on.door?.(d));
    s.on('kicked', () => { this.forget(); on.out('The admin removed you from the table.', true); });
    s.on('refused', (m: { text: string }) => { this.forget(); on.out(`${m.text}.`, false); });
    s.on('note', (m: { text: string; good?: boolean }) => on.note?.(m.text, !!m.good));
    s.on('lock', (l: Lock) => this.gotLock(l));
    s.on('mix', (m: { hand: string; seeds: Seed[] }) => this.gotMix(m));
  }

  private raw<T>(event: string, data: unknown): Promise<Reply<T>> {
    return new Promise((ok) => this.socket.timeout(9000).emit(event, data, (e: Error | null, r: Reply<T>) => ok(e ? { ok: false, error: SILENCE } : r)));
  }
  private async hello(h: Hello): Promise<void> {
    const key = sharedKey(this.keys.secret, h.spub, h.nonce);
    const r = await this.raw<{ id: string }>('auth', { pub: this.keys.pub, mac: proveKey(key) });
    if (!r.ok) return;
    this.key = key;
    this.id = r.id;
    this.seed = newSeed();
    void this.raw('commit', { hash: seedHash(this.seed) });
    if (!this.hearing) void this.raw('ears', { on: false });
    // After a dropped connection: straight back to the same seat, or in front of the same door.
    if (this.table) {
      const back = await this.raw('join', this.table);
      if (!back.ok && back.error !== SILENCE) { this.forget(); this.on.out(`${back.error}.`, false); }
    }
    this.setReady();
    this.on.status('on');
  }

  private async ask<T>(event: string, data: unknown): Promise<Reply<T>> {
    let clock: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((r) => { clock = setTimeout(() => r(false), 9000); }), here = await Promise.race([this.ready.then(() => true), late]);
    clearTimeout(clock);
    return here ? this.raw<T>(event, data) : { ok: false, error: 'Not connected. Trying again…' };
  }
  async create(m: { name: string; look: number; table: string; settings?: object }): Promise<Reply<{ code: string }>> {
    const r = await this.ask<{ code: string }>('create', m);
    if (r.ok) this.table = { code: r.code, name: m.name, look: m.look };
    return r;
  }
  /** `outside`: the admin has to say yes first. */
  async join(code: string, name: string, look: number, how: How = {}): Promise<Reply<{ code: string; outside: boolean }>> {
    const r = await this.ask<{ code: string; outside: boolean }>('join', { code, name, look, ...how });
    if (r.ok) this.table = { code: r.code, name, look, ...how };
    return r;
  }
  peek(code: string): Promise<Reply<PeekView>> { return this.ask('peek', { code }); }
  info(): Promise<Reply<Info>> { return this.ask('info', {}); }
  /** Switches the link for everyone on or off (null). Works only on the laptop the game runs on. */
  link(by: LinkBy | null): Promise<Reply<Info>> { return this.ask('link', { by }); }
  /** Sends a bit of your voice. When the line is busy it is left out, because nobody wants to hear it later. */
  voice(data: Uint8Array): void {
    const e = this.socket.io.engine as unknown as { transport: { name: string; ws?: { bufferedAmount?: number; readyState?: number } }; writeBuffer: unknown[] } | undefined;
    if (!this.key || !this.table || !this.socket.connected || !e || e.transport.name !== 'websocket' || (e.transport.ws?.readyState ?? 1) !== 1 || (e.transport.ws?.bufferedAmount ?? 0) > 12_000 || e.writeBuffer.length > 24) return;
    this.socket.emit('voice', sealBytes(this.key, data));
  }
  ears(on: boolean): Promise<Reply> { this.hearing = on; return this.socket.connected ? this.ask('ears', { on }) : Promise.resolve({ ok: true }); }
  async leave(): Promise<void> { this.forget(); await this.ask('leave', {}); }
  private forget(): void { this.table = null; this.open = false; this.locks = 0; this.lock = null; this.order = null; this.fair = null; }
  cmd<T = object>(c: Command): Promise<Reply<T>> {
    if (c.c === 'look' && this.table) this.table = { ...this.table, name: c.name, look: c.look };
    return this.ask('cmd', c);
  }
  close(): void { this.socket.close(); }

  // ---- the fair deal
  // An honest server never causes any of these alarms, so each of them means that something is really wrong.

  private alarm(what: string): void {
    const f = this.fair;
    if (!f || f.problem) return;
    f.problem = what;
    f.alarms = ++this.alarms;
  }

  private begin(hand: string): FairState { return { hand, mixers: [], silent: [], mine: false, dealt: this.dealt, helped: this.helped, cuts: this.cuts, checked: 0, problem: null, alarms: this.alarms }; }

  private gotLock(l: Lock): void {
    const old = this.lock, first = this.locks++ === 0;
    if (old?.hand === l.hand) {
      // The same lock comes again after a lost connection. Then it has to be the very same one.
      if (JSON.stringify([l.leaves, l.players, l.commits]) !== JSON.stringify([old.leaves, old.players, old.commits])) this.alarm('The deck was swapped after it was locked');
      return;
    }
    const skipped = this.open;
    this.lock = l;
    this.open = true;
    this.order = null;
    this.proven.clear();
    this.fair = this.begin(l.hand);
    // Whoever may lock again and again until the cards suit them can choose the cards.
    if (skipped) this.alarm('A locked deck was thrown away and shuffled again');
    if (new Set(l.players).size !== l.players.length || new Set(l.commits.map((c) => c.from)).size !== l.commits.length) this.alarm('Somebody was counted twice in the shuffle');

    const mine = l.commits.find((c) => c.from === this.socket.id);
    if (!mine) { if (!first && l.players.includes(this.id)) this.alarm('This device was left out of the shuffle'); return; }
    let seed = '';
    if (mine.hash === seedHash(this.seed)) {
      // The deck is locked now, so the seed may be told. Pick the next one straight away.
      seed = this.seed;
      this.seed = newSeed();
      this.told = { seed, as: mine.from, arrived: false, used: false };
    } else if (this.told.used || mine.hash !== seedHash(this.told.seed)) return this.alarm('This device\'s number was swapped on the way');
    // Otherwise the phone slept through the last shuffle and the server still has the fingerprint from then. That number
    // is not secret any more, so it does not help this time. The next one does.
    void this.raw('seed', { hand: l.hand, seed, next: seedHash(this.seed) }).then((r) => {
      // The answer came before the shuffle was finished, so the server had the number in time.
      if (r.ok && seed && this.lock?.hand === l.hand && !this.order) this.told.arrived = true;
    });
  }

  private gotMix(m: { hand: string; seeds: Seed[] }): void {
    const l = this.lock, f = this.fair;
    if (!l || !f || m.hand !== l.hand || this.order) return;
    this.open = false;
    const from = new Map(m.seeds.map((s) => [s.from, s.seed])), names = (used: boolean) => l.commits.filter((c) => from.has(c.from) === used).map((c) => c.name);
    if (from.size !== m.seeds.length) this.alarm('Somebody was counted twice in the shuffle');
    for (const s of m.seeds) if (l.commits.find((c) => c.from === s.from)?.hash !== seedHash(s.seed)) this.alarm('A number was changed after the deck was locked');
    f.mixers = [...new Set(names(true))];
    f.silent = names(false);
    const t = this.told;
    if (l.commits.some((c) => c.from === t.as && c.hash === seedHash(t.seed))) {
      f.mine = t.used = from.get(t.as) === t.seed;
      if (!t.used && t.arrived) this.alarm('This device was left out of the shuffle');
    }
    this.order = mixOrder(m.hand, m.seeds);
  }

  private gotView(v: View): void {
    // Inside now. After a dropped connection nobody should ask for a seat again that they have given up since.
    if (this.table && (this.table.play || this.table.was)) this.table = { code: this.table.code, name: this.table.name, look: this.table.look };
    const box = v.me.box && this.key ? unseal<Box>(this.key, v.me.box) : null;
    if (v.hand && this.table) this.checkCards(v, box);
    this.on.view(v, box?.cards ?? null, this.fair ? { ...this.fair } : null);
  }

  /** Every card on the screen must be the locked card for exactly that player and place. */
  private checkCards(v: View, box: Box | null): void {
    const h = v.hand!, l = this.lock, order = this.order, f = this.fair ??= this.begin(h.id);
    if (!l || !order || h.id !== l.hand) return this.alarm('Cards were dealt without a complete shuffle');
    if (box && this.counted !== h.id) { this.counted = h.id; f.dealt = ++this.dealt; if (f.mine) f.helped = ++this.helped; }
    for (const p of [...h.open, ...(box?.proofs ?? [])]) {
      if (this.proven.get(p[0]) === p[1]) continue;
      if (this.proven.has(p[0]) || !checkProof(l, order, p)) { this.alarm('A card does not match the locked deck'); continue; }
      if ([...this.proven.values()].includes(p[1])) this.alarm('The same card is in the deck twice');
      this.proven.set(p[0], p[1]);
      f.checked++;
    }
    const n = l.players.length, fits = (cards: Card[], places: number[]) => cards.every((c, i) => c === HIDDEN || this.proven.get(places[i]) === c);
    const hole = (id: string, cards: Card[]) => l.players.includes(id) && fits(cards, holeAt(l.players.indexOf(id), n));
    if (!fits(h.board, h.board.map((_, i) => boardAt(i, n))) || (box && !hole(this.id, box.cards)) || v.seats.some((s) => s.cards && !hole(s.id, s.cards))) this.alarm('A card came from the wrong place in the deck');
  }
}
