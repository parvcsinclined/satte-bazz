import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { SeatView } from '../../../shared/protocol.ts';
import { AWAY, fmt, setPrefs, toast, useStore } from '../store.ts';
import { PlayingCard } from '../ui/Card.tsx';
import { Headline } from '../ui/Hud.tsx';
import { Icon } from '../ui/Icon.tsx';
import { growth } from '../ui/plan.ts';
import { Pot } from '../ui/Pot.tsx';
import { Face, LABELS, Ring, screenKind, stateText } from '../ui/Table2D.tsx';
import { mark, winOf } from '../ui/winner.ts';
import { Missing } from './bytes.ts';
import { Stage, type CameraMode } from './stage.ts';

declare global { interface Window { __stage?: Stage } }

export default function Scene3D() {
  const box = useRef<HTMLDivElement>(null), tags = useRef<HTMLDivElement>(null), hud = useRef<HTMLDivElement>(null), stage = useRef<Stage | null>(null), v = useStore((s) => s.view)!, cards = useStore((s) => s.cards), four = useStore((s) => s.prefs.four), quality = useStore((s) => s.prefs.quality), ready = useStore((s) => s.ready3d), set = useStore((s) => s.set);
  const [mode, setMode] = useState<CameraMode>('seat'), [hover, setHover] = useState<string | null>(null), [run, setRun] = useState(0), lost = useRef<number[]>([]), seated = v.me.seat >= 0;
  useEffect(() => {
    let dead = false, s: Stage;
    const back = (e: unknown) => { console.error(e); if (dead) return; setPrefs({ mode: '2d' }); toast(e instanceof Missing ? AWAY : '3D does not run on this device. You are back in 2D.', true); };
    // Phones take the graphics away while the page is in the background. The room is built again as soon as somebody looks, until then there is 2D.
    const again = () => { if (!dead && !document.hidden) setRun((n) => n + 1); };
    const gone = () => { const t = Date.now(); lost.current = [...lost.current.filter((x) => t - x < 60_000), t]; set({ ready3d: false }); if (lost.current.length > 3) back(new Error('The graphics were taken away again and again')); else { document.addEventListener('visibilitychange', again); again(); } };
    try { s = new Stage(box.current!); } catch (e) { back(e); return; }
    stage.current = s; window.__stage = s; s.onHover = setHover; s.onLost = gone; s.setMode(mode);
    s.onFrame = () => tags.current && placeTags(s, tags.current, hud.current);
    s.init().then(() => { if (!dead) set({ ready3d: true }); }).catch(back);
    return () => { dead = true; document.removeEventListener('visibilitychange', again); set({ ready3d: false }); s.dispose(); stage.current = null; if (window.__stage === s) delete window.__stage; places.clear(); };
  }, [quality, run]);
  useEffect(() => { if (ready) stage.current?.sync(v, cards); }, [v, cards, ready]);
  useEffect(() => { if (ready) stage.current?.setFour(four); }, [four, ready]);
  const h = v.hand, best = winOf(v)?.board ?? null;
  return <div className="scene3d">
    <div className="gl-box" ref={box} />
    <div className={`tags ${v.phase === 'win' || v.phase === 'done' ? 'over' : ''}`} ref={tags}>{v.seats.filter((s) => s.seat !== v.me.seat || mode === 'room').map((s) => <div key={s.id} data-id={s.id} className="tag3" style={{ visibility: 'hidden' }}><Tag s={s} /></div>)}</div>
    {ready && <div className="hud3" ref={hud}>
      {h && h.total > 0 && <Pot h={h} small={false} />}
      {h && h.board.length > 0 && <div className="board3">{h.board.map((c) => <PlayingCard key={c} card={c} className={mark(best, c)} />)}</div>}
      <Headline />
    </div>}
    {ready && <div className="cam3">{hover && <span className="hover3">{hover}</span>}{seated && <button className={`icon solid ${mode === 'room' ? 'on' : ''}`} aria-label={mode === 'seat' ? 'See the whole room' : 'Back to my seat'} title={mode === 'seat' ? 'See the whole room' : 'Back to my seat'} onClick={() => { const m = mode === 'seat' ? 'room' : 'seat'; setMode(m); stage.current?.setMode(m); }}><Icon n="eye" /></button>}</div>}
  </div>;
}

/** `dx`, `dy`: how far a tag has moved away from its place above the head. */
interface Place { el: HTMLElement; w: number; h: number; dx: number; dy: number; new: boolean }
interface Rect { l: number; r: number; t: number; b: number }
interface Spot { p: Place; k: number; x: number; y: number; x0: number; y0: number; w: number; h: number; m: number }
const places = new Map<string, Place>(); let tick = 0, grow = 1, hudBox: Rect | null = null, floors: Rect[] = [];
const over = (t: Spot, f: Rect): boolean => t.x + t.w / 2 > f.l && t.x - t.w / 2 < f.r;
const clash = (a: Spot, b: Spot): boolean => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 4 && a.y - a.h < b.y + 4 && a.y > b.y - b.h - 4;

/** Puts the name tags over the heads: always on the screen, never on top of each other, of the text at the top or of your own cards and buttons. */
function placeTags(s: Stage, box: HTMLElement, hud: HTMLElement | null): void {
  const W = box.clientWidth, H = box.clientHeight, measure = tick++ % 12 === 0, side = H < 520 && W >= 560, list: Spot[] = [];
  if (measure) {
    const b = box.getBoundingClientRect(), rect = (e: Element | null, air: number): Rect | null => { const q = e?.getBoundingClientRect(); return q && q.height > 4 ? { l: q.left - b.left - air, r: q.right - b.left + air, t: q.top - b.top - air, b: q.bottom - b.top + air } : null; };
    grow = growth(screenKind(), W, H); hudBox = rect(hud, 7);
    floors = (side ? ['.hero'] : ['.hero', '.corner', '.cam3']).map((q) => rect(document.querySelector(q), 6)).filter((r) => r !== null);
  }
  for (const c of box.children) {
    const el = c as HTMLElement, id = el.dataset.id!, q = s.project(id); let p = places.get(id);
    if (!p || p.el !== el) { p = { el, w: 0, h: 0, dx: 0, dy: 0, new: true }; places.set(id, p); }
    if (measure || !p.w) { const i = el.firstElementChild as HTMLElement; p.w = i.offsetWidth; p.h = i.offsetHeight; }
    if (!q || !p.w) { el.style.visibility = 'hidden'; continue; }
    // Near people get bigger tags. Somebody outside the picture is named at the edge, lower down.
    const k = Math.min(W < 400 ? 0.92 : 1.08, Math.max(0.78, 1.9 / (q.d + 0.4))) * grow, w = p.w * k, h = p.h * k, edge = side ? 60 : 8, out = q.x < -w * 0.2 || q.x > W + w * 0.2;
    const x = Math.min(W - w / 2 - edge, Math.max(w / 2 + 8, q.x)), y = Math.min(H * 0.62, Math.max(62 + h, out ? Math.max(q.y, H * 0.56) : q.y));
    list.push({ p, k, w, h, x, y, x0: x, y0: y, m: out ? 0 : q.m });
  }
  // Below the text at the top. Where that would hide the face, the tag goes beside the head.
  const under = (t: Spot, done: Spot[]): void => {
    if (!hudBox || !over(t, hudBox)) return; const y = Math.max(t.y, hudBox.b + t.h);
    if (t.m && y > t.y0 + t.m * 0.13) for (const side of t.x < (hudBox.l + hudBox.r) / 2 ? [-1, 1] : [1, -1]) {
      const c = { ...t, x: t.x0 + side * (t.m * 0.14 + t.w / 2 + 4), y: t.y0 + t.m * 0.22 + t.h * 0.3 }; if (over(c, hudBox)) c.y = Math.max(c.y, hudBox.b + t.h);
      if (c.x - t.w / 2 < 8 || c.x + t.w / 2 > W - 8 || c.y > H * 0.62 || done.some((o) => clash(c, o)) || list.some((o) => o !== t && Math.abs(o.x0 - c.x) < t.w / 2 + o.m * 0.1 && Math.abs(o.y0 + o.m * 0.27 - c.y + t.h / 2) < t.h / 2 + o.m * 0.13)) continue;
      t.x = c.x; t.y = c.y; return;
    }
    t.y = y;
  };
  // From the top down: below that text and below each other. Then from the bottom up: above your own cards and buttons.
  const done: Spot[] = [], low: Spot[] = [];
  for (const t of list.sort((a, b) => a.y - b.y)) { under(t, done); for (const o of done) if (clash(t, o)) t.y = o.y + t.h + 5; done.push(t); }
  for (const t of done.sort((a, b) => b.y - a.y)) { for (const f of floors) if (over(t, f)) t.y = Math.min(t.y, f.t); for (const o of low) if (clash(t, o)) t.y = o.y - o.h - 5; low.push(t); }
  for (const t of low) {
    const p = t.p, a = p.new ? 1 : 0.22; p.new = false; p.dx += (t.x - t.x0 - p.dx) * a; p.dy += (t.y - t.y0 - p.dy) * a; // it glides there
    p.el.style.visibility = 'visible'; p.el.style.transform = `translate3d(${(t.x0 + p.dx).toFixed(1)}px, ${(t.y0 + p.dy).toFixed(1)}px, 0) scale(${t.k.toFixed(3)})`;
  }
}

function Tag({ s }: { s: SeatView }) {
  const v = useStore((q) => q.view)!, bubble = useStore((q) => q.bubbles[s.id]), speaks = useStore((q) => !!q.talking[s.id]), h = v.hand, turn = v.phase === 'bet' && h?.toAct === s.seat, won = s.won > 0 && (v.phase === 'win' || v.phase === 'done'), shown = !!s.cards?.some((c) => c >= 0), best = winOf(v)?.of(s.seat) ?? null;
  return <div className={`tag3-in ${turn ? 'turn' : ''} ${s.status} ${won ? 'won' : ''}`}>
    <AnimatePresence>{bubble && <motion.div key={bubble.id} className={`bubble ${bubble.react ? 'react' : ''}`} initial={{ opacity: 0, scale: 0.6, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0 }}>{bubble.text}</motion.div>}</AnimatePresence>
    {shown && <div className="cards3">{s.cards!.map((c, i) => <PlayingCard key={i} card={c} className={mark(best, c)} />)}</div>}
    <div className="plate">{turn && <span className="ring3"><Face look={s.look} /><Ring since={h!.since} until={h!.until} bank={h!.bank} /></span>}<div><b>{speaks && <i className="wave"><u /><u /><u /></i>}{s.name}{h?.button === s.seat && <i className="d3">D</i>}</b><span>{s.status === 'allin' && !won ? 'All in' : stateText(s, v) || fmt(s.stack)}</span></div>{((shown && s.hand) || (!turn && s.label)) && <em className={`t-${s.hand ? 'hand3' : s.label}`}>{s.hand ? s.hand.split(',')[0] : `${LABELS[s.label!]}${s.bet > 0 ? ` ${fmt(s.bet)}` : ''}`}</em>}</div>
  </div>;
}
