// One poker table: who sits where, whose turn it is, how long everything takes, and what each person may see.
import { Hand, dealSeats, nextBlinds, type Action, type PotResult } from '../shared/engine.ts';
import { score, describe } from '../shared/evaluate.ts';
import { HIDDEN, type Card } from '../shared/cards.ts';
import { lockDeck, mixOrder, secureInt, secureShuffle, seedHash, type Lock, type Proof, type Seed } from '../shared/fair.ts';
import { freeLook } from '../shared/looks.ts';
import { seal } from '../shared/seal.ts';
import {
  CHAT_MAX, DEFAULTS, LOOKS, MAX_SEATS, NAME_MAX, REACTIONS,
  type AskView, type Box, type ChatMsg, type Command, type DoorView, type GameEvent, type HandRecord, type HostCommand, type Label, type Move, type NewEvent, type Paying,
  type PeekView, type Phase, type RoomState, type SeatStatus, type SeatView, type Settings, type View, type Wish,
} from '../shared/protocol.ts';
import { BOTS, decide, type BotStyle } from './bots.ts';

/** One open browser tab. `laptop`: a page on the laptop that runs the game. `from`: the address it comes from. */
export interface Conn { id: string; key: Uint8Array; send: (event: string, data: unknown) => void; commit: string | null; voice?: (from: string, data: Uint8Array) => void; laptop?: boolean; from?: string }
/** How somebody wants to come in: with a seat or only to watch, or as a player who was here before on another device. */
export interface How { play?: boolean; was?: string }

interface Person {
  id: string; name: string; look: number; bot: BotStyle | null;
  conns: Set<Conn>; offSince: number;
  seat: number; stack: number; bought: number; cashed: number;
  out: boolean; owes: boolean; played: boolean; bank: number; timeouts: number;
  leaving: boolean; /** so many chips has the admin agreed to. They come after the hand */ topUp: number; kicked: boolean;
  /** waits for the admin's yes to this */ wish: Wish | null; /** the number of that question, and all that makes it this one */ asked: number; about: string;
  /** says to be this player, on a new device */ claims: string | null; /** ... and says so on the laptop that runs the game */ local: boolean;
  /** the new device that takes over once the hand is finished */ heir: string | null;
  /** the address somebody at the door comes from. Never saved */ from: string;
  /** was here since the program was started */ seen: boolean;
}

export interface Saved {
  code: string; name: string; host: string; settings: Settings; started: boolean; paused: boolean; handNo: number; blinds: { sb: number; bb: number } | null; at: number;
  people: Omit<Person, 'conns' | 'offSince' | 'wish' | 'asked' | 'about' | 'claims' | 'local' | 'heir' | 'from' | 'seen'>[]; history: HandRecord[]; chat: ChatMsg[];
  /** missing in tables from before the admin had to let people in */ owner?: string; guests?: string[]; standIns?: [string, string][]; away?: string[]; moved?: [string, string][];
}

/** Milliseconds. Slow enough to follow, quick enough to never wait. `speed` lets the tests run faster. */
const T = {
  shuffleMin: 750, shuffleMax: 1600, dealCard: 85, dealEnd: 420, collect: 480, flop: 850, card: 650,
  tableHands: 1300, runFlop: 1700, runCard: 1900, showOne: 850, win: 2700, winFold: 1700, rest: 2300, shown: 1800,
};
const BANK_MAX = 30;
/** Seconds. For somebody whose connection is gone, and for the end of a very long thought at a table without a clock. */
const LAST_CALL = 30;
/** Milliseconds. Somebody without a connection keeps their chair this long, even if all chairs are taken and others want to play. */
const GONE = 10 * 60_000;
/** Milliseconds. After a no from the admin nobody can ask again before this is over. For strangers it gets longer with every no. */
const REFUSED = 30_000;
/** Milliseconds. An admin without a connection keeps the job this long. Then the one they have chosen takes over, or somebody on the laptop that runs the game can. */
const ADMIN_GONE = 30_000;
/** Milliseconds. A question to the admin stays this long when the connection is gone. Many go and write "let me in" in another app. */
const PATIENT = 3 * 60_000;
/** So many can wait at the door: from one address, because friends in one hostel share theirs, and from everywhere. One person alone cannot fill it up. */
const WAITING = { each: 10, all: 30 };
/** All the chips that are missing. */
const FULL = Number.MAX_SAFE_INTEGER;

const ADMIN_NOW = 'You are the admin now. You let people in, give chips and change the table';

export class GameError extends Error {}
const no = (why: string): never => { throw new GameError(why); };

export const cleanName = (raw: unknown): string =>
  String(raw ?? '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
const whole = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new GameError(`${what} must be a whole number from ${min} to ${max}`);
  return v;
};

/** Pots that go to the same people are paid as one. Nobody wants to read "wins 40" and a moment later "wins 8,080". */
export const joinPots = (pots: PotResult[]): PotResult[] => pots.reduce<PotResult[]>((out, p) => {
  const q = out.at(-1);
  if (!q || q.winners.length !== p.winners.length || !q.winners.every((w) => p.winners.some((x) => x.seat === w.seat))) return [...out, p];
  return [...out.slice(0, -1), { ...p, amount: q.amount + p.amount, winners: p.winners.map((w) => ({ seat: w.seat, amount: w.amount + q.winners.find((x) => x.seat === w.seat)!.amount })) }];
}, []);

/** Who sits where when nobody chooses: opposite each other first, then the ends of the table, then the gaps. */
const SEAT_ORDER = [1, 7, 4, 3, 5, 8, 6, 2, 0];

export class Room {
  readonly code: string;
  name: string;
  /** Who created the table, or better: on which device. May always be the admin again. */
  owner = '';
  /** The admin right now. That only ever changes to somebody an admin has chosen. */
  host = '';
  /** Whom each admin has chosen for the time without a connection. '' = nobody */
  private standIns = new Map<string, string>();
  /** Admins who are disconnected while somebody stands in for them. The job is theirs again when they are back. */
  private away: string[] = [];
  /** Device → the page on the laptop that runs the game which took over its seat. Nobody had to confirm that, so the device can have it back. */
  private moved = new Map<string, string>();
  settings: Settings = { ...DEFAULTS };
  phase: Phase = 'idle';
  started = false;
  paused = false;
  speed = 1;
  /** Milliseconds. "Time to act: Off" means nobody is rushed, but one forgotten phone must not block the table for ever. */
  patience = 150_000;
  onChange: () => void = () => {};

  private people = new Map<string, Person>();
  /** Asked to come in. Kept apart from `people`, so nothing that is sent to the table can ever reach them. */
  private door = new Map<string, Person>();
  /** Everybody the admin has let in so far. They may come and go, but a seat and chips need a yes every time. */
  private guests = new Set<string>();
  /** Goes up with every question to the admin. Never the same again, not even after a restart: a late yes must not meet another question. */
  private questions = Date.now();
  /** what `unled` was when the table was told last */
  private empty = false;
  /** who got a no, how often, and when they may ask again */
  private refused = new Map<string, { until: number; times: number }>();
  private hand: Hand | null = null;
  private handNo = 0;
  /** where the blinds were in the last hand that counted */
  private blinds: { sb: number; bb: number } | null = null;
  private labels = new Map<number, Label>();
  /** the story of this hand so far */
  private moves: Move[] = [];
  /** who plays this hand, from the moment the deck is locked */
  private inHand = new Map<number, Person>();
  /** Button and blinds of this hand, fixed together with the deck. `missed`: people on a break whom a blind passes. */
  private plan = { button: -1, sb: -1, bb: -1, small: 0, big: 0, wait: [] as number[], missed: [] as Person[] };
  /** hands in a row that had to be called off */
  private trouble = 0;
  private step = 0;
  private since = 0;
  private until = 0;
  private banking = false;
  private tabled = new Set<number>();
  private paying: Paying | null = null;
  private won = new Map<number, number>();

  private deck: Card[] = [];
  private salts: string[] = [];
  private order: number[] = [];
  private lock: Lock | null = null;
  private seeds: Seed[] = [];
  private waitingFor = new Map<string, { conn: Conn; name: string; hash: string }>();
  private shuffleAt = 0;

  history: HandRecord[] = [];
  /** cards of the last finished hand, kept so that their owner can still show them */
  private secrets = new Map<string, Card[]>();
  private chat: ChatMsg[] = [];
  private chatId = 0;
  private events: GameEvent[] = [];
  private eventNo = 0;
  private roomState: RoomState = { tube: true, fairy: true, fan: true };
  private roomAt = 0;
  private pushing = false;
  /** what everybody at the door has been told last */
  private told = new Map<string, string>();
  private closed = false;
  private pace: NodeJS.Timeout | null = null;
  private clock: NodeJS.Timeout | null = null;
  private botTimer: NodeJS.Timeout | null = null;
  private noise: NodeJS.Timeout | null = null;
  touched = Date.now();

  constructor(code: string, name: string) { this.code = code; this.name = name; }

  // ------------------------------------------------------------------ people coming and going

  /** Comes in, or only as far as the door: whoever is new needs the admin's yes. True = still outside. */
  join(conn: Conn, id: string, rawName: unknown, look: unknown, how: How = {}): boolean {
    const name = cleanName(rawName) || no('Please enter a name');
    let p = this.people.get(id);
    if (p?.kicked) no('The admin removed you from this table');
    // Whoever plays here already is nobody else. (A yes may have come while the phone was asleep.)
    const mine = p ? null : this.mine(id), old = mine ?? (how.was === undefined || p?.played || (p && p.seat >= 0) ? null : this.claimed(how.was, conn, id));
    const stranger = !p && !!this.host && id !== this.owner && !this.guests.has(id), open = !!mine || this.trusted(conn);
    if (stranger && !open) { this.knock(conn, id, name, look, how, old); return this.door.has(id); }
    if (!p) {
      if (this.people.size >= 60 && !open) no('This table is full');
      const waited = this.door.get(id);
      p = waited ?? this.newPerson(id, name, look);
      this.door.delete(id);
      p.wish = p.claims = null;
      this.people.set(id, p);
      this.guests.add(id);
      if (waited) for (const c of waited.conns) if (c !== conn) this.welcome(c);
    }
    if (!this.host) this.host = this.owner = id;
    this.rename(p, name, look);
    p.conns.add(conn);
    p.offSince = 0;
    p.seen = true;
    // The old device is back after all: nobody else gets this seat.
    p.heir = null;
    this.turnAway(id, `${p.name} is connected on the other device again`);
    if (p.seat >= 0 && p.timeouts >= 2) { p.timeouts = 0; p.out = false; }
    this.welcome(conn);
    this.touched = Date.now();
    // Everybody should know who can see and hear them.
    if (stranger && !old) this.say(`${p.name} came in on the laptop that runs the game`);
    if (how.was !== undefined && !old && how.was !== id && this.people.has(how.was)) conn.send('note', { text: `You already play here as ${p.name}` });
    const place = this.away.indexOf(id);
    if (place >= 0) { this.away.length = place; this.host = id; this.settle(p); this.say(`${p.name} is back and is the admin again`); }
    if (old) this.claim(p, old, !!mine || !!conn.laptop);
    else if (how.play && p.seat < 0 && this.free) { if (this.leads(id)) this.sit(p); else if (!this.wait(id)) this.ask(p, 'play'); }
    if (!this.settings.turn) this.newClock(p);
    this.changed();
    this.maybeStart();
    return false;
  }
  /** What a page needs to know when it comes in. The rest follows with every change. */
  private welcome(conn: Conn): void {
    conn.send('chat', this.chat.slice(-80));
    if (this.lock) conn.send('lock', this.lock);
    if (this.lock && this.order.length) conn.send('mix', { hand: this.lock.hand, seeds: this.seeds });
  }

  // ------------------------------------------------------------------ the door: what only the admin can give

  private get boss(): Person | undefined { return this.people.get(this.host); }
  private get admin(): string { return this.boss?.name ?? 'The admin'; }
  /** The owner and the admin are never forgotten, with or without a seat, and need nobody's yes for themselves. */
  private leads = (id: string): boolean => id === this.host || id === this.owner || this.away.includes(id);
  /** Has not been here for a while, or not at all since the game was started. */
  private missing(id: string): boolean { const p = this.people.get(id); return !p || (!this.online(p) && (!p.seen || Date.now() - p.offSince >= ADMIN_GONE)); }
  /** Nobody is here who could say yes: neither the admin nor whoever created the table. */
  private get unled(): boolean { return this.missing(this.host) && this.missing(this.owner); }
  /**
   * Then a page on the laptop that runs the game needs no yes. Whoever sits at it could change everything anyway, and this
   * way no table is ever lost together with a phone. As long as an admin is here, it is a page like all others.
   */
  private trusted = (conn: Conn): boolean => !!conn.laptop && this.unled;
  /** Their own seat, which a page on the laptop took over and has left again. */
  private mine(id: string): Person | null { const p = this.people.get(this.moved.get(id) ?? ''); return p && !p.kicked && this.missing(p.id) ? p : null; }
  /** Can be the admin without asking anybody. */
  private mayLead = (p: Person): boolean => p.id !== this.host && (p.id === this.owner || [...p.conns].some(this.trusted));
  /** Who takes over from the admin. Somebody who is not here any more does not count. */
  private get standIn(): string | null { const id = this.standIns.get(this.host) ?? null, p = id && this.people.get(id); return id === '' || (p && !p.kicked) ? id : null; }
  /** The admin asks nobody, so an open question is over. A seat they have already been promised still comes. */
  private settle(p: Person): void { if (p.wish) p.claims = null; p.wish = null; }
  private makeAdmin(p: Person, news: string, note: string): void {
    this.host = p.id; this.settle(p);
    this.say(news);
    for (const c of p.conns) c.send('note', { text: note, good: true });
    this.changed();
  }
  /** Seconds until somebody who got a no may ask again, so nobody can pester the admin. */
  private wait(id: string): number { return Math.max(0, Math.ceil(((this.refused.get(id)?.until ?? 0) - Date.now()) / 1000)); }
  private notYet(id: string): void {
    const s = this.wait(id);
    if (s) no(`${this.admin} said no. You can ask again in ${s < 100 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`}`);
  }

  /** Somebody new. Until the admin says yes they see and hear nothing of the table. */
  private knock(conn: Conn, id: string, name: string, look: unknown, how: How, old: Person | null): void {
    this.notYet(id);
    let p = this.door.get(id);
    if (!p) {
      if (this.people.size >= 60) no('This table is full');
      this.makeRoom(conn.from ?? '');
      p = this.newPerson(id, name, look);
      this.door.set(id, p);
    }
    this.rename(p, name, look);
    p.conns.add(conn);
    p.offSince = 0;
    p.from = conn.from ?? '';
    this.told.delete(id);
    if (old) this.claim(p, old, !!conn.laptop); else this.ask(p, how.play ? 'play' : 'watch');
  }
  /** For one more at the door. When it is full, whoever is not connected any more goes first. */
  private makeRoom(from: string): void {
    for (const near of [true, false]) {
      const list = [...this.door.values()].filter((q) => !near || q.from === from);
      if (list.length < (near ? WAITING.each : WAITING.all)) continue;
      // Somebody with a yes, whose seat only waits for the end of the hand, keeps the place.
      const gone = list.filter((q) => !q.conns.size && q.wish).sort((a, b) => a.offSince - b.offSince)[0] ?? no('Too many people are asking at the same time. Try again in a minute');
      this.door.delete(gone.id);
    }
  }
  private ask(p: Person, wish: Wish): void {
    if (wish !== 'back') p.claims = null;
    // Coming back with the same question does not send anybody to the end of the queue. A different one is a new question.
    const about = JSON.stringify([wish, p.claims, p.name]);
    if (!p.wish || p.about !== about) p.asked = ++this.questions;
    p.wish = wish;
    p.about = about;
    if (this.door.has(p.id)) { this.tell(p); this.murmur(); } else this.changed();
  }

  /** The admin has decided. `gets`: the chips they have read in the question. A yes never gives more. */
  private answer(p: Person, ok: boolean, gets = 0): void {
    const { wish } = p, outside = this.door.has(p.id), most = Math.min(gets, this.gets(p));
    if (!ok) {
      const times = outside ? (this.refused.get(p.id)?.times ?? 0) + 1 : 1;
      this.refused.set(p.id, { times, until: Date.now() + REFUSED * 4 ** Math.min(times - 1, 4) });
      return this.refuse(p, `${this.admin} ${wish === 'chips' ? 'said no to more chips' : wish === 'back' ? 'did not confirm that' : outside ? 'did not let you in' : 'said no'}`);
    }
    p.wish = null;
    this.refused.delete(p.id);
    if (wish === 'back') return this.giveBack(p);
    if (wish === 'chips') {
      if (this.playing(p)) p.topUp = most; else this.topUp(p, most);
      return;
    }
    const seat = wish === 'play' && this.free;
    if (outside) {
      this.door.delete(p.id);
      this.guests.add(p.id);
      // Whoever only wants to watch and is gone at the moment just finds the door open later.
      if (!seat && !p.conns.size) return;
      this.people.set(p.id, p);
      this.rename(p, p.name, p.look);
      for (const c of p.conns) this.welcome(c);
      // Everybody should know who can see and hear them.
      if (!seat) this.say(`${p.name} is watching`);
    }
    if (seat) return this.sit(p);
    if (wish === 'play') for (const c of p.conns) c.send('note', { text: 'All seats are taken right now. You can watch until one is free' });
    this.forget(p);
  }
  /** Whoever is outside leaves the door, whoever is inside goes on without it. */
  private refuse(p: Person, text: string): void {
    p.wish = p.claims = null;
    const outside = this.door.delete(p.id);
    for (const c of p.conns) c.send(outside ? 'refused' : 'note', { text });
    this.forget(p);
    this.changed();
  }

  /** Nobody else can be this player any more. */
  private turnAway(id: string, text: string, but?: Person): void {
    for (const q of [...this.door.values(), ...this.people.values()]) if (q !== but && q.claims === id) this.refuse(q, text);
  }

  /** What the link shows to somebody who has not come in yet. */
  peek(id: string, conn: Conn): PeekView {
    return {
      name: this.name, players: this.seated().map((p) => ({ name: p.name, look: p.look })), admin: this.admin, here: !!this.boss && this.online(this.boss),
      known: this.guests.has(id) || !!this.mine(id), full: !this.free, lead: this.trusted(conn), gone: this.gone(id),
    };
  }

  private newPerson(id: string, name: string, look: unknown, bot: BotStyle | null = null): Person {
    return {
      id, name, look: this.lookOf(look), bot, conns: new Set(), offSince: 0, seat: -1, stack: 0, bought: 0, cashed: 0, out: false, owes: false,
      played: false, bank: BANK_MAX, timeouts: 0, leaving: false, topUp: 0, kicked: false, wish: null, asked: 0, about: '', claims: null, local: false, heir: null, from: '', seen: true,
    };
  }
  private lookOf(v: unknown): number { return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < LOOKS ? v : 0; }
  private rename(p: Person, raw: string, look: unknown): void {
    // Those outside look for a free name. They cannot take one away from anybody inside.
    const others = [...this.people.values(), ...(this.door.has(p.id) ? this.door.values() : [])].filter((q) => q !== p);
    const taken = (n: string) => others.some((q) => q.name.toLowerCase() === n.toLowerCase());
    let name = raw;
    for (let i = 2; taken(name); i++) name = `${raw.slice(0, NAME_MAX - 3)} ${i}`;
    p.name = name;
    p.look = this.faceFor(p, this.lookOf(look));
  }
  private faceFor(p: Person, want: number): number { return freeLook(want, new Set(this.seated().filter((q) => q !== p).map((q) => q.look))); }

  /** A page is gone. `left`: on purpose, not because of the connection. */
  drop(conn: Conn, id: string, left = false): void {
    if (this.waitingFor.delete(conn.id)) this.allAnswered();
    const p = this.people.get(id) ?? this.door.get(id);
    if (!p || !p.conns.delete(conn) || p.conns.size) return;
    p.offSince = Date.now();
    if (left && p.wish !== 'chips') p.wish = p.claims = null;
    if (this.door.has(id)) { this.forget(p); return this.murmur(); }
    this.forget(p);
    if (!this.settings.turn) this.newClock(p);
    this.changed();
  }
  /** Nobody stays on the list who is not here, never had a seat and waits for nothing. */
  private forget(p: Person): void {
    if (p.conns.size || p.wish || p.claims) return;
    if (!this.door.delete(p.id) && p.seat < 0 && !p.bought && !this.leads(p.id)) this.people.delete(p.id);
  }
  /** Somebody stands in for an admin who has been gone for a while: whoever that admin has chosen, or else whoever created the table. */
  private cover(): void {
    const boss = this.boss, next = [this.standIn, this.owner].map((id) => this.people.get(id ?? '')).find((p) => p?.conns.size);
    if (boss && next && !this.online(boss) && Date.now() - boss.offSince >= ADMIN_GONE) this.replace(boss, next);
  }
  private replace(boss: Person, p: Person, where = ''): void {
    // Whoever created the table does not stand in for anybody: it is their table.
    const own = p.id === this.owner;
    this.away = own ? [] : [...this.away, boss.id];
    this.makeAdmin(p, `${boss.name} is disconnected. ${p.name}${where} is the admin ${own ? 'again' : `until ${boss.name} is back`}`, `${boss.name} is disconnected. You are the admin ${own ? 'again' : 'until they are back'}`);
  }
  /** Called now and then: questions of people who have been gone for a while are over. More chips can wait longer, the seat is still theirs. */
  tick(): void {
    this.cover();
    // Whoever waits on the laptop that runs the game does not wait for an admin who does not come. And whoever only waits
    // for their own seat gets it as soon as the laptop has left it.
    for (const p of [...this.door.values()]) {
      const c = [...p.conns].find((x) => this.trusted(x) || this.mine(p.id));
      if (c && p.wish) try { this.join(c, p.id, p.name, p.look, { play: p.wish === 'play', was: p.claims ?? undefined }); } catch (e) { if (!(e instanceof GameError)) throw e; }
    }
    if (this.unled !== this.empty) this.changed();
    for (const p of [...this.door.values(), ...this.people.values()]) {
      // Got a yes, but the seat is not waiting for them any more.
      if (p.claims && !p.wish && this.people.get(p.claims)?.heir !== p.id) { this.refuse(p, 'That seat is not free any more'); continue; }
      if (p.conns.size || !(p.wish || p.claims) || p.wish === 'chips' || Date.now() - p.offSince < PATIENT) continue;
      p.wish = p.claims = null;
      this.forget(p);
      this.changed();
    }
  }

  private online = (p: Person): boolean => !!p.bot || p.conns.size > 0;
  /** Has cards in the running hand, or gets them in a moment. */
  private playing(p: Person): boolean { return this.phase !== 'idle' && this.phase !== 'done' && this.inHand.get(p.seat) === p; }
  get humansOnline(): number { return [...this.people.values()].filter((p) => p.conns.size).length; }
  /** There is a chair for one more. */
  private get free(): boolean { return this.seated().length < MAX_SEATS || !!this.absent(); }
  private seated(): Person[] { return [...this.people.values()].filter((p) => p.seat >= 0).sort((a, b) => a.seat - b.seat); }

  private sit(p: Person, want?: number): void {
    if (p.seat >= 0) no('You already have a seat');
    if (this.seated().length >= MAX_SEATS) this.vacate(this.absent() ?? no('All seats are taken'));
    const taken = new Set(this.seated().map((q) => q.seat));
    let seat = -1;
    if (want !== undefined && Number.isInteger(want) && want >= 0 && want < MAX_SEATS && !taken.has(want)) seat = want;
    if (seat < 0) {
      seat = SEAT_ORDER.find((s) => !taken.has(s))!;
    }
    p.look = this.faceFor(p, p.look);
    Object.assign(p, { seat, stack: this.settings.stack, bought: p.bought + this.settings.stack, out: false, owes: p.played, wish: null, claims: null, leaving: false, topUp: 0, timeouts: 0, bank: BANK_MAX });
    this.say(`${p.name} sat down with ${p.stack.toLocaleString('en-IN')}`);
    this.changed();
    this.maybeStart();
  }

  /** Whoever has been gone the longest. Their chair can be given away, their score stays. */
  private absent(): Person | undefined {
    return this.seated().filter((p) => !this.online(p) && !this.playing(p) && Date.now() - p.offSince > GONE).sort((a, b) => a.offSince - b.offSince)[0];
  }

  private stand(p: Person): void {
    if (p.seat < 0) return;
    const h = this.hand;
    if (this.playing(p)) {
      p.leaving = true;
      // Before the cards are out there is no hand to fold yet: deal() does it. Nothing left to decide in an all-in: then
      // the hand is simply played out.
      const e = h?.player(p.seat);
      if (h && e && this.phase !== 'win' && this.phase !== 'show' && !e.folded && e.stack > 0 && !(h.runout && h.status === 'closed')) this.foldNow(p.seat);
      this.changed();
      return;
    }
    this.vacate(p);
    this.changed();
  }
  private vacate(p: Person): void {
    this.say(`${p.name} left with ${p.stack.toLocaleString('en-IN')}`);
    p.cashed += p.stack;
    Object.assign(p, { stack: 0, seat: -1, leaving: false, out: false, topUp: 0, wish: null });
    // Whoever has played stays in the list of scores, bots too: all wins and losses together are always zero.
    if (p.bot && !p.played) this.people.delete(p.id); else if (!p.bot) this.forget(p);
  }

  /** Players who are not connected. Somebody who opens the link on a new device can say: that is me. */
  private gone(me: string): PeekView['gone'] {
    return [...this.people.values()].filter((p) => p.id !== me && !p.bot && !p.kicked && !this.online(p) && (p.seat >= 0 || p.bought > 0)).map((p) => ({ id: p.id, name: p.name, look: p.look, admin: p.id === this.host }));
  }
  /** The player somebody says to be, if that can be true. */
  private claimed(id: string, conn: Conn, by: string): Person {
    const old = this.people.get(id) ?? no('That player is not here');
    if (old.bot || old.kicked || !(old.seat >= 0 || old.bought)) no('That player is not here');
    if (this.online(old)) no('That player is still connected');
    // Their own seat: it only has to be free again.
    if (this.moved.get(by) === id) return old;
    // Nobody can confirm the admin. Only the laptop that runs the game needs no yes for this, once the admin is really gone.
    if (id === this.host && !conn.laptop) no(`${old.name} is the admin, so nobody else can confirm this. Open the table on the device that created it, or on the laptop that runs the game`);
    if (id === this.owner && by === this.host && !conn.laptop) no(`${old.name} created this table. Nobody can take that seat`);
    if (by !== this.host && !conn.laptop) this.notYet(by);
    return old;
  }
  /** `local`: on the laptop that runs the game, or back from there. Then the job of the admin moves with the seat. */
  private claim(p: Person, old: Person, local: boolean): void {
    p.claims = old.id; p.local = local;
    // `heir`: the admin has said yes already, only the hand has to end.
    if (old.heir === p.id || p.id === this.host || (local && (this.unled || this.mine(p.id) === old))) this.giveBack(p); else this.ask(p, 'back');
  }

  // ------------------------------------------------------------------ commands

  command(id: string, m: Command): unknown {
    const p = this.people.get(id) ?? no('Join the table first');
    if (p.kicked) no('The admin removed you from this table');
    this.touched = Date.now();
    switch (m.c) {
      case 'act': return this.playerActs(p, m);
      case 'sit':
        if (p.leaving) { p.leaving = false; return this.changed(); }
        if (p.seat >= 0) no('You already have a seat');
        // A seat always comes with new chips. So it needs a yes every time, or getting up and sitting down again would be a way around it.
        if (this.leads(id)) return this.sit(p, m.seat);
        if (!this.free) no('All seats are taken');
        this.notYet(id);
        return this.ask(p, 'play');
      case 'cancel': p.wish = p.claims = null; p.topUp = 0; return this.changed();
      case 'stand': p.wish = p.claims = null; return this.stand(p);
      case 'out':
        if (p.seat < 0) no('You have no seat');
        p.out = m.on === true; p.timeouts = 0; this.changed(); return this.maybeStart();
      case 'topup': return this.askTopUp(p);
      case 'show': return this.showCards(p, m.which);
      case 'chat': {
        const text = String(m.text ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, CHAT_MAX);
        if (text) this.post('msg', p, text);
        return;
      }
      case 'react': { const r = REACTIONS[m.i]; if (r) this.post('react', p, r); return; }
      case 'look': { const name = cleanName(m.name) || no('Please enter a name'); this.rename(p, name, m.look); if (p.wish) this.ask(p, p.wish); return this.changed(); }
      case 'room': {
        if (!Object.hasOwn(this.roomState, m.key) || Date.now() - this.roomAt < 250) return;
        this.roomAt = Date.now(); this.roomState = { ...this.roomState, [m.key]: !this.roomState[m.key] }; return this.changed();
      }
      case 'history': return { history: this.history.slice(-60) };
      case 'host': {
        const cmd = m.cmd ?? no('Unknown command');
        if (id !== this.host && cmd.do === 'host' && cmd.id === id && this.mayLead(p)) {
          // Their own table, or only as long as the admin is gone.
          if (this.boss && id !== this.owner) return this.replace(this.boss, p, ', on the laptop that runs the game,');
          this.away = [];
          return this.makeAdmin(p, `${p.name} is the admin now`, ADMIN_NOW);
        }
        if (id !== this.host) no('Only the admin can do that');
        return this.hostDoes(p, cmd);
      }
      default: return no('Unknown command');
    }
  }

  private hostDoes(me: Person, m: HostCommand): void {
    const who = () => ('id' in m && this.people.get(m.id)) || no('That player is not here');
    switch (m.do) {
      case 'start': if (this.playable().length < 2) no('Two players are needed'); this.started = true; this.paused = false; this.say('The game is on'); break;
      case 'pause': this.paused = m.on === true; this.say(this.paused ? 'The admin paused the game after this hand' : 'The game goes on'); break;
      case 'bot': {
        const used = new Set([...this.people.values()].filter((p) => !p.bot || p.seat >= 0).map((p) => p.name));
        const free = BOTS.filter((b) => !used.has(b.name));
        if (!free.length || this.seated().length >= MAX_SEATS) no('No more room for bots');
        const b = free[secureInt(free.length)], key = `bot-${b.name.toLowerCase()}`, p = this.people.get(key) ?? this.newPerson(key, b.name, b.look, b.style);
        this.people.set(key, p);
        this.sit(p);
        break;
      }
      case 'kick': {
        const p = who();
        if (p === me) no('You cannot remove yourself');
        if (p.id === this.owner) no(`${p.name} created this table`);
        this.say(`The admin removed ${p.name}`);
        if (!p.bot) { p.kicked = true; this.guests.delete(p.id); }
        // All questions are over with that: what they have asked for, and whether somebody else is them.
        p.wish = p.claims = p.heir = null; p.topUp = 0;
        for (const q of this.people.values()) if (q.heir === p.id) q.heir = null;
        this.turnAway(p.id, 'The admin removed that player');
        for (const c of p.conns) c.send('kicked', {});
        p.conns.clear(); p.offSince = Date.now(); this.stand(p); break;
      }
      case 'pardon': { const p = who(); if (!p.kicked) return; p.kicked = false; this.guests.add(p.id); this.say(`${p.name} may come back`); break; }
      case 'chips': {
        const p = who(), to = whole(m.stack, 0, 100_000_000, 'Chips');
        if (p.seat < 0) no('That player has no seat');
        if (this.playing(p)) no('Chips can only be changed between hands');
        this.say(`The admin changed ${p.name}'s chips from ${p.stack.toLocaleString('en-IN')} to ${to.toLocaleString('en-IN')}`);
        p.bought += to - p.stack; p.stack = to; break;
      }
      case 'host': {
        const p = who();
        if (p.bot) no('A bot cannot be the admin');
        if (p.kicked) no('Let this player back in first');
        if (!p.conns.size) no(`${p.name} is offline`);
        if (p.id === this.host) return;
        // Whoever created the table and gets this back has the last word, no matter who stood in for whom.
        if (p.id === this.owner) this.away = [];
        this.makeAdmin(p, `${p.name} is the admin now`, ADMIN_NOW); break;
      }
      case 'standin': {
        const p = m.id === '' ? null : who();
        if (p?.bot || p === me || p?.kicked) no('That player cannot take over');
        if ((p?.id ?? '') === this.standIn) return;
        this.standIns.set(me.id, p?.id ?? '');
        if (p) this.say(`${p.name} takes over if ${me.name} gets disconnected`);
        break;
      }
      case 'admit': {
        const p = this.door.get(m.id) ?? this.people.get(m.id);
        // The question may have changed while the finger was on its way: then a yes does not count. A no always does, or
        // somebody could get around it by asking something else all the time.
        if (!p?.wish || (m.ok === true && (p.asked !== m.n || (p.wish === 'play' && m.gets !== this.gets(p))))) return;
        this.answer(p, m.ok === true, m.ok === true ? whole(m.gets, 0, 100_000_000, 'Chips') : 0); break;
      }
      case 'settings': {
        const s = { ...this.settings, ...m.settings };
        whole(s.sb, 1, 1_000_000, 'Small blind'); whole(s.bb, 1, 2_000_000, 'Big blind'); whole(s.stack, 2, 100_000_000, 'Starting chips'); whole(s.turn, 0, 300, 'Time to act');
        if (s.bb < s.sb) no('The big blind cannot be smaller than the small blind');
        if (s.stack < s.bb * 5) no('Starting chips should be at least 5 big blinds');
        const old = this.settings;
        this.settings = { sb: s.sb, bb: s.bb, stack: s.stack, turn: s.turn };
        if (this.seated().length) {
          if (old.sb !== s.sb || old.bb !== s.bb) this.say(`Blinds are ${s.sb}/${s.bb} from the next hand`);
          if (old.stack !== s.stack) this.say(`A new stack is ${s.stack.toLocaleString('en-IN')} chips now`);
          if (old.turn !== s.turn) this.say(s.turn ? `Time to act is ${s.turn} seconds now` : 'There is no clock any more');
        }
        // Counts at once, so switching the clock on also helps when somebody keeps the whole table waiting.
        if (old.turn !== s.turn) this.newClock();
        break;
      }
    }
    this.changed();
    this.maybeStart();
  }

  /** Same person, new device: seat, chips and score move over. Never during a hand they have cards in, so this cannot be used to look at them. */
  private giveBack(p: Person): void {
    const old = this.people.get(p.claims ?? '');
    if (!old || old.kicked || this.online(old)) return this.refuse(p, old && !old.kicked ? 'That player is here already' : 'That player is not here any more');
    // One seat, one device.
    this.turnAway(old.id, 'That seat went to another device', p);
    if (this.inHand.get(old.seat) === old) { old.heir = p.id; return this.changed(); }
    // Everybody else needs the admin's yes. When it is the admin who takes the seat, the table hears that.
    const from = old.id, back = this.moved.get(p.id) === from, outside = this.door.delete(p.id), news = p.id === this.host ? `${p.name}, the admin, took over ${old.name}'s seat` : `${old.name} is back on another device`;
    this.people.delete(from); this.people.delete(p.id);
    Object.assign(old, { id: p.id, conns: p.conns, offSince: p.offSince, seen: true, heir: null, claims: null, wish: null, leaving: false });
    if (old.timeouts >= 2) { old.timeouts = 0; old.out = false; }
    this.people.set(old.id, old);
    this.guests.delete(from); this.guests.add(old.id);
    for (const [who, next] of this.standIns) if (next === from) this.standIns.set(who, old.id);
    for (const [who, now] of this.moved) if (now === from) { if (p.local) this.moved.set(who, old.id); else this.moved.delete(who); }
    this.moved.delete(old.id);
    // Seat and chips move with a yes. The job of the admin only moves on the laptop itself. Otherwise somebody who stands in could take the table away from its owner.
    const led = this.host;
    if (p.local) {
      const next = this.standIns.get(from), place = this.away.indexOf(from);
      this.standIns.delete(from);
      if (next !== undefined && next !== old.id) this.standIns.set(old.id, next);
      if (!back) this.moved.set(from, old.id);
      if (this.owner === from) this.owner = old.id;
      if (this.host === from) this.host = old.id;
      if (place >= 0) { this.away.length = place; this.host = old.id; }
    }
    if (outside) for (const c of old.conns) this.welcome(c);
    if (!p.local && this.leads(from) && old.id !== this.host) for (const c of old.conns) c.send('note', { text: `Your seat is back. ${this.admin} is still the admin and can make you the admin under Players` });
    for (const r of this.history) for (const q of r.players) if (q.id === from) q.id = old.id;
    this.secrets.delete(from);
    this.say(news);
    if (this.host === old.id && led !== from && led !== old.id) this.say(`${old.name} is the admin again`);
    this.changed();
    this.maybeStart();
  }

  /** Chips in front of somebody. In a running hand what they have bet is not theirs any more. */
  private front(p: Person): number { return this.hand && this.playing(p) && this.phase !== 'win' ? this.hand.player(p.seat).stack : p.stack; }
  private askTopUp(p: Person): void {
    if (p.seat < 0) no('You have no seat');
    if (this.front(p) >= this.settings.stack) no('You already have a full stack');
    if (p.topUp) return;
    if (!this.leads(p.id)) this.notYet(p.id);
    // Whoever has lost everything and buys in again wants to play. A top-up alone does not end a break.
    if (p.stack <= 0) p.out = false;
    if (!this.leads(p.id)) this.ask(p, 'chips'); else if (this.playing(p)) p.topUp = FULL; else this.topUp(p, FULL);
    this.changed();
    this.maybeStart();
  }
  /** Up to a full stack, but with no more than `most`. */
  private topUp(p: Person, most: number): void {
    p.topUp = 0;
    const add = Math.min(most, this.settings.stack - p.stack);
    // Everything lost since the yes to a few chips: those few are no help, and a whole new stack is a new question.
    if (add <= 0) return;
    if (p.stack <= 0 && add < this.settings.bb * 5) { for (const c of p.conns) c.send('note', { text: `Those ${add.toLocaleString('en-IN')} chips came too late. Ask for a full stack` }); return; }
    p.stack += add; p.bought += add;
    this.say(`${p.name} bought ${add.toLocaleString('en-IN')} more`);
  }

  private showCards(p: Person, which: 0 | 1 | 2): void {
    const rec = this.history.at(-1), cards = this.secrets.get(p.id), row = rec?.players.find((q) => q.id === p.id);
    if (!rec || !cards || !row) return no('You have no cards to show');
    if (![0, 1, 2].includes(which)) return;
    const next = [0, 1].map((i) => (which === 2 || which === i ? cards[i] : row.cards?.[i] ?? HIDDEN));
    if (next.every((c, i) => c === row.cards?.[i])) return;
    row.cards = next;
    if (!next.includes(HIDDEN) && rec.board.length >= 3) row.hand = describe(score([...cards, ...rec.board]));
    this.event({ t: 'show', seat: p.seat });
    if (this.phase === 'done') this.after(T.shown, () => this.nextHand());
    this.changed();
    this.onChange();
  }

  // ------------------------------------------------------------------ chat

  private post(kind: ChatMsg['kind'], p: Person | null, text: string): void {
    const m: ChatMsg = { id: ++this.chatId, at: Date.now(), kind, from: p?.id ?? '', name: p?.name ?? '', look: p?.look ?? 0, text };
    if (kind !== 'react') { this.chat.push(m); if (this.chat.length > 200) this.chat.splice(0, 50); }
    this.all('chat', [m]);
  }
  private say(text: string): void { this.post('sys', null, text); }
  /** Passes a bit of somebody's voice on to everybody else at the table. It is never kept. */
  voice(conn: Conn, id: string, data: Uint8Array): void {
    const me = this.people.get(id);
    if (me?.conns.has(conn)) for (const p of this.people.values()) if (p !== me) for (const c of p.conns) c.voice?.(id, data);
  }
  private all(event: string, data: unknown): void { for (const p of this.people.values()) for (const c of p.conns) c.send(event, data); }

  // ------------------------------------------------------------------ the flow of a hand

  private after(ms: number, then: () => void, least = 0): void {
    if (this.pace) clearTimeout(this.pace);
    if (!this.closed) this.pace = setTimeout(() => { this.pace = null; this.safely(then); }, Math.max(ms * this.speed, least));
  }
  /**
   * A mistake in this program must never leave a table standing still. The hand is called off instead. Chips are only
   * booked at the end of a hand, so everybody has what they had before it.
   */
  private safely(job: () => void): void {
    try { job(); } catch (e) {
      console.error(`Table ${this.code}, hand ${this.handNo}, ${this.phase}:`, e);
      this.stopClock();
      const booked = this.history.at(-1)?.no === this.handNo;
      this.clear();
      this.phase = 'idle';
      if (++this.trouble >= 3) { this.paused = true; this.say('Something is wrong with this table. The game is paused'); } else if (!booked) this.say('Something went wrong. This hand does not count, everybody has their chips back');
      this.changed();
      this.after(T.rest, () => this.nextHand());
    }
  }
  private clear(): void {
    this.hand = null; this.lock = null; this.order = []; this.paying = null;
    this.labels.clear(); this.tabled.clear(); this.won.clear(); this.inHand.clear(); this.waitingFor.clear();
  }
  private event(e: NewEvent): void { this.events.push({ ...e, n: ++this.eventNo } as GameEvent); }

  /** People who get cards in the next hand. */
  private playable(): Person[] { return this.seated().filter((p) => p.stack > 0 && !p.out && !p.leaving && this.online(p)); }

  private maybeStart(): void {
    if (this.phase !== 'idle' || !this.started || this.paused || this.pace) return;
    if (this.playable().length >= 2 && this.humansOnline) this.after(700, () => this.nextHand());
  }

  private nextHand(): void {
    this.clear();
    for (const p of [...this.people.values()]) if (p.heir) { const q = this.door.get(p.heir) ?? this.people.get(p.heir); p.heir = null; if (q?.claims === p.id) this.giveBack(q); }
    for (const p of this.seated()) {
      if (p.leaving) { this.vacate(p); continue; }
      if (p.bot ? p.stack < this.settings.bb * 5 : p.topUp) this.topUp(p, p.bot ? FULL : p.topUp);
      // Won enough in the meantime.
      if (p.wish === 'chips' && p.stack >= this.settings.stack) p.wish = null;
      if (p.timeouts >= 2) p.out = true;
    }
    this.phase = 'idle';
    const ready = this.playable();
    if (!this.started || this.paused || ready.length < 2 || !this.humansOnline) { this.changed(); this.onChange(); return; }

    // Lock a fresh deck and who gets which card of it. Then ask every device for its seed. From here on this hand is
    // dealt, whatever happens: a deck that is thrown away again would look like cheating, and the devices say so.
    this.handNo++;
    this.phase = 'shuffle';
    this.shuffleAt = Date.now();
    this.deck = secureShuffle();
    const id = `${this.code}-${this.handNo}-${secureInt(1e9).toString(36)}`;
    const { leaves, salts } = lockDeck(id, this.deck);
    this.salts = salts;
    this.seeds = [];
    const pos = nextBlinds(ready.map((p) => p.seat), this.blinds, secureInt), active = ready.map((p) => p.seat).filter((s) => !pos.wait.includes(s));
    for (const p of ready) {
      if (pos.wait.includes(p.seat)) continue;
      this.inHand.set(p.seat, p);
      for (const c of p.conns) if (c.commit) this.waitingFor.set(c.id, { conn: c, name: p.name, hash: c.commit });
    }
    // Whoever sits out while a blind passes them posts a big blind when they come back.
    const last = this.blinds, far = (s: number) => (s - last!.bb + MAX_SEATS) % MAX_SEATS;
    const missed = last ? this.seated().filter((p) => p.played && !ready.includes(p) && far(p.seat) <= (far(pos.bb) || MAX_SEATS)) : [];
    this.plan = { ...pos, small: this.settings.sb, big: this.settings.bb, missed };
    this.lock = { hand: id, leaves, players: dealSeats(active, this.plan.button).map((s) => this.inHand.get(s)!.id), commits: [...this.waitingFor].map(([from, w]) => ({ from, name: w.name, hash: w.hash })) };
    this.all('lock', this.lock);
    this.event({ t: 'shuffle' });
    this.changed();
    // Devices answer over the network, and that does not get any faster in a test that plays a hundred times as fast.
    if (this.waitingFor.size) this.after(T.shuffleMax, () => this.deal(), 400); else this.after(T.shuffleMin, () => this.deal());
  }

  commitSeed(conn: Conn, hash: unknown): void { if (typeof hash === 'string' && hash.length === 43) conn.commit = hash; }

  /** A device tells its seed, or says that it has none for this hand. */
  revealSeed(conn: Conn, hand: unknown, seed: unknown, next: unknown): void {
    this.commitSeed(conn, next);
    const w = this.waitingFor.get(conn.id);
    if (this.phase !== 'shuffle' || hand !== this.lock?.hand || !w) return;
    this.waitingFor.delete(conn.id);
    if (typeof seed === 'string' && seed.length <= 64 && seedHash(seed) === w.hash) this.seeds.push({ from: conn.id, name: w.name, seed });
    this.allAnswered();
  }
  private allAnswered(): void {
    if (this.phase === 'shuffle' && !this.waitingFor.size) this.after(Math.max(0, T.shuffleMin - (Date.now() - this.shuffleAt)), () => this.deal());
  }

  private deal(): void {
    const lock = this.lock!, pos = this.plan, ready = [...this.inHand.values()];
    this.order = mixOrder(lock.hand, this.seeds);
    this.all('mix', { hand: lock.hand, seeds: this.seeds });
    const owes = ready.filter((p) => p.owes && p.seat !== pos.bb).map((p) => p.seat);
    this.hand = new Hand({
      players: ready.map((p) => ({ seat: p.seat, stack: p.stack })), button: pos.button, sbSeat: pos.sb, bbSeat: pos.bb, sb: pos.small, bb: pos.big, owes,
      cardAt: (i) => this.deck[this.order[i]],
    });
    for (const p of ready) p.bank = Math.min(BANK_MAX, p.bank + 3);
    if (this.hand.has(pos.sb)) this.labels.set(pos.sb, 'sb');
    for (const seat of owes) this.labels.set(seat, 'post');
    this.labels.set(pos.bb, 'bb');
    this.moves = [...this.labels].map(([seat, kind]): Move => { const e = this.hand!.player(seat); return ['preflop', seat, kind as 'sb' | 'bb' | 'post', e.start - e.stack, e.stack === 0]; });
    this.step++;
    this.phase = 'deal';
    this.event({ t: 'deal', seats: this.hand.dealOrder().map((p) => p.seat) });
    // Somebody left while the deck was being shuffled. It was locked with them already, so they fold right away.
    for (const p of ready) if (p.leaving) this.foldNow(p.seat);
    this.changed();
    this.after(ready.length * 2 * T.dealCard + T.dealEnd, () => this.go());
  }

  /** Looks at the hand and does whatever comes next. */
  private go(): void {
    const h = this.hand!;
    this.stopClock();
    if (h.status === 'betting') {
      this.phase = 'bet';
      this.startClock();
      this.changed();
      return;
    }
    // The betting round is over: bring in the bets, then the next card or the end.
    const back = h.returnUncalled();
    if (back) this.event({ t: 'back', ...back });
    const bets = h.players.some((p) => p.bet > 0);
    if (bets) this.event({ t: 'collect' });
    h.collect();
    this.phase = 'collect';
    this.changed();
    this.after(bets ? T.collect : 120, () => {
      if (h.live.length < 2) return this.payOut();
      if (h.runout && !this.tabled.size) {
        // All-in and nothing left to bet: everybody turns their cards over now.
        this.phase = 'show';
        for (const p of h.live) { this.tabled.add(p.seat); this.event({ t: 'show', seat: p.seat }); }
        this.changed();
        return this.after(T.tableHands, () => (h.finished ? this.payOut() : this.street()));
      }
      if (h.finished) return this.showdown(h.mustShow());
      this.street();
    });
  }

  private street(): void {
    const h = this.hand!, slow = this.tabled.size > 0;
    const cards = h.nextStreet();
    this.labels.clear();
    this.phase = 'street';
    this.event({ t: 'board', cards });
    this.changed();
    this.after(cards.length === 3 ? (slow ? T.runFlop : T.flop) : slow ? T.runCard : T.card, () => this.go());
  }

  private showdown(seats: number[]): void {
    const seat = seats.shift();
    if (seat === undefined) return this.payOut();
    if (this.tabled.has(seat)) return this.showdown(seats);
    this.phase = 'show';
    this.tabled.add(seat);
    this.event({ t: 'show', seat });
    this.changed();
    this.after(T.showOne, () => this.showdown(seats));
  }

  private payOut(): void {
    const h = this.hand!, byFold = h.live.length < 2;
    const pots = joinPots(h.settle());
    const gained = (seat: number) => pots.reduce((n, r) => n + (r.winners.find((w) => w.seat === seat)?.amount ?? 0), 0);
    // From here on the hand counts: chips, blinds and who still owes one are booked together.
    this.secrets.clear();
    this.trouble = 0;
    this.blinds = { sb: this.plan.sb, bb: this.plan.bb };
    for (const [seat, p] of this.inHand) { p.stack = h.player(seat).stack; p.owes = false; p.played = true; this.secrets.set(p.id, h.player(seat).cards); }
    for (const p of this.plan.missed) p.owes = true;
    this.history.push({
      no: this.handNo, at: Date.now(), board: [...h.board], bb: h.bb, byFold, pots, moves: this.moves,
      players: h.players.map((e) => {
        const p = this.inHand.get(e.seat)!, shown = this.tabled.has(e.seat);
        return {
          seat: e.seat, id: p.id, name: p.name, look: p.look, net: e.stack - e.start, won: gained(e.seat), foldedOn: e.foldedOn,
          cards: shown ? [...e.cards] : null, hand: shown ? describe(h.value(e.seat)) : null,
        };
      }),
    });
    if (this.history.length > 200) this.history.splice(0, 50);
    for (const [i, w] of pots.entries()) {
      const names = w.winners.map((x) => this.inHand.get(x.seat)!.name).join(' and ');
      this.say(`${names} won ${i < pots.length - 1 ? 'a side pot of ' : ''}${w.amount.toLocaleString('en-IN')} · ${w.hand ?? 'everyone else folded'}`);
    }
    this.onChange();
    this.pay([...pots], byFold);
  }
  private pay(pots: PotResult[], byFold: boolean): void {
    const pot = pots.shift();
    if (!pot) {
      this.phase = 'done';
      this.changed();
      return this.after(T.rest, () => this.nextHand());
    }
    this.phase = 'win';
    this.paying = { ...pot, part: this.history.at(-1)!.pots.length < 2 ? null : pots.length ? 'side' : 'main' };
    for (const w of pot.winners) this.won.set(w.seat, (this.won.get(w.seat) ?? 0) + w.amount);
    this.event({ t: 'win', pot });
    this.changed();
    this.after(byFold ? T.winFold : T.win, () => this.pay(pots, byFold));
  }

  // ------------------------------------------------------------------ acting

  private playerActs(p: Person, m: Extract<Command, { c: 'act' }>): void {
    const h = this.hand;
    if (!h || this.phase !== 'bet' || this.inHand.get(h.toAct) !== p) no('It is not your turn');
    if (m.hand !== this.handNo || m.step !== this.step) no('Too late, the game has moved on');
    p.timeouts = 0;
    this.act(h!.toAct, { kind: m.kind, to: m.to });
  }

  private act(seat: number, a: Action): void {
    const h = this.hand!, p = this.inHand.get(seat)!, { street } = h;
    let done;
    try { done = h.act(seat, a); } catch (e) { throw new GameError((e as Error).message); }
    if (this.banking) p.bank = Math.max(0, Math.round((this.until - Date.now()) / 1000));
    const label: Label = done.allIn ? 'allin' : done.kind;
    this.labels.set(seat, label);
    this.event({ t: 'act', seat, kind: done.kind, amount: done.paid, allIn: done.allIn });
    this.moves.push([street, seat, done.kind, done.kind === 'bet' || done.kind === 'raise' ? done.to : done.paid, done.allIn]);
    this.step++;
    this.safely(() => this.next(done.kind === 'fold' || done.kind === 'check' ? 260 : 380));
  }
  private foldNow(seat: number): void {
    const h = this.hand!, turn = h.toAct;
    if (!h.forceFold(seat)) return;
    this.labels.set(seat, 'fold');
    this.event({ t: 'act', seat, kind: 'fold', amount: 0, allIn: false });
    this.moves.push([h.street, seat, 'fold', 0, false]);
    // Somebody else is thinking: they keep their clock and the amount they have chosen.
    if (this.phase !== 'bet' || (h.status === 'betting' && h.toAct === turn)) return this.changed();
    this.step++;
    this.safely(() => this.next(260));
  }
  /** Within a betting round the turn passes on at once. When it ends there is a short beat first. */
  private next(beat: number): void {
    const h = this.hand!;
    this.stopClock();
    if (h.status === 'betting') { this.go(); return; }
    this.phase = 'collect';
    this.changed();
    this.after(beat, () => this.go());
  }

  private stopClock(): void {
    if (this.clock) clearTimeout(this.clock);
    if (this.botTimer) clearTimeout(this.botTimer);
    this.clock = this.botTimer = null;
    this.banking = false;
    this.since = this.until = 0;
  }
  /** The time to act has changed for whoever is thinking right now (or only if that is `who`). */
  private newClock(who?: Person): void {
    const p = this.phase === 'bet' && this.hand ? this.inHand.get(this.hand.toAct) : undefined;
    if (p && !p.bot && (!who || who === p)) this.startClock();
  }
  private startClock(): void {
    const h = this.hand!, seat = h.toAct, p = this.inHand.get(seat)!;
    this.stopClock();
    if (this.closed) return;
    this.since = Date.now();
    if (p.bot) {
      this.botTimer = setTimeout(() => this.safely(() => {
        const legal = h.legal(seat)!, me = h.player(seat);
        this.act(seat, decide({ cards: [...me.cards], board: [...h.board], pot: h.potTotal, rivals: h.live.length - 1, legal, bb: h.bb, bet: me.bet }, p.bot!));
      }), (900 + secureInt(1500)) * this.speed);
      return;
    }
    if (this.settings.turn || !this.online(p)) this.countdown(seat, p, this.settings.turn || LAST_CALL);
    else this.clock = setTimeout(() => { this.countdown(seat, p, LAST_CALL); this.changed(); }, this.patience);
  }
  private countdown(seat: number, p: Person, secs: number): void {
    this.since = Date.now();
    this.until = this.since + secs * 1000;
    this.clock = setTimeout(() => {
      if (p.bank > 0 && this.online(p)) {
        this.banking = true;
        this.since = Date.now();
        this.until = this.since + p.bank * 1000;
        this.clock = setTimeout(() => this.safely(() => { p.bank = 0; this.timeUp(seat, p); }), p.bank * 1000);
        this.changed();
      } else this.safely(() => this.timeUp(seat, p));
    }, secs * 1000);
  }
  private timeUp(seat: number, p: Person): void {
    p.timeouts++;
    this.banking = false;
    this.act(seat, { kind: this.hand!.legal(seat)!.canCheck ? 'check' : 'fold' });
  }

  // ------------------------------------------------------------------ what everybody sees

  private changed(): void {
    if (this.pushing) return;
    this.pushing = true;
    queueMicrotask(() => { this.pushing = false; this.push(); });
  }
  /** Something happened in front of the door. Told a few times a second at most, so strangers cannot keep the whole table busy by knocking. */
  private murmur(): void { if (!this.closed) this.noise ??= setTimeout(() => { this.noise = null; this.changed(); }, 200); }

  private proof(index: number): Proof { const at = this.order[index]; return [index, this.deck[at], this.salts[at]]; }
  private net(p: Person): number {
    const live = this.hand && this.phase !== 'win' && this.phase !== 'done' && this.inHand.get(p.seat) === p ? this.hand.player(p.seat) : null;
    return (live ? live.stack + live.total : p.stack) + p.cashed - p.bought;
  }

  private seatView(p: Person): SeatView {
    const h = this.hand, e = h && this.inHand.get(p.seat) === p ? h.player(p.seat) : null;
    const over = this.phase === 'win' || this.phase === 'done';
    const row = over && e ? this.history.at(-1)!.players.find((q) => q.id === p.id) ?? null : null;
    let status: SeatStatus = p.stack <= 0 ? 'bust' : !this.online(p) ? 'away' : p.out ? 'out' : 'wait';
    if (e) status = e.folded ? 'folded' : e.stack === 0 && !over ? 'allin' : 'in';
    let cards: Card[] | null = null, name: string | null = null;
    if (e) {
      const shown = row ? row.cards : this.tabled.has(p.seat) ? e.cards : null;
      cards = shown ? [...shown] : e.folded ? null : [HIDDEN, HIDDEN];
      if (shown && !shown.includes(HIDDEN) && h!.board.length >= 3) name = describe(score([...shown, ...h!.board]));
    }
    // While pots are still being paid one by one, only show what has arrived.
    const pending = over && e ? (row?.won ?? 0) - (this.won.get(p.seat) ?? 0) : 0;
    return {
      seat: p.seat, id: p.id, name: p.name, look: p.look, bot: !!p.bot, online: this.online(p), status,
      stack: (e && !over ? e.stack : p.stack) - pending, bet: e?.bet ?? 0, label: this.labels.get(p.seat) ?? null,
      cards, hand: name, won: this.won.get(p.seat) ?? 0, net: this.net(p),
    };
  }

  private wasName = (p: Person): string | null => (p.claims ? this.people.get(p.claims)?.name ?? null : null);
  /** The chips a yes would bring right now. */
  private gets(p: Person): number { return p.wish === 'play' ? this.settings.stack : p.wish === 'chips' ? Math.max(0, this.settings.stack - this.front(p)) : 0; }
  private askView(p: Person): AskView {
    return { n: p.asked, id: p.id, name: p.name, look: p.look, wish: p.wish!, was: this.wasName(p), has: this.front(p), gets: this.gets(p), bought: p.bought };
  }
  private doorView(p: Person): DoorView {
    return { code: this.code, table: this.name, admin: this.admin, here: !!this.boss && this.online(this.boss), wish: p.wish ?? 'back', was: this.wasName(p), soon: !p.wish, mac: [...p.conns].some((c) => c.laptop), moved: !!this.people.get(this.moved.get(p.id) ?? '') };
  }

  private viewFor(p: Person, conn: Conn, ev: GameEvent[]): View {
    const h = this.hand, now = Date.now(), betting = this.phase === 'bet';
    const e = h && this.inHand.get(p.seat) === p ? h.player(p.seat) : null;
    const over = this.phase === 'win' || this.phase === 'done';
    let box: string | null = null;
    if (e) { const [a, b] = h!.cardIndex(p.seat); box = seal(conn.key, { cards: e.cards, proofs: [this.proof(a), this.proof(b)] } satisfies Box); }
    const open: Proof[] = [];
    if (h) {
      h.board.forEach((_, i) => open.push(this.proof(h.boardIndex(i))));
      for (const q of h.players) {
        const shown = over ? this.history.at(-1)!.players.find((r) => r.seat === q.seat)?.cards : this.tabled.has(q.seat) ? q.cards : null;
        if (shown) h.cardIndex(q.seat).forEach((i, k) => { if (shown[k] !== HIDDEN) open.push(this.proof(i)); });
      }
    }
    const secret = this.secrets.get(p.id), row = this.history.at(-1)?.players.find((q) => q.id === p.id);
    const can: [boolean, boolean] | null = secret && row ? [row.cards?.[0] === undefined || row.cards[0] === HIDDEN, row.cards?.[1] === undefined || row.cards[1] === HIDDEN] : null;
    return {
      code: this.code, name: this.name, now, phase: this.phase, started: this.started, paused: this.paused, owner: this.owner, host: this.host, standIn: this.standIn, settings: this.settings,
      seats: this.seated().map((q) => this.seatView(q)),
      hand: h && {
        no: this.handNo, id: this.lock!.hand, sb: h.sb, bb: h.bb, street: h.street, button: h.button, board: [...h.board],
        pots: over ? [] : h.pots.map((x) => x.amount), total: over ? 0 : h.potTotal, currentBet: h.currentBet, toAct: betting ? h.toAct : -1,
        step: this.step, since: this.since, until: this.until, bank: this.banking, paying: over ? this.paying : null, open,
      },
      free: this.free,
      // Without the moves: they are long, and only asked for when somebody reads about old hands.
      last: this.history.length ? { ...this.history.at(-1)!, moves: undefined } : null,
      people: [...this.people.values()].map((q) => ({ id: q.id, name: q.name, look: q.look, online: this.online(q), seat: q.seat, bot: !!q.bot, net: this.net(q), bought: q.bought, removed: q.kicked })),
      asks: p.id === this.host ? [...this.door.values(), ...this.people.values()].filter((q) => q.wish).sort((a, b) => a.asked - b.asked).map((q) => this.askView(q)) : [],
      room: this.roomState, ev,
      me: {
        id: p.id, seat: p.seat, host: p.id === this.host, box, legal: betting && e ? h!.legal(p.seat) : null, bank: p.bank,
        canShow: can && (can[0] || can[1]) ? can : null, out: p.out, asking: p.wish, claims: this.wasName(p), topUp: p.topUp > 0, mayLead: this.mayLead(p), leaving: p.leaving,
        passed: !!h && this.plan.wait.includes(p.seat) && !e,
      },
    };
  }

  private push(): void {
    const ev = this.events;
    this.events = [];
    this.empty = this.unled;
    for (const p of this.people.values()) for (const c of p.conns) {
      try { c.send('view', this.viewFor(p, c, ev)); } catch (e) { console.error(`Table ${this.code}, what ${p.seat} sees:`, e); }
    }
    for (const p of this.door.values()) this.tell(p);
    for (const id of this.told.keys()) if (!this.door.has(id)) this.told.delete(id);
  }
  /** Those outside only hear about it when something about their own question changes. */
  private tell(p: Person): void {
    const d = this.doorView(p), text = JSON.stringify(d);
    if (this.told.get(p.id) === text) return;
    this.told.set(p.id, text);
    for (const c of p.conns) c.send('door', d);
  }

  // ------------------------------------------------------------------ saving

  /** Chips are only booked when a hand is over, so a crash in the middle of a hand gives everyone their chips back. */
  save(): Saved {
    return {
      code: this.code, name: this.name, owner: this.owner, host: this.host, settings: this.settings, started: this.started, paused: this.paused, handNo: this.handNo, blinds: this.blinds, at: this.touched,
      people: [...this.people.values()].map(({ conns: _c, offSince: _o, wish: _w, asked: _a, about: _b, claims: _k, local: _l, heir: _h, from: _f, seen: _s, ...p }) => p), guests: [...this.guests], standIns: [...this.standIns], away: this.away, moved: [...this.moved],
      history: this.history.slice(-60), chat: this.chat.slice(-80),
    };
  }
  static load(s: Saved): Room {
    const r = new Room(s.code, s.name), { sb, bb, stack, turn } = { ...DEFAULTS, ...s.settings };
    // In tables from before, the admin could change by itself. Whoever came first is the one who created it.
    const owner = s.owner ?? s.people.find((p) => !p.bot)?.id ?? s.host, guests = new Set(s.guests ?? s.people.filter((p) => !p.kicked).map((p) => p.id));
    Object.assign(r, { owner, host: s.owner ? s.host : owner, guests, standIns: new Map(s.standIns), away: s.away ?? [], moved: new Map(s.moved), settings: { sb, bb, stack, turn }, started: s.started, paused: s.paused === true, handNo: s.handNo, blinds: s.blinds ?? null, history: s.history.filter((h) => h.pots.length), chat: s.chat, chatId: s.chat.at(-1)?.id ?? 0, touched: s.at });
    // Before, a yes to more chips was only yes or no.
    const agreed = (v: unknown) => (typeof v === 'number' ? v : v ? FULL : 0);
    for (const p of s.people) r.people.set(p.id, { ...p, topUp: agreed(p.topUp), conns: new Set(), offSince: Date.now(), wish: null, asked: 0, about: '', claims: null, local: false, heir: null, from: '', seen: false });
    // Whoever was on their way out when the program stopped is out now.
    for (const p of r.seated()) if (p.leaving || p.kicked) r.vacate(p);
    return r;
  }
  /** Stops all clocks for good. */
  close(): void { this.closed = true; for (const t of [this.pace, this.noise]) if (t) clearTimeout(t); this.pace = this.noise = null; this.stopClock(); }
}
