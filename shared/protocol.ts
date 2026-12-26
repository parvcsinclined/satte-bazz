// Everything that travels between the server and the players' screens.
import type { Card } from './cards.ts';
import type { DoneKind, Legal, PotResult, Street } from './engine.ts';
import type { Proof } from './fair.ts';

export const MAX_SEATS = 9;
export const LOOKS = 12;
export const NAME_MAX = 14;
export const CHAT_MAX = 240;
export const REACTIONS = ['👍', '😂', '😮', '😭', '🔥', '🙏', '🤡', '💀'] as const;

export interface Settings {
  sb: number;
  bb: number;
  /** chips you get when you sit down or buy in again */
  stack: number;
  /** seconds to act, 0 = no clock */
  turn: number;
}
export const DEFAULTS: Settings = { sb: 10, bb: 20, stack: 2000, turn: 30 };

/** What only the admin can give: a seat with chips, a look at the table, the old seat on a new device, or more chips. */
export type Wish = 'play' | 'watch' | 'back' | 'chips';
export interface AskView {
  /** the number of this question. It changes with everything the admin reads in it, so a yes can never mean something else */ n: number;
  id: string; name: string; look: number; wish: Wish;
  /** the player they say they are, on a new device */ was: string | null;
  /** chips in front of them, chips a yes would bring, and everything they have bought so far */ has: number; gets: number; bought: number;
}
/** All that somebody sees who waits for the admin's yes to come in. Nothing about the game itself. */
export interface DoorView {
  code: string; table: string; admin: string;
  /** the admin is at the table right now */ here: boolean;
  wish: Wish; was: string | null;
  /** the admin said yes, but the old seat still has cards in the running hand */ soon: boolean;
  /** a page on the laptop that runs the game: it opens by itself when no admin is here for a while */ mac: boolean;
  /** their own seat is open on the laptop. They get it back by themselves once the table is closed there */ moved: boolean;
}
/** What the link shows before anybody comes in. */
export interface PeekView {
  name: string; players: { name: string; look: number }[]; admin: string; here: boolean;
  /** already let in once, so the door is open */ known: boolean; full: boolean;
  /** nobody is here who could say yes, but this is a page on the laptop that runs the game: comes in without one */ lead: boolean;
  /** players who are not connected. `admin`: nobody could confirm that one */ gone: { id: string; name: string; look: number; admin: boolean }[];
}

/**
 * idle     nobody is playing          shuffle  the deck is being locked and mixed
 * deal     cards fly out              bet      someone has to act
 * collect  bets slide to the pot      street   new board cards
 * show     hands are turned over      win      a pot is pushed to the winner
 * done     short break                (then the next hand)
 */
export type Phase = 'idle' | 'shuffle' | 'deal' | 'bet' | 'collect' | 'street' | 'show' | 'win' | 'done';

/** in = in the hand, wait = next hand, out = sitting out, away = lost connection, bust = no chips */
export type SeatStatus = 'in' | 'folded' | 'allin' | 'wait' | 'out' | 'away' | 'bust';
export type Label = DoneKind | 'allin' | 'sb' | 'bb' | 'post';

export interface SeatView {
  seat: number;
  id: string;
  name: string;
  look: number;
  bot: boolean;
  online: boolean;
  status: SeatStatus;
  stack: number;
  bet: number;
  label: Label | null;
  /** null = no cards. -1 = a card you may not see */
  cards: Card[] | null;
  /** name of the hand once it is shown */
  hand: string | null;
  won: number;
  /** everything won or lost at this table so far */
  net: number;
}

export interface HandView {
  no: number;
  id: string;
  sb: number;
  bb: number;
  street: Street;
  button: number;
  board: Card[];
  /** chips already in the middle */
  pots: number[];
  /** middle plus all bets in front of the players */
  total: number;
  currentBet: number;
  toAct: number;
  /** grows with every action, so a late click can never hit the wrong decision */
  step: number;
  /** server clock, ms. 0 = no clock */
  since: number;
  until: number;
  /** the time bank is running */
  bank: boolean;
  /** the pot that is being paid right now */
  paying: Paying | null;
  /** cards everyone can check */
  open: Proof[];
}

/** `part`: which pot it is, when there is more than one. Side pots come first, the main pot last. */
export interface Paying extends PotResult { part: 'main' | 'side' | null }

/** One move: which round it was in, whose seat, what, how many chips (for a bet or a raise: up to how many), and all in or not. */
export type Move = [street: Street, seat: number, kind: DoneKind | 'sb' | 'bb' | 'post', chips: number, allIn: boolean];
export interface HandRecord {
  no: number;
  at: number;
  board: Card[];
  bb: number;
  /** true when everybody else folded */
  byFold: boolean;
  pots: PotResult[];
  players: {
    seat: number; id: string; name: string; look: number;
    /** chips won (+) or lost (-) in this hand */
    net: number;
    won: number;
    foldedOn: Street | null;
    /** null = never shown. -1 = that one card was not shown */
    cards: Card[] | null;
    hand: string | null;
  }[];
  /** everything that happened, in order. Missing in hands from before this was written down */
  moves?: Move[];
}

export interface PersonView { id: string; name: string; look: number; online: boolean; seat: number; bot: boolean; net: number; bought: number; /** by the admin */ removed: boolean }

/** Light and fan in the 3D room are shared by everyone in it. */
export interface RoomState { tube: boolean; fairy: boolean; fan: boolean }

export type GameEvent = { n: number } & (
  | { t: 'shuffle' }
  | { t: 'deal'; seats: number[] }
  | { t: 'act'; seat: number; kind: Label; amount: number; allIn: boolean }
  | { t: 'back'; seat: number; amount: number }
  | { t: 'collect' }
  | { t: 'board'; cards: Card[] }
  | { t: 'show'; seat: number }
  | { t: 'win'; pot: PotResult }
);
/** Same as Omit, but keeps the different event shapes apart. */
export type NewEvent = GameEvent extends infer E ? (E extends GameEvent ? Omit<E, 'n'> : never) : never;

export interface MeView {
  id: string;
  seat: number;
  host: boolean;
  /** your cards, sealed for this device */
  box: string | null;
  legal: Legal | null;
  /** seconds left in your time bank */
  bank: number;
  /** you can still show these cards of the last finished hand */
  canShow: [boolean, boolean] | null;
  out: boolean;
  /** what you are waiting for the admin's yes for */
  asking: Wish | null;
  /** name of the player whose seat you asked back on this device */
  claims: string | null;
  /** the admin said yes to more chips, they come after this hand */
  topUp: boolean;
  /** could be the admin with one tap: whoever created the table, or a page on the laptop that runs the game while no admin is here */
  mayLead: boolean;
  leaving: boolean;
  /** no cards in this hand, because the button is just passing your place */
  passed: boolean;
}

export interface View {
  code: string;
  name: string;
  now: number;
  phase: Phase;
  started: boolean;
  paused: boolean;
  /** who created the table. This person is the admin, and can always take that back after lending it to somebody */
  owner: string;
  /** the admin right now */
  host: string;
  /** who takes over when the admin gets disconnected. '' = nobody, null = the admin has not chosen yet */
  standIn: string | null;
  settings: Settings;
  seats: SeatView[];
  /** there is a chair for one more */
  free: boolean;
  hand: HandView | null;
  last: HandRecord | null;
  people: PersonView[];
  /** who waits for the admin's yes, the longest first. Only the admin gets this list */
  asks: AskView[];
  room: RoomState;
  ev: GameEvent[];
  me: MeView;
}

export interface Box { cards: Card[]; proofs: Proof[] }

export interface ChatMsg { id: number; at: number; kind: 'msg' | 'react' | 'sys'; from: string; name: string; look: number; text: string }

export interface Hello { spub: string; nonce: string }
/** The service that carries the link for everywhere: Cloudflare, or localhost.run through ssh. */
export type LinkBy = 'cloudflare' | 'ssh';
/** fetch = the program for it is being fetched, open = the link is being opened, `part` = how much is fetched, 0 to 1 */
export interface LinkState { step: 'off' | 'fetch' | 'open' | 'on' | 'fail'; by: LinkBy; url: string | null; part: number; why: string | null; /** the service gives out no new link before this moment. The game waits for it and goes on by itself */ until: number | null }
export interface Info {
  /** `share` is the address that never changes */ fixed: boolean;
  /** addresses in the same Wi-Fi. Nobody from far away gets to see them */
  lan: string[];
  /** the link that works everywhere, once it is open */
  share: string | null;
  intro: string | null;
  /** a random mark of this running game, so the link can be checked */
  run: string;
  /** the version of the page the laptop hands out right now */
  page: string;
  /** set only on the laptop the game runs on: there the link can be switched on and off */
  link: LinkState | null;
  /** people at all tables right now, also only on the laptop */
  online: number | null;
}
export type Reply<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type HostCommand =
  | { do: 'start' } | { do: 'pause'; on: boolean } | { do: 'bot' } | { do: 'kick'; id: string } | { do: 'pardon'; id: string }
  | { do: 'chips'; id: string; stack: number } | /** makes somebody the admin */ { do: 'host'; id: string } | /** '' = nobody */ { do: 'standin'; id: string }
  | { do: 'settings'; settings: Partial<Settings> } | /** `n` and `gets` as the admin has read them */ { do: 'admit'; id: string; n: number; gets: number; ok: boolean };

export type Command =
  | { c: 'act'; step: number; hand: number; kind: 'fold' | 'check' | 'call' | 'raise'; to?: number }
  | { c: 'sit'; seat?: number } | { c: 'stand' } | { c: 'out'; on: boolean } | { c: 'topup' } | /** takes back what was asked */ { c: 'cancel' }
  | { c: 'show'; which: 0 | 1 | 2 } | { c: 'chat'; text: string } | { c: 'react'; i: number }
  | { c: 'look'; name: string; look: number } | { c: 'room'; key: keyof RoomState }
  | { c: 'history' } | { c: 'host'; cmd: HostCommand };
