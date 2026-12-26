// What others want from the admin: to come in, a seat, more chips, or their old seat on a new device.
import { useEffect, useRef, useState } from 'react';
import type { AskView, View } from '../../../shared/protocol.ts';
import { buzz, play } from '../sound.ts';
import { adminOf, fmt, host, useStore } from '../store.ts';
import { Icon } from './Icon.tsx';
import { Face } from './Table2D.tsx';

const YES = { play: 'Let in', watch: 'Let in', back: 'Yes', chips: 'Give' } as const;
export const wants = (a: AskView): string => (a.wish === 'play' ? 'wants to play' : a.wish === 'watch' ? 'wants to watch' : a.wish === 'chips' ? `asks for ${fmt(a.gets)} chips` : 'on a new device?');

/**
 * No and yes. They may come up under a finger that wanted to press something else, so they do nothing in the first moment.
 * The same goes for a yes whenever something in the question changes: it always means what the admin has read.
 */
export function Answer({ a }: { a: AskView }) {
  const text = `${a.n} ${a.gets}`, born = useRef(performance.now()), read = useRef({ text, at: born.current });
  if (read.current.text !== text) read.current = { text, at: performance.now() };
  const say = (ok: boolean) => { if (performance.now() - (ok ? read.current.at : born.current) > 450) void host({ do: 'admit', id: a.id, n: a.n, gets: a.gets, ok }); };
  return <><button className="btn" onClick={() => say(false)}>No</button><button className="btn gold" onClick={() => say(true)}>{YES[a.wish]}</button></>;
}

/** The question the admin has to answer next. A bell rings for every new one. `later`: puts it away, it stays in the list of players. */
export function useAsk(v: View): { ask: AskView | null; later: () => void } {
  const [away, setAway] = useState<number[]>([]), heard = useRef<string[]>([]), rang = useRef(-1e6), now = v.asks.map((a) => a.n), ask = v.asks.find((a) => !away.includes(a.n)) ?? null;
  useEffect(() => {
    const who = v.asks.map((a) => a.id);
    // One bell for each person. Somebody who keeps changing the question, or takes it back and asks again, does not ring all the time.
    if (who.some((id) => !heard.current.includes(id)) && performance.now() - rang.current > 4000) { rang.current = performance.now(); play.bell(); buzz([40, 90, 40]); }
    heard.current = who;
    setAway((list) => (list.every((n) => now.includes(n)) ? list : list.filter((n) => now.includes(n))));
  }, [now.join()]);
  return { ask, later: () => { if (ask) setAway([...away, ask.n]); } };
}

/** Lies in the header, so it never covers a card or a button. */
export function AskBar({ a, more, later }: { a: AskView; more: number; later: () => void }) {
  const set = useStore((s) => s.set), name = a.was ?? a.name;
  return <div className="askbar" role="group" aria-label={`${name} ${wants(a)}`}>
    <Face look={a.look} />
    <button className="who" onClick={() => set({ panel: 'players' })}><b>{name}</b><small>{wants(a)}{more > 0 && ` · ${more} more`}</small></button>
    <Answer key={a.id} a={a} />
    <button className="icon" aria-label="Later" title="Later" onClick={later}><Icon n="close" s={17} /></button>
  </div>;
}

/** Asked once, as soon as there is somebody who could do it. */
export function StandInBar() {
  const set = useStore((s) => s.set);
  return <div className="askbar" role="group" aria-label="If you go offline, who is the admin then?">
    <span className="ask-icon"><Icon n="people" /></span>
    <span className="who"><b>If you go offline</b><small>who is the admin then?</small></span>
    <button className="btn gold" onClick={() => set({ panel: 'standin' })}>Choose</button>
    <button className="icon" aria-label="Nobody" title="Nobody" onClick={() => void host({ do: 'standin', id: '' })}><Icon n="close" s={17} /></button>
  </div>;
}

/** The admin is gone and nobody stands in, but this page could: it is on the laptop that runs the game. */
export function LeadBar({ v, later }: { v: View; later: () => void }) {
  const name = adminOf(v);
  return <div className="askbar" role="group" aria-label={`${name} is offline. You can be the admin`}>
    <span className="ask-icon"><Icon n="people" /></span>
    <span className="who"><b>{name} is offline</b><small>Admin needed</small></span>
    <button className="btn gold" onClick={() => void host({ do: 'host', id: v.me.id })}>Be the admin</button>
    <button className="icon" aria-label="Not now" title="Not now" onClick={later}><Icon n="close" s={17} /></button>
  </div>;
}

/** All questions with everything the admin may want to know, on top of the list of players. */
export function AskList({ v }: { v: View }) {
  return <>{v.asks.map((a) => <div key={a.id} className="line ask"><Face look={a.look} /><b>{a.was ? `${a.was} is back on a new device` : `${a.name} ${wants(a)}`}<small>{
    a.wish === 'back' ? `Only say yes if this really is ${a.was}. They get that seat and the chips.`
      : a.wish === 'chips' ? `Has ${fmt(a.has)} now. Bought ${fmt(a.bought)} so far.`
        : a.wish === 'watch' ? 'Sees the table and the chat, and hears the voices. Never sees closed cards.'
          : `Gets ${fmt(a.gets)} chips.${a.bought ? ` Bought ${fmt(a.bought)} so far.` : ''}`}</small></b><Answer a={a} /></div>)}</>;
}
