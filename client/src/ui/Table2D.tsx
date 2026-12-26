// The simple view: a table, the people around it, nothing else.
import { AnimatePresence, motion } from 'motion/react';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { dealSeats } from '../../../shared/engine.ts';
import { LOOK_LIST } from '../../../shared/looks.ts';
import type { Label, SeatView, View } from '../../../shared/protocol.ts';
import { fmt, seatsFromMe, serverNow, short, useStore } from '../store.ts';
import { PlayingCard } from './Card.tsx';
import { Headline } from './Hud.tsx';
import { loneButton, plan, type Ask, type Plan, type Pt, type Screen } from './plan.ts';
import { Pot } from './Pot.tsx';
import { mark, winOf } from './winner.ts';

export const LABELS: Record<Label, string> = { fold: 'Fold', check: 'Check', call: 'Call', bet: 'Bet', raise: 'Raise', allin: 'All in', sb: 'Small blind', bb: 'Big blind', post: 'Posts blind' };
/** Which of the three arrangements fits this window. The same limits as in styles.css. */
export const screenKind = (): Screen => (matchMedia('(max-height: 520px) and (min-width: 560px)').matches ? 'side' : matchMedia('(max-width: 760px)').matches ? 'phone' : 'desk');

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null), [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => { const el = ref.current!, o = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); o.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight }); return () => o.disconnect(); }, []);
  return [ref, size] as const;
}

/** The ring that runs down while someone thinks. Pure CSS, so it is smooth on any phone. */
export function Ring({ since, until, bank, r = 50 }: { since: number; until: number; bank: boolean; r?: number }) {
  if (!until) return <svg className="ring" viewBox="0 0 104 104"><circle cx="52" cy="52" r={r} /></svg>;
  return <svg key={since} className={`ring run ${bank ? 'bank' : ''}`} viewBox="0 0 104 104"><circle className="rail" cx="52" cy="52" r={r} /><circle pathLength={100} cx="52" cy="52" r={r} style={{ animationDuration: `${until - since}ms, ${until - since}ms`, animationDelay: `${since - serverNow()}ms, ${since - serverNow()}ms` }} /></svg>;
}
export const Face = ({ look, className = '' }: { look: number; className?: string }) => <span className={`face ${className}`} style={{ '--accent': LOOK_LIST[look]?.accent } as React.CSSProperties}><img src={`/faces/${look}.webp`} alt="" draggable={false} /></span>;

const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 } as const;
export const stateText = (s: SeatView, v?: View): string => (v?.phase === 'idle' && s.status === 'wait' ? '' : s.status === 'out' ? 'Sitting out' : s.status === 'away' ? 'Reconnecting' : s.status === 'bust' ? 'No chips' : s.status === 'wait' ? 'Next hand' : '');

function Pod({ s, at, p, v, order, best }: { s: SeatView; at: Pt; p: Plan; v: View; order: number; best: Set<number> | null }) {
  const h = v.hand, turn = v.phase === 'bet' && h?.toAct === s.seat, bubble = useStore((q) => q.bubbles[s.id]), speaks = useStore((q) => !!q.talking[s.id]), shown = !!s.cards?.some((c) => c >= 0), won = s.won > 0 && (v.phase === 'win' || v.phase === 'done');
  const lab = turn ? null : s.label, idle = stateText(s, v), status = v.phase === 'idle' && s.status === 'wait' ? 'in' : s.status;
  // With little room the name of the hand takes the place of the chips.
  const hand = shown && s.hand ? s.hand.split(',')[0] : '', tag = hand ? (p.packed ? '' : hand) : lab ? LABELS[lab] : '', edge = at.x < 104 ? 'at-l' : at.x > p.rect.x * 2 + p.rect.w - 104 ? 'at-r' : '';
  return (
    <motion.div className={`pod ${turn ? 'turn' : ''} ${status} ${won ? 'won' : ''} ${best && !won ? 'lost' : ''} ${edge} ${bubble ? 'talks' : ''}`} initial={{ x: at.x, y: at.y, scale: 0.7, opacity: 0 }} animate={{ x: at.x, y: at.y, scale: 1, opacity: 1 }} exit={{ scale: 0.7, opacity: 0 }} transition={spring}>
      <div className="pod-in">
        <div className={`pod-face ${speaks ? 'speaks' : ''}`}><Face look={s.look} />{turn && <Ring since={h!.since} until={h!.until} bank={h!.bank} />}{h?.button === s.seat && <span className="dealer" title="Dealer">D</span>}</div>
        <AnimatePresence>
          {s.cards && <motion.div key={h?.no} className={`pod-cards ${shown ? 'open' : ''}`} exit={{ x: (p.mid.x - at.x) * 0.5, y: (p.mid.y - at.y) * 0.5, opacity: 0, transition: { duration: 0.28 } }}>
            {s.cards.map((c, i) => <motion.div key={i} initial={v.phase === 'deal' ? { x: p.mid.x - at.x, y: p.mid.y - at.y, rotate: 140, opacity: 0 } : false} animate={{ x: 0, y: 0, rotate: shown ? 0 : i ? 7 : -5, opacity: 1 }} transition={{ delay: v.phase === 'deal' ? (order + i * v.seats.filter((q) => q.cards).length) * 0.085 : 0, duration: 0.34, ease: [0.2, 0.8, 0.3, 1] }}><PlayingCard card={c} className={mark(best, c)} /></motion.div>)}
          </motion.div>}
        </AnimatePresence>
        <div className={`plate ${hand && p.packed ? 'says' : ''}`}><b>{s.name}</b><span>{hand && p.packed ? hand : s.status === 'allin' && !won ? 'All in' : idle || (p.small ? short : fmt)(s.stack)}</span></div>
        <AnimatePresence mode="wait">{tag && <motion.div key={tag} className={`tag t-${hand ? 'hand' : lab}`} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>{tag}</motion.div>}</AnimatePresence>
        <AnimatePresence>{bubble && <motion.div key={bubble.id} className={`bubble ${bubble.react ? 'react' : ''} ${at.y < 150 ? 'below' : ''}`} initial={{ opacity: 0, scale: 0.6, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.85 }} transition={spring}>{bubble.text}</motion.div>}</AnimatePresence>
      </div>
    </motion.div>
  );
}

export const ChipStack = ({ n, bb }: { n: number; bb: number }) => { const k = Math.min(4, 1 + Math.floor(Math.log2(Math.max(1, n / bb)))); return <i className="chips">{Array.from({ length: k }, (_, i) => <u key={i} className={`c${Math.min(4, Math.floor(Math.log(Math.max(1, n / bb)) / Math.log(4)))}`} style={{ bottom: i * 3 }} />)}</i>; };

/** `g`: how much bigger than on a small laptop everything is drawn. */
export function Table2D({ g }: { g: number }) {
  const v = useStore((s) => s.view)!, [ref, { w, h: height }] = useSize<HTMLDivElement>(), seats = seatsFromMe(v), watching = v.me.seat < 0;
  const screen = screenKind(), small = screen === 'phone' && innerHeight <= 700, ask = useMemo((): Ask => ({ w: Math.max(280, w / g), h: Math.max(180, height / g), n: Math.max(1, seats.length), watching, screen, short: small }), [w, height, g, seats.length, watching, screen, small]), p = useMemo(() => plan(ask), [ask]);
  const h = v.hand, paying = h?.paying ?? null, win = winOf(v), best = win?.board ?? null, dealOrder = dealSeats(v.seats.filter((s) => s.cards).map((s) => s.seat), h?.button ?? -1);
  const mine = v.phase === 'bet' && h?.toAct === v.me.seat && !watching;
  // How many people sit between you and the button, when its owner has left.
  const turn = (seat: number) => (seat - v.me.seat + 9) % 9, before = h && seats.length > 1 && !seats.some((s) => s.seat === h.button) ? seats.filter((s) => turn(s.seat) < turn(h.button)).length : -1;
  const lone = useMemo(() => (before < 0 ? null : loneButton(ask, p, (before + ask.n - 1) % ask.n)), [ask, p, before]);
  const space: CSSProperties = g > 1 ? { width: w / g, height: height / g, transform: `scale(${g})` } : { width: '100%', height: '100%' };
  // Where the winner is named in the place of the pot, the chips leave from below the cards.
  const from = p.above ? { x: p.board.x, y: p.board.y + p.card * 0.7 + 22 } : p.pot;
  return (
    <div className={`t2d ${p.tall ? 'tall' : 'wide'} ${p.small ? 'small' : ''} ${p.packed ? 'packed' : ''} ${p.line ? 'line' : ''} ${p.above ? 'above' : ''}`} style={{ '--bw': `${p.card}px`, '--k': p.scale, '--tw': `${Math.round(p.text)}px` } as CSSProperties} ref={ref}>
      {w > 0 && <div className="t2d-in" style={space}>
        <div className={`felt ${mine ? 'mine' : ''}`} style={{ left: p.rect.x, top: p.rect.y, width: p.rect.w, height: p.rect.h }}><div className="felt-line" /></div>
        <div className="middle" style={{ left: p.board.x, top: p.board.y }}>
          {h && h.total > 0 && <div className="pot"><Pot h={h} small={p.small} />{h.pots.length > 1 && <em>{h.pots.map((x, i) => `${i ? 'Side' : 'Main'} ${short(x)}`).join('  ·  ')}</em>}</div>}
          {h && <div className="board">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="slot">{h.board[i] !== undefined && <motion.div key={h.no} initial={{ y: -26, opacity: 0, rotateY: 90 }} animate={{ y: best?.has(h.board[i]) ? -7 : 0, opacity: 1, rotateY: 0 }} transition={{ delay: i < 3 && v.phase === 'street' ? i * 0.13 : 0, duration: 0.32, ease: [0.2, 0.8, 0.3, 1] }}><PlayingCard card={h.board[i]} className={mark(best, h.board[i])} /></motion.div>}</div>)}</div>}
          <Headline />
        </div>
        <AnimatePresence>{lone && <motion.span key="d" className="dealer lone" title="The dealer has left. The button stays at the empty place for this hand." initial={{ opacity: 0 }} animate={{ opacity: 1, left: lone.x, top: lone.y }} exit={{ opacity: 0 }}>D</motion.span>}</AnimatePresence>
        <AnimatePresence>{seats.map((s, i) => (i === 0 && !watching ? null : <Pod key={s.id} s={s} at={p.seats[i]} p={p} v={v} order={Math.max(0, dealOrder.indexOf(s.seat))} best={win ? win.of(s.seat) : null} />))}</AnimatePresence>
        <AnimatePresence>{seats.map((s, i) => (s.bet > 0 ? <motion.div key={`${h?.no}-${h?.street}-${s.seat}`} className="bet" initial={{ x: p.seats[i].x, y: p.seats[i].y, opacity: 0, scale: 0.6 }} animate={{ x: p.bets[i].x, y: p.bets[i].y, opacity: 1, scale: 1 }} exit={{ x: p.pot.x, y: p.pot.y, opacity: 0, scale: 0.7, transition: { duration: 0.4, ease: 'easeIn' } }} transition={spring}><div><ChipStack n={s.bet} bb={h?.bb ?? 1} />{(p.small ? short : fmt)(s.bet)}</div></motion.div> : null))}</AnimatePresence>
      </div>}
      {w > 0 && <div className="t2d-in over" style={space}>
        <AnimatePresence>{v.phase === 'win' && paying && paying.winners.map((x) => { const i = seats.findIndex((s) => s.seat === x.seat); return i < 0 ? null : <motion.div key={`${h!.no}-${paying.amount}-${x.seat}`} className="bet flying" initial={{ x: from.x, y: from.y, opacity: 0, scale: 0.8 }} animate={{ x: [from.x, from.x, p.seats[i].x, p.seats[i].x], y: [from.y, from.y, p.seats[i].y + (i ? 0 : 20), p.seats[i].y + (i ? 0 : 20)], opacity: [0, 1, 1, 0], scale: [0.8, 1.15, 1, 0.7] }} exit={{ opacity: 0 }} transition={{ duration: 1, times: [0, 0.35, 0.85, 1], ease: 'easeInOut' }}><div><ChipStack n={x.amount} bb={h!.bb} />{fmt(x.amount)}</div></motion.div>; })}</AnimatePresence>
      </div>}
    </div>
  );
}
