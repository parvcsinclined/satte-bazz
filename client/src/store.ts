// Everything the screen knows. The 2D and the 3D view read the same state, so switching never touches the game.
import { create } from 'zustand';
import type { Card } from '../../shared/cards.ts';
import type { ChatMsg, Command, DoorView, GameEvent, HostCommand, Info, LinkBy, PersonView, Reply, SeatView, View } from '../../shared/protocol.ts';
import { newKeys, type KeyPair } from '../../shared/seal.ts';
import { Net, type FairState, type How } from './net.ts';
import { dealer, lookAgain } from './where.ts';

export type Mode = '2d' | '3d';
export type Panel = 'players' | 'invite' | 'history' | 'settings' | 'fair' | 'help' | 'standin' | 'leave' | null;
export interface Prefs { name: string; look: number; sound: boolean; /** hear the others talk */ voices: boolean; four: boolean; hide: boolean; mode: Mode; quality: 'auto' | 'low' | 'high' }

const params = new URLSearchParams(location.search);
/** ?me=2 gives a second identity in the same browser, handy for trying things out alone. */
const box = `satte${params.get('me') ? `-${params.get('me')}` : ''}`;
const read = <T>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(`${box}.${k}`) ?? 'null') as T; } catch { return null; } };
const write = (k: string, v: unknown): void => { try { localStorage.setItem(`${box}.${k}`, JSON.stringify(v)); } catch { /* private window: works, but is forgotten on reload */ } };

const DEFAULT_PREFS: Prefs = { name: '', look: Math.floor(Math.random() * 12), sound: true, voices: true, four: false, hide: false, mode: '2d', quality: 'auto' };

export interface State {
  status: 'connecting' | 'on' | 'off';
  view: View | null;
  cards: Card[] | null;
  fair: FairState | null;
  chat: ChatMsg[];
  /** newest message or reaction of every person, shown as a bubble */
  bubbles: Record<string, { id: number; text: string; react: boolean }>;
  unread: number;
  chatOpen: boolean;
  panel: Panel;
  prefs: Prefs;
  info: Info | null;
  toast: { id: number; text: string; bad: boolean } | null;
  /** in front of the door, waiting for the admin's yes */
  door: DoorView | null;
  /** why you are not at the table any more */
  out: string | null;
  /** 3D is ready to be shown */
  ready3d: boolean;
  /** how much of the room has arrived, 0 to 1 */
  part3d: number;
  /** no = never switched on, ask = the browser is asking for it */
  mic: 'no' | 'ask' | 'on' | 'mute';
  /** whose voice is heard right now, yours as well */
  talking: Record<string, true>;
  /** everybody who has talked so far, and whether you want to hear them */
  talkers: Record<string, 'on' | 'off'>;
  set: (s: Partial<State>) => void;
}
export const useStore = create<State>((set) => ({
  status: 'connecting', view: null, cards: null, fair: null, chat: [], bubbles: {}, unread: 0, chatOpen: false, panel: null,
  prefs: { ...DEFAULT_PREFS, ...read<Partial<Prefs>>('prefs') }, info: null, toast: null, door: null, out: null, ready3d: false, part3d: 0, mic: 'no', talking: {}, talkers: {}, set,
}));
export const state = (): State => useStore.getState();
export const setPrefs = (p: Partial<Prefs>): void => { const prefs = { ...state().prefs, ...p }; useStore.setState({ prefs }); write('prefs', prefs); };

// ---- clock: the server says when a turn ends, phones are often a few seconds off
let offset = 0;
export const serverNow = (): number => Date.now() + offset;

// ---- events, for sound and movement
type Listener = (e: GameEvent, v: View) => void;
const listeners = new Set<Listener>();
export const onEvent = (f: Listener): (() => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
let lastEvent = -1, eventTable = '';

let keys = read<KeyPair>('keys');
if (!keys?.secret) { keys = newKeys(); write('keys', keys); }

let toastId = 0, bubbleId = 0;
export const toast = (text: string, bad = false): void => {
  const id = ++toastId;
  useStore.setState({ toast: { id, text, bad } });
  setTimeout(() => { if (state().toast?.id === id) useStore.setState({ toast: null }); }, Math.max(bad ? 4200 : 2600, text.length * 65));
};
const bubble = (m: ChatMsg): void => {
  const id = ++bubbleId;
  useStore.setState((s) => ({ bubbles: { ...s.bubbles, [m.from]: { id, text: m.text, react: m.kind === 'react' } } }));
  setTimeout(() => useStore.setState((s) => { if (s.bubbles[m.from]?.id !== id) return s; const { [m.from]: _, ...rest } = s.bubbles; return { bubbles: rest }; }), m.kind === 'react' ? 2600 : 2800 + m.text.length * 45);
};

/** The link friends have right now. When it breaks, a new one has a new address, and the laptop has to say so. */
let sent: string | null = null;
const gotInfo = (info: Info): void => {
  const before = state().info?.link?.step;
  useStore.setState({ info });
  if (!info.link) return;
  if (info.share) { if (sent && sent !== info.share) toast('Your link broke and has a new address. Send it again.', true); else if (before === 'fail' && state().panel !== 'invite') toast('The link for friends is open now. Press + to send it.'); sent = info.share; }
  else if (info.link.step === 'off') sent = null;
  else if (info.link.step === 'fail' && before !== 'fail' && state().panel !== 'invite') { const { until } = info.link; if (until) toast(`The link for friends opens at ${clockBy(until)}.`); else toast('The link for friends is not open yet. The game keeps trying.', true); }
};

/** After a restart the laptop may have a newer game, and the files of the old one are gone. A page that is still open gets the new one by itself, once. Name, seat and chips are kept. */
const mine = document.querySelector<HTMLMetaElement>('meta[name="edition"]')?.content ?? '';
const outdated = (now: string): boolean => {
  if (!now || !mine || mine.startsWith('%') || now === mine) return false;
  try { if (sessionStorage.getItem('satte.edition') === now) return false; sessionStorage.setItem('satte.edition', now); return true; } catch { return false; }
};

/** Phones throw pages away when somebody writes in another app. A page that was waiting in front of a door goes on waiting there. */
let noted = true;
const waitAt = (w: ({ code: string } & How) | null): void => { noted = !!w; try { if (w) sessionStorage.setItem(`${box}.door`, JSON.stringify(w)); else sessionStorage.removeItem(`${box}.door`); } catch { /* private window */ } };
export const waitedAt = (code: string): How | null => { try { const w = JSON.parse(sessionStorage.getItem(`${box}.door`) ?? 'null') as ({ code: string } & How) | null; return w?.code === code ? { play: w.play, was: w.was } : null; } catch { return null; } };

let left = false;
export const net = new Net(dealer, keys, {
  status: (status) => { useStore.setState({ status }); if (status === 'off') void lookAgain(() => state().status !== 'on'); if (status === 'on') void net.info().then((r) => { if (!r.ok) return; if (outdated(r.page)) location.reload(); else gotInfo(r); }); },
  info: gotInfo,
  view: (view, cards, fair) => {
    if (left) return;
    offset = view.now - Date.now();
    const top = view.ev.at(-1)?.n ?? -1;
    // Coming in or back: do not replay what has already happened. A lower number means the table was restarted.
    const fresh = eventTable !== view.code || lastEvent < 0 || top < lastEvent;
    const news = fresh ? [] : view.ev.filter((e) => e.n > lastEvent);
    eventTable = view.code; lastEvent = Math.max(top, fresh ? 0 : lastEvent);
    if (noted) waitAt(null);
    useStore.setState({ view, cards, fair, door: null, out: null });
    for (const e of news) for (const f of listeners) f(e, view);
  },
  chat: (list) => {
    if (list.length === 1) {
      const m = list[0];
      if (m.kind !== 'sys') bubble(m);
      if (m.kind === 'react') { for (const f of chatListeners) f(m); return; }
      for (const f of chatListeners) f(m);
      useStore.setState((s) => (s.chat.some((c) => c.id === m.id) ? s : { chat: [...s.chat.slice(-199), m], unread: s.chatOpen || m.kind === 'sys' || m.from === net.id ? s.unread : s.unread + 1 }));
    } else useStore.setState({ chat: list });
  },
  door: (door) => { if (!left) useStore.setState({ door, view: null, cards: null, panel: null, chatOpen: false }); },
  out: (out, removed) => {
    lastEvent = -1;
    waitAt(null);
    if (removed) history.replaceState(null, '', `/${location.search}`);
    useStore.setState({ out, door: null, view: null, cards: null, panel: null, chatOpen: false });
  },
  note: (text, good) => toast(text, !good),
});
if (!state().prefs.voices) void net.ears(false);
const chatListeners = new Set<(m: ChatMsg) => void>();
export const onChat = (f: (m: ChatMsg) => void): (() => void) => { chatListeners.add(f); return () => { chatListeners.delete(f); }; };

export async function send(c: Command): Promise<boolean> {
  const r: Reply = await net.cmd(c);
  if (!r.ok) toast(r.error, true);
  return r.ok;
}
export const host = (cmd: HostCommand): Promise<boolean> => send({ c: 'host', cmd });

/** Goes to a table. Whoever is new there waits in front of the door until the admin says yes. Gives back what went wrong. */
export async function enter(code: string, how: How = { play: true }): Promise<string | null> {
  left = false;
  const { name, look } = state().prefs, r = await net.join(code, name.trim(), look, how);
  if (!r.ok) return r.error;
  history.replaceState(null, '', `/t/${r.code}${location.search}`);
  write('last', r.code);
  if (r.outside) waitAt({ code: r.code, ...how });
  useStore.setState({ out: null });
  return null;
}
export async function open(table: string, settings: object): Promise<string | null> {
  left = false;
  const { name, look } = state().prefs, r = await net.create({ name: name.trim(), look, table, settings });
  if (!r.ok) return r.error;
  history.replaceState(null, '', `/t/${r.code}${location.search}`);
  write('last', r.code);
  useStore.setState({ out: null });
  return null;
}
export const lastTable = (): string | null => read<string>('last');
export async function leave(): Promise<void> {
  // Whoever stops waiting in front of the door still sees the table they came for.
  const inside = !!state().view;
  if ((state().view?.me.seat ?? -1) >= 0) await net.cmd({ c: 'stand' });
  left = true;
  await net.leave();
  lastEvent = -1;
  waitAt(null);
  if (inside) { write('last', null); history.replaceState(null, '', `/${location.search}`); }
  useStore.setState({ view: null, door: null, cards: null, fair: null, chat: [], panel: null, chatOpen: false, unread: 0, bubbles: {} });
}
export const loadInfo = async (): Promise<void> => { const r = await net.info(); if (r.ok) gotInfo(r); };
export const setLink = async (by: LinkBy | null): Promise<void> => { const r = await net.link(by); if (r.ok) gotInfo(r); else toast(r.error, true); };

// ---- small helpers used everywhere
export const fmt = (n: number): string => Math.round(n).toLocaleString('en-IN');
/** What somebody reads when the room did not arrive. */
export const AWAY = 'The 3D room did not arrive. Check your connection, then tap 3D again.';
/** A time of day, the way this device writes it. */
export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** The same for something that is promised: the next full minute, never one that is already over. */
export const clockBy = (at: number): string => clock(Math.ceil(at / 60_000) * 60_000);
/** 12,500 -> 12.5k, for tight places */
export const short = (n: number): string => (n < 10_000 ? fmt(n) : n < 1_000_000 ? `${+(n / 1000).toFixed(n < 100_000 ? 1 : 0)}k` : `${+(n / 1_000_000).toFixed(2)}M`);
export const signed = (n: number): string => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');
/** "You and Raju": you always come first. */
export const together = (names: string[], glue = ' and '): string => [...names].sort((a, b) => Number(b === 'You') - Number(a === 'You')).join(glue);
/** What the admin is called. "You" when it is you. */
export const adminOf = (v: View): string => (v.me.host ? 'You' : v.people.find((p) => p.id === v.host)?.name ?? 'The admin');
/** Everybody else with a connection who could be the admin. */
export const friends = (v: View): PersonView[] => v.people.filter((p) => !p.bot && !p.removed && p.online && p.id !== v.me.id);
export const mySeat = (v: View): SeatView | undefined => v.seats.find((s) => s.seat === v.me.seat);
/** Everybody in the order they sit, beginning with you (or with the first seat when you only watch). */
export const seatsFromMe = (v: View): SeatView[] => { const from = v.me.seat; return [...v.seats].sort((a, b) => ((a.seat - from + 9) % 9) - ((b.seat - from + 9) % 9)); };
