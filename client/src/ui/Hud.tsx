// Everything you hold and press: your cards, your buttons, the line that says what is going on. Same in 2D and 3D.
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { describe, score } from '../../../shared/evaluate.ts';
import { mark, winOf } from './winner.ts';
import type { Legal } from '../../../shared/engine.ts';
import type { View } from '../../../shared/protocol.ts';
import { adminOf, fmt, host, mySeat, send, serverNow, setPrefs, together, useStore } from '../store.ts';
import { buzz, play } from '../sound.ts';
import { Mini, PlayingCard } from './Card.tsx';
import { Icon } from './Icon.tsx';
import { Face, Ring, stateText } from './Table2D.tsx';

export const typing = (): boolean => { const e = document.activeElement; return e instanceof HTMLInputElement && e.type !== 'range' || e instanceof HTMLTextAreaElement; };
const myTurn = (v: View): boolean => v.phase === 'bet' && !!v.me.legal && v.hand?.toAct === v.me.seat;

// ------------------------------------------------------------------ your own cards and chips

export function Hero() {
  const v = useStore((s) => s.view)!, own = useStore((s) => s.cards), hide = useStore((s) => s.prefs.hide), me = mySeat(v), bubble = useStore((s) => s.bubbles[v.me.id]), speaks = useStore((s) => !!s.talking[v.me.id]);
  const [peek, setPeek] = useState(false);
  useEffect(() => { if (!peek) return; const t = setTimeout(() => setPeek(false), 2500); return () => clearTimeout(t); }, [peek]);
  if (!me) return null;
  const h = v.hand, folded = me.status === 'folded', cards = own ?? (me.cards && me.cards.every((c) => c >= 0) ? me.cards : null), turn = v.phase === 'bet' && h?.toAct === me.seat;
  const covered = hide && !peek && v.phase !== 'show' && v.phase !== 'win', win = winOf(v), best = win && !folded ? win.of(me.seat) : null, won = me.won > 0 && (v.phase === 'win' || v.phase === 'done');
  const name = cards && h && h.board.length >= 3 && !covered && !folded ? describe(score([...cards, ...h.board])) : cards && h && !covered && !folded && cards[0] % 13 === cards[1] % 13 ? describe(score(cards)) : '';
  return (
    <div className={`hero ${turn ? 'turn' : ''} ${folded ? 'folded' : ''} ${won ? 'won' : ''}`}>
      <AnimatePresence>{bubble && <motion.div key={bubble.id} className={`bubble ${bubble.react ? 'react' : ''}`} initial={{ opacity: 0, scale: 0.6, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.85 }}>{bubble.text}</motion.div>}</AnimatePresence>
      <AnimatePresence>
        {cards && <motion.button key={h?.no} className="hero-cards" aria-label={hide ? 'Look at your cards' : 'Cover your cards'} title={hide ? 'Look at your cards' : 'Cover your cards'} onClick={() => { play.flip(); if (hide) setPeek((p) => !p); else setPrefs({ hide: true }); }} exit={{ y: 40, opacity: 0, transition: { duration: 0.2 } }}>
          {cards.map((c, i) => <motion.div key={i} initial={v.phase === 'deal' ? { y: -170, opacity: 0, rotate: 60 } : false} animate={{ y: 0, opacity: 1, rotate: i ? 4 : -4 }} transition={{ delay: v.phase === 'deal' ? 0.1 + i * 0.28 : 0, duration: 0.38, ease: [0.2, 0.8, 0.3, 1] }}><PlayingCard card={c} down={covered} className={mark(best, c)} /></motion.div>)}
        </motion.button>}
      </AnimatePresence>
      <div className="hero-plate">
        <span className={`hero-face ${speaks ? 'speaks' : ''}`}><Face look={me.look} />{turn && <Ring since={h!.since} until={h!.until} bank={h!.bank} />}{h?.button === me.seat && <span className="dealer" title="You are the dealer">D</span>}</span>
        <span className="plate"><b>{me.name}</b><span>{me.status === 'allin' && !won ? 'All in' : stateText(me, v) || fmt(me.stack)}</span></span>
        {name && <span className="hero-hand">{name}</span>}
        {cards && hide && <button className="link" onClick={() => setPrefs({ hide: false })}><Icon n="eye" s={16} />Keep open</button>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ what is going on

export function Headline() {
  const v = useStore((s) => s.view)!, pay = v.hand?.paying;
  let key = '', body: React.ReactNode = null;
  if ((v.phase === 'win' || v.phase === 'done') && pay) {
    const names = pay.winners.map((w) => { const s = v.seats.find((q) => q.seat === w.seat); return w.seat === v.me.seat ? 'You' : s?.name ?? '?'; });
    key = `w${v.hand!.no}-${pay.amount}`;
    body = <><b>{together(names)} {names.length > 1 ? 'split' : names[0] === 'You' ? 'win' : 'wins'} {fmt(pay.amount)}</b><span>{pay.part === 'side' ? 'Side pot · ' : pay.part === 'main' ? 'Main pot · ' : ''}{winOf(v)?.text ?? pay.hand ?? 'Everyone else folded'}</span></>;
  } else if (v.phase === 'idle') {
    const can = v.seats.filter((s) => s.stack > 0 && s.status !== 'out' && s.status !== 'away').length;
    key = `i${can > 1}${v.started}${v.paused}`;
    if (v.paused) body = <><b>Game paused</b><span>{v.me.host ? 'Continue when you are ready' : `${adminOf(v)} will continue soon`}</span></>;
    else if (can < 2) body = <><b>Waiting for players</b><span>Two are enough to start</span></>;
    else if (!v.started) body = <><b>{can} players ready</b><span>{v.me.host ? 'Start when everybody is here' : `${adminOf(v)} starts the game`}</span></>;
  } else if (v.phase === 'shuffle') { key = 's'; body = <span className="shuffling">Shuffling</span>; }
  return <div className="headline" aria-live="polite"><AnimatePresence mode="wait">{body && <motion.div key={key} className={v.phase} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.22 }}>{body}</motion.div>}</AnimatePresence></div>;
}

// ------------------------------------------------------------------ the buttons

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
/** The first half of the slider covers the usual sizes finely, the second half goes up to all-in quickly. */
const POWER = 2.3;
const CALM = 280;
function Betting({ v, legal }: { v: View; legal: Legal }) {
  const h = v.hand!, me = mySeat(v)!, bb = h.bb, step = Math.max(1, h.sb % 5 === 0 ? h.sb : 1), { minTo, maxTo } = legal, after = h.total + legal.call;
  const [to, setTo] = useState(minTo), [text, setText] = useState<string | null>(null), [sure, setSure] = useState(false), busy = useRef(false), born = useRef(performance.now());
  const snap = (n: number) => (n >= maxTo - step / 2 ? maxTo : clamp(Math.round(n / step) * step, minTo, maxTo));
  const pos = maxTo > minTo ? ((to - minTo) / (maxTo - minTo)) ** (1 / POWER) : 1;
  const pot = (f: number) => snap(me.bet + legal.call + after * f);
  const sizes: [string, number][] = ([['Min', minTo], ['½ pot', pot(0.5)], ['¾ pot', pot(0.75)], ['Pot', pot(1)], ['All in', maxTo]] as [string, number][]);
  const act = async (kind: 'fold' | 'check' | 'call' | 'raise') => {
    // The buttons have just come up under a finger that wanted to press something else.
    if (busy.current || performance.now() - born.current < CALM) return;
    if (kind === 'fold' && legal.canCheck && !sure) { setSure(true); setTimeout(() => setSure(false), 2500); return; }
    busy.current = true;
    buzz(12);
    if (!(await send({ c: 'act', step: h.step, hand: h.no, kind, to: kind === 'raise' ? to : undefined }))) busy.current = false;
  };
  // Somebody else may leave while you think. Your amount stays, unless it has become impossible.
  useEffect(() => { setTo((n) => clamp(n, minTo, maxTo)); }, [minTo, maxTo]);
  const live = useRef({ act, to, setTo, snap, sizes, legal }); live.current = { act, to, setTo, snap, sizes, legal };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typing() || e.metaKey || e.ctrlKey || e.altKey || e.repeat && !e.key.startsWith('Arrow')) return;
      const q = live.current, k = e.key.toLowerCase();
      if (k === 'f') void q.act('fold'); else if (k === 'c' || k === 'k') void q.act(q.legal.canCheck ? 'check' : 'call'); else if (k === 'r' && q.legal.canRaise) void q.act('raise');
      else if (q.legal.canRaise && (k === 'arrowup' || k === 'arrowright')) q.setTo((n) => q.snap(n + bb)); else if (q.legal.canRaise && (k === 'arrowdown' || k === 'arrowleft')) q.setTo((n) => q.snap(n - bb));
      else if (q.legal.canRaise && k >= '1' && k <= '5') q.setTo(q.sizes[+k - 1][1]); else return;
      e.preventDefault();
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [bb]);
  const typed = () => { if (text !== null) { const n = Number(text.replace(/[^\d]/g, '')); if (n) setTo(clamp(n, minTo, maxTo)); setText(null); } };
  const all = to >= maxTo;
  return (
    <div className="betting">
      {legal.canRaise && <div className="sizer">
        <div className="sizes">{sizes.map(([n, x], i) => <button key={n} className={x === to && (i === 0 || sizes.findIndex((s) => s[1] === to) === i) ? 'on' : ''} onClick={() => { setTo(x); buzz(5); }}>{n}</button>)}</div>
        <div className="slide">
          <button className="nudge" aria-label="Less" onClick={() => setTo(snap(to - bb))}>−</button>
          <input type="range" min={0} max={1000} value={Math.round(pos * 1000)} style={{ '--p': `${pos * 100}%` } as React.CSSProperties} aria-label="Raise amount" aria-valuetext={fmt(to)} onChange={(e) => { const n = snap(minTo + (maxTo - minTo) * (Number(e.target.value) / 1000) ** POWER); if (n !== to) { setTo(n); buzz(3); } }} />
          <button className="nudge" aria-label="More" onClick={() => setTo(snap(to + bb))}>+</button>
          <input className="amount" inputMode="numeric" aria-label="Type an amount" value={text ?? fmt(to)} onFocus={(e) => { setText(String(to)); const t = e.target; setTimeout(() => t.select()); }} onChange={(e) => setText(e.target.value)} onBlur={typed} onKeyDown={(e) => { if (e.key === 'Enter') { typed(); e.currentTarget.blur(); } }} />
        </div>
      </div>}
      <div className="acts">
        <button className={`act fold ${legal.canCheck ? 'soft' : ''} ${sure ? 'sure' : ''}`} onClick={() => void act('fold')}>{sure ? <><b>Really fold?</b><span>Checking is free</span></> : <b>Fold</b>}</button>
        <button className="act call" onClick={() => void act(legal.canCheck ? 'check' : 'call')}>{legal.canCheck ? <b>Check</b> : <><b>Call</b><span>{fmt(legal.call)}{legal.call >= me.stack ? ' · all in' : ''}</span></>}</button>
        {legal.canRaise && <button className={`act raise ${all ? 'all' : ''}`} onClick={() => void act('raise')}><b>{all ? 'All in' : legal.isBet ? 'Bet' : 'Raise to'}</b><span>{fmt(to)}</span></button>}
      </div>
    </div>
  );
}

type Pre = 'fold' | 'check' | 'call' | null;
function Early({ v }: { v: View }) {
  // Decide in advance. A price that changes in the meantime clears the choice, so you never pay more than you saw.
  const h = v.hand!, me = mySeat(v)!, owe = Math.min(me.stack, Math.max(0, h.currentBet - me.bet)), [pre, setPre] = useState<Pre>(null), price = useRef(owe);
  useEffect(() => { if (price.current !== owe) { price.current = owe; setPre((p) => (p === 'fold' ? p : null)); } }, [owe]);
  useEffect(() => { early.pre = pre; early.hand = h.no; early.street = h.street; early.owe = owe; }, [pre, h.no, h.street, owe]);
  useEffect(() => { setPre(null); }, [h.no, h.street]);
  const B = ({ k, children }: { k: Exclude<Pre, null>; children: React.ReactNode }) => <button className={`pre ${pre === k ? 'on' : ''}`} aria-pressed={pre === k} onClick={() => setPre(pre === k ? null : k)}><i>{pre === k && <Icon n="check" s={13} />}</i>{children}</button>;
  return <div className="early">{owe === 0 ? <><B k="fold">Check / fold</B><B k="check">Check</B></> : <><B k="fold">Fold</B><B k="call">Call {fmt(owe)}</B></>}</div>;
}
const early: { pre: Pre; hand: number; street: string; owe: number } = { pre: null, hand: 0, street: '', owe: 0 };

/** What can be done between games: at the bottom, like every other button. */
function Between() {
  const v = useStore((s) => s.view)!, set = useStore((s) => s.set), can = v.seats.filter((s) => s.stack > 0 && s.status !== 'out' && s.status !== 'away').length, room = v.seats.length < 9;
  const invite = <button className={`btn ${can < 2 ? 'gold' : ''}`} onClick={() => set({ panel: 'invite' })}>{can < 2 ? 'Invite friends' : 'Invite'}</button>;
  if (!v.me.host) return can < 2 ? <div className="row">{invite}</div> : null;
  return <div className="row">
    {v.paused ? <button className="btn gold" onClick={() => void host({ do: 'pause', on: false })}>Continue game</button> : !v.started && can > 1 && <button className="btn gold" onClick={() => void host({ do: 'start' })}>Start game</button>}
    {invite}{room && <button className="btn" onClick={() => void host({ do: 'bot' })}>Add a bot</button>}
  </div>;
}

export function ActionBar() {
  const v = useStore((s) => s.view)!, own = useStore((s) => s.cards), set = useStore((s) => s.set), me = mySeat(v), h = v.hand, turn = myTurn(v), legal = v.me.legal;
  const [skip, setSkip] = useState(''), now = h ? `${h.id}-${h.step}` : '';
  // A choice made in advance is played as soon as the turn arrives. If it does not get through, the buttons come back.
  useEffect(() => {
    if (!turn || !legal || !h) return;
    const { pre } = early, same = early.hand === h.no && early.street === h.street; early.pre = null;
    let kind: 'fold' | 'check' | 'call' | null = null;
    if (pre && same) kind = pre === 'fold' ? (legal.canCheck ? 'check' : 'fold') : pre === 'check' ? (legal.canCheck ? 'check' : null) : legal.canCheck ? 'check' : legal.call <= early.owe ? 'call' : null;
    if (kind) { setSkip(now); void send({ c: 'act', step: h.step, hand: h.no, kind }).then((ok) => { if (!ok) setSkip(''); }); } else { play.turn(); buzz([30, 60, 30]); }
  }, [turn, now]);
  // Last seconds.
  useEffect(() => { if (!turn || !h?.until) return; const left = h.until - serverNow(), ts = [5, 4, 3, 2, 1].filter((s) => left > s * 1000).map((s) => setTimeout(() => play.tick(), left - s * 1000)); return () => ts.forEach(clearTimeout); }, [turn, h?.until]);
  const wanted = v.asks[0]?.name;
  useEffect(() => { document.title = turn ? '● Your turn' : wanted ? `● ${wanted} is asking` : `${v.name} · Satte Bazz`; }, [turn, wanted, v.name]);

  let key = 'none', body: React.ReactNode = null;
  const showing = v.me.canShow && v.last?.players.some((p) => p.id === v.me.id) && (v.phase === 'win' || v.phase === 'done' || v.phase === 'idle' || v.phase === 'shuffle');
  const idle = v.phase === 'idle' && !turn ? <Between /> : null, over = v.phase === 'win' || v.phase === 'done';
  // Everything lost: chips can be bought right away, so nobody misses a hand because of it.
  const broke = me && me.stack === 0 && (me.status === 'bust' || (over && !v.last?.players.find((p) => p.id === v.me.id)?.won));
  // Still something to decide in this round: not after your own move, and not when nobody is left who could bet.
  const moved = !!me?.label && ['check', 'call', 'bet', 'raise'].includes(me.label), soon = h && me && (h.currentBet > me.bet || (!moved && v.seats.some((s) => s !== me && s.status === 'in')));
  // Seats and chips come from the admin. Only the admin, and whoever created the table, just take them.
  const free = v.me.host || v.owner === v.me.id, chips = fmt(v.settings.stack);
  if (!me) { key = `sit${v.me.asking}${v.me.claims}`; body = <>{v.me.asking ? <Asked v={v}>{v.me.claims ? `${v.me.claims}'s seat` : 'a seat'}</Asked> : v.me.claims ? <p className="note">You get your seat back after this hand.</p> : !v.free ? <p className="note">All seats are taken. You are watching.</p> : <button className="btn gold big" onClick={() => void send({ c: 'sit' })}>{free ? `Sit down with ${chips}` : 'Ask for a seat'}</button>}{v.me.host && idle}</>; }
  else if (turn && legal && h && skip !== now) { key = `t${now}`; body = <Betting key={key} v={v} legal={legal} />; }
  else if (broke) { key = `bust${v.me.asking}`; body = v.me.topUp ? <p className="note">Your new chips come with the next hand.</p> : v.me.asking ? <Asked v={v}>{chips} chips</Asked> : <><p className="note">You are out of chips.</p><button className="btn gold big" onClick={() => void send({ c: 'topup' })}>{free ? `Buy in again · ${chips}` : `Ask ${adminOf(v)} for ${chips} chips`}</button></>; }
  else if (v.me.out && (over || (me.status !== 'in' && me.status !== 'allin'))) { key = 'out'; body = <>{showing && <ShowCards v={v} />}<button className="btn gold big" onClick={() => void send({ c: 'out', on: false })}>I'm back, deal me in</button></>; }
  else if (showing) { key = 'show'; body = <><ShowCards v={v} />{idle}</>; }
  else if (idle) { key = 'idle'; body = idle; }
  else if (soon && own && me.status === 'in' && (v.phase === 'bet' || v.phase === 'deal') && !turn) { key = `e${h.no}`; body = <Early key={h.no} v={v} />; }
  else if (h && me.status === 'folded') { key = 'fold'; body = <p className="note">You folded. {v.last && <button className="link" onClick={() => set({ panel: 'history' })}>Last hand</button>}</p>; }
  else if (me.status === 'wait' && h) { key = 'wait'; body = <p className="note">{v.me.passed ? 'The dealer button is just passing your seat. You get cards in the next hand.' : 'You are in from the next hand.'}</p>; }
  return <div className="actionbar"><AnimatePresence mode="popLayout" initial={false}>{body && <motion.div key={key.startsWith('t') ? 'turn' : key} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ duration: 0.18 }}>{body}</motion.div>}</AnimatePresence></div>;
}

/** Waits for the admin's yes. */
function Asked({ v, children }: { v: View; children: React.ReactNode }) {
  const name = adminOf(v), here = v.people.some((p) => p.id === v.host && p.online);
  return <p className="note asks">{here ? <>Asked {name} for {children}…</> : <>Asked for {children}. {name} is offline right now.</>} <button className="link" onClick={() => void send({ c: 'cancel' })}>Take back</button></p>;
}

function ShowCards({ v }: { v: View }) {
  const own = useStore((s) => s.cards), kept = useRef(own), row = v.last?.players.find((p) => p.id === v.me.id), can = v.me.canShow!; if (own) kept.current = own;
  const c = kept.current; if (!can[0] && !can[1]) return null;
  return <div className="showcards"><span>Show the table</span>{[0, 1].map((i) => can[i] && <button key={i} className="btn" onClick={() => void send({ c: 'show', which: i as 0 | 1 })}>{c ? <Mini card={c[i]} /> : i ? 'Right' : 'Left'}</button>)}{can[0] && can[1] && <button className="btn" onClick={() => void send({ c: 'show', which: 2 })}>Both</button>}{row?.cards?.some((x) => x >= 0) && <span>Shown</span>}</div>;
}
