import { AnimatePresence, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useState, type CSSProperties } from 'react';
import type { View } from '../../../shared/protocol.ts';
import { AWAY, adminOf, friends, host, mySeat, send, setPrefs, state, toast, together, useStore, type Mode } from '../store.ts';
import { tapMic } from '../voice.ts';
import { AskBar, LeadBar, StandInBar, useAsk } from './Asks.tsx';
import { useAwake } from './awake.ts';
import { Chat, Reactions } from './Chat.tsx';
import { ActionBar, Hero, typing } from './Hud.tsx';
import { Icon } from './Icon.tsx';
import { Panels } from './Panels.tsx';
import { Safe } from './Safe.tsx';
import { Table2D, screenKind, useSize } from './Table2D.tsx';
import { growth } from './plan.ts';

// The 3D view is a separate download. Whoever stays in 2D never loads it.
let missed = false, leaving = false;
const load3d = () => import('../three/Scene3D.tsx').catch((e: unknown) => { missed = true; throw e; });
const Scene3D = lazy(load3d);

export const setMode = (mode: Mode): void => {
  setPrefs({ mode });
  // Browsers do not ask a second time for a part of the program that did not arrive. Loading the page again does, and the seat is kept.
  if (mode === '3d' && missed && state().status === 'on') { leaving = true; location.reload(); }
};

function Switch3D() {
  const mode = useStore((s) => s.prefs.mode), ready = useStore((s) => s.ready3d), part = useStore((s) => s.part3d), loads = mode === '3d' && !ready;
  return <div className="seg mode" role="radiogroup" aria-label="View">{(['2d', '3d'] as const).map((m) => <button key={m} role="radio" aria-checked={mode === m} className={`${mode === m ? 'on' : ''} ${m === '3d' && loads ? 'loads' : ''}`} onPointerEnter={m === '3d' ? () => void load3d().catch(() => {}) : undefined} onClick={() => setMode(m)}>{m.toUpperCase()}{m === '3d' && loads && <i style={{ clipPath: `inset(0 ${Math.round(94 - part * 94)}% 0 0)` }}>3D</i>}</button>)}</div>;
}

export function Game() {
  const v = useStore((s) => s.view)!, set = useStore((s) => s.set), chatOpen = useStore((s) => s.chatOpen), unread = useStore((s) => s.unread), panel = useStore((s) => s.panel), mode = useStore((s) => s.prefs.mode), ready = useStore((s) => s.ready3d), status = useStore((s) => s.status), fair = useStore((s) => s.fair), mic = useStore((s) => s.mic), speaking = useStore((s) => !!s.talking[s.view!.me.id]);
  const [room, size] = useSize<HTMLDivElement>(), g = growth(screenKind(), size.w, size.h), [menu, setMenu] = useState(false), [react, setReact] = useState(false), in3d = mode === '3d', me = v.me, seat = mySeat(v), dealt = !!v.hand && (seat?.status === 'in' || seat?.status === 'allin') && v.phase !== 'done', last = lastHand(v), { ask, later } = useAsk(v), asked = menu ? null : ask, wonder = me.host && v.standIn === null && !asked && !menu && !me.legal && friends(v).length > 0, deputy = me.host && v.people.find((p) => p.id === v.standIn)?.name, admin = adminOf(v), free = me.host || v.owner === me.id;
  const tell = (ok: Promise<boolean>, text: string) => void ok.then((y) => { if (y) toast(text); });
  useEffect(() => { if (!in3d) set({ ready3d: false }); }, [in3d]);
  // No admin is here any more, but this page could be: it is on the laptop that runs the game.
  const alone = me.mayLead && v.owner !== me.id, [skip, setSkip] = useState(false), offer = alone && !skip && !asked && !menu && !me.legal;
  useEffect(() => { if (!alone) setSkip(false); }, [alone]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (typing() || e.metaKey || e.ctrlKey || e.altKey || state().panel) return;
      if (e.key.toLowerCase() === 'v') setMode(state().prefs.mode === '2d' ? '3d' : '2d');
      else if (e.key.toLowerCase() === 'm' && !e.repeat) void tapMic();
      else if ((e.key === 'Enter' || e.key.toLowerCase() === 't') && !(document.activeElement instanceof HTMLButtonElement)) { e.preventDefault(); set({ chatOpen: true, unread: 0 }); }
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
  // Esc closes whatever small thing is open.
  useEffect(() => { if (!menu && !react) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); setReact(false); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [menu, react]);
  useAwake();
  const item = (icon: string, text: string, go: () => void, cls = '') => <button role="menuitem" className={cls} onClick={() => { setMenu(false); go(); }}><Icon n={icon} />{text}</button>;
  return (
    <div className={`game ${in3d && ready ? 'm3d' : 'm2d'} ${chatOpen ? 'with-chat' : ''}`}>
      <div className="stage" ref={room} style={{ '--g': g } as CSSProperties}>
        {/* 2D stays until the room is ready, so changing the view never leaves an empty screen. */}
        {(!in3d || !ready) && <div className="layer"><Table2D g={g} /></div>}
        {in3d && <Safe onBreak={() => { if (leaving) return; setMode('2d'); toast(missed ? AWAY : '3D stopped working. You are back in 2D.', true); }}><Suspense fallback={null}><motion.div className="layer" initial={{ opacity: 0 }} animate={{ opacity: ready ? 1 : 0 }} transition={{ duration: 0.45 }}><Scene3D /></motion.div></Suspense></Safe>}
        <header className={`top ${asked || wonder || offer ? 'asked' : ''}`}>
          <button className="table-name" onClick={() => set({ panel: 'history' })} title="Last hands"><b>{v.name}</b>{last && <small className="n-last">Last: {last.who} · {last.how}</small>}<small className="n-blinds">{v.settings.sb}/{v.settings.bb}{v.hand ? ` · Hand ${v.hand.no}` : ''}</small></button>
          {last && <button className="last" onClick={() => set({ panel: 'history' })}><small>Last hand</small><span><b>{last.who}</b> · {last.how}</span></button>}
          <span className="grow">{asked && <AskBar a={asked} more={v.asks.length - 1} later={later} />}{wonder && <StandInBar />}{offer && <LeadBar v={v} later={() => setSkip(true)} />}</span>
          <Switch3D />
          <button className="icon" aria-label="Invite friends" title="Invite" onClick={() => set({ panel: 'invite' })}><Icon n="invite" /></button>
          <button className="icon hide-s" aria-label="Players" title="Players" onClick={() => set({ panel: 'players' })}><Icon n="people" />{v.asks.length > 0 && <i className="dot">{v.asks.length}</i>}</button>
          <span className="menu-wrap"><button className="icon" aria-label="Menu" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon n="more" />{v.asks.length > 0 && <i className="dot show-s">{v.asks.length}</i>}</button>
            {menu && <><div className="shade" onClick={() => setMenu(false)} /><div className="menu" role="menu">
              {item('people', 'Players', () => set({ panel: 'players' }))}
              {item('history', 'Last hands', () => set({ panel: 'history' }))}
              {mic === 'no' && item('mic', 'Talk to the table', () => void tapMic(), 'only-s')}
              {seat && item('cup', me.out ? 'Deal me in again' : 'Sit out next hand', () => tell(send({ c: 'out', on: !me.out }), me.out ? 'You get cards again' : dealt ? 'You sit out after this hand' : 'You sit out'))}
              {seat && me.asking === 'chips' ? item('close', 'Take back: more chips', () => tell(send({ c: 'cancel' }), 'Taken back'))
                : seat && seat.stack < v.settings.stack && item('invite', me.topUp ? 'Chips come after this hand' : free ? 'Top up chips' : 'Ask for more chips', () => tell(send({ c: 'topup' }), !free && !me.topUp ? `${admin} has to say yes` : dealt ? 'Your chips come after this hand' : 'Chips topped up'))}
              {seat && (me.leaving ? item('cup', 'Keep my seat after all', () => tell(send({ c: 'sit' }), 'You stay at the table')) : item('eye', dealt ? 'Fold and stand up' : 'Stand up and watch', () => tell(send({ c: 'stand' }), free ? 'You can sit down again any time' : `To play again, ask ${admin} for a seat`)))}
              {me.host && v.started && item(v.paused ? 'play' : 'pause', v.paused ? 'Continue game' : 'Pause after this hand', () => void host({ do: 'pause', on: !v.paused }))}
              {document.fullscreenEnabled && item('full', document.fullscreenElement ? 'Leave full screen' : 'Full screen', () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' })).catch(() => {}))}
              {item('help', 'How to play', () => set({ panel: 'help' }))}
              {item('gear', 'Settings', () => set({ panel: 'settings' }))}
            </div></>}
          </span>
        </header>
        {status !== 'on' && <div className="banner" role="status">Connection lost. Reconnecting, your seat is safe…{deputy && ` ${deputy} is the admin until you are back.`}</div>}
        {fair?.problem && <button className="banner bad" onClick={() => set({ panel: 'fair' })}>Deal check failed: {fair.problem}</button>}
        <div className="dock">
          <Hero />
          <ActionBar />
        </div>
        <div className="corner">
          <AnimatePresence>{react && <motion.div initial={{ opacity: 0, scale: 0.9, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.14 }} className="react-pop"><Reactions after={() => setReact(false)} /></motion.div>}</AnimatePresence>
          <button className={`icon solid mic ${mic} ${speaking ? 'speaks' : ''}`} aria-label={mic === 'on' ? 'Switch the microphone off' : 'Talk to the table'} aria-pressed={mic === 'on'} title={mic === 'on' ? 'Microphone off (M)' : 'Talk (M)'} onClick={() => void tapMic()}><Icon n={mic === 'mute' ? 'micoff' : 'mic'} /></button>
          <button className={`icon solid hide-short react ${mic === 'no' ? '' : 'spare'}`} aria-label="React" aria-expanded={react} onClick={() => setReact(!react)}><Icon n="smile" /></button>
          <button className={`icon solid ${chatOpen ? 'on' : ''}`} aria-label={unread ? `Chat, ${unread} new` : 'Chat'} onClick={() => set({ chatOpen: !chatOpen, unread: 0 })}><Icon n="chat" />{unread > 0 && <i className="dot">{unread > 9 ? '9+' : unread}</i>}</button>
        </div>
      </div>
      {chatOpen && <Safe onBreak={() => set({ chatOpen: false })}><Chat /></Safe>}
      <Safe key={panel} onBreak={() => { set({ panel: null }); toast('That page did not open', true); }}><Panels /></Safe>
    </div>
  );
}

/** The hand before in a few words. Tap it for all the details. Hidden while the result is still on the table. */
function lastHand(v: View): { who: string; how: string } | null {
  const pot = v.last?.pots.at(-1);
  if (!v.last || !pot || v.phase === 'win' || v.phase === 'done') return null;
  const { players, byFold } = v.last;
  return { who: together(pot.winners.map((w) => { const p = players.find((q) => q.seat === w.seat)!; return p.id === v.me.id ? 'You' : p.name; }), ' & '), how: byFold ? 'All folded' : pot.handShort ?? '' };
}
