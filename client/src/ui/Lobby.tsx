import { useEffect, useState } from 'react';
import { LOOK_LIST, freeLook } from '../../../shared/looks.ts';
import { DEFAULTS, NAME_MAX, type DoorView, type PeekView } from '../../../shared/protocol.ts';
import { enter, fmt, lastTable, leave, net, open, setPrefs, useStore, waitedAt } from '../store.ts';
import { useAwake } from './awake.ts';
import { Icon } from './Icon.tsx';
import { BLINDS, Choice, TURNS } from './Panels.tsx';
import { Face } from './Table2D.tsx';

export const Mark = () => <span className="mark"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 6c9 12 21.500 18.500 21.500 31a11.600 11.600 0 0 1-18.300 9.500c.6 5 2.400 8.600 5.200 11.500H23.600c2.800-2.900 4.600-6.500 5.200-11.500A11.600 11.600 0 0 1 10.500 37C10.500 24.500 23 18 32 6Z" fill="currentColor" /></svg>Satte Bazz</span>;
/** `taken`: faces of the others at the table. Nobody can be mixed up that way. */
export const LookPicker = ({ value, set, taken = [] }: { value: number; set: (n: number) => void; taken?: number[] }) => <div className="looks" role="radiogroup" aria-label="Your character">{LOOK_LIST.map((l, i) => <button key={l.name} type="button" role="radio" aria-checked={i === value} aria-label={l.name} title={taken.includes(i) ? 'Taken' : l.name} disabled={taken.includes(i)} className={i === value ? 'on' : ''} onClick={() => set(i)}><Face look={i} /></button>)}</div>;

const codeFrom = (t: string): string => (t.match(/\/t\/([a-z0-9]{6})/i)?.[1] ?? t.replace(/[^a-z0-9]/gi, '')).toUpperCase().slice(0, 6);
const inUrl = (): string => location.pathname.match(/^\/t\/([a-z0-9]{6})/i)?.[1]?.toUpperCase() ?? '';

/** In front of the door. The page opens by itself as soon as the admin says yes. */
function Waiting({ d, look }: { d: DoorView; look: number }) {
  const status = useStore((s) => s.status);
  useAwake();
  useEffect(() => { document.title = `${d.table} · Satte Bazz`; }, [d.table]);
  const [what, more] = d.soon ? [`${d.admin} said yes`, 'You get your seat back as soon as this hand is over.']
    : d.moved ? ['Your seat is open on the laptop', 'Close the table there. Half a minute later this page opens by itself, with your seat and your chips.']
    : !d.here ? [`${d.admin} is not at the table right now`, d.mac ? 'This is the laptop that runs the game, so the page opens by itself in half a minute if they do not come.' : `Only ${d.admin} can let you in. Tell them to open the game. Your question is kept while this page is open.`]
      : d.was ? [`Asking ${d.admin} if you are ${d.was}`, 'You get your seat and your chips back as soon as they say yes.']
        : [`Asking ${d.admin} to let you ${d.wish === 'watch' ? 'watch' : 'play'}`, 'This page opens by itself as soon as they say yes.'];
  return <main className="lobby loading waiting" aria-live="polite">
    <Mark />
    <span className="knock"><Face look={look} /></span>
    <h1>{what}</h1>
    <p className="note">{status === 'on' ? more : 'Connecting…'}</p>
    <button className="btn" onClick={() => void leave()}>Cancel</button>
  </main>;
}

export function Lobby() {
  const p = useStore((s) => s.prefs), out = useStore((s) => s.out), status = useStore((s) => s.status), door = useStore((s) => s.door);
  const [target, setTarget] = useState(inUrl), [code, setCode] = useState(''), [there, setThere] = useState<(PeekView & { code: string }) | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [more, setMore] = useState(false);
  const [set1, setSet] = useState({ sb: DEFAULTS.sb, bb: DEFAULTS.bb, stack: DEFAULTS.stack, turn: DEFAULTS.turn }), named = p.name.trim().length > 0, back = lastTable(), taken = there?.players.map((q) => q.look) ?? [], look = freeLook(p.look, new Set(taken));
  useEffect(() => {
    if (!target || door) return;
    let on = true; setThere((t) => (t?.code === target ? t : null)); setError('');
    void net.peek(target).then(async (r) => {
      if (!on) return;
      if (!r.ok) { setError(r.error); setTarget(''); setCode(target); return; }
      // Reloaded the page: straight back to your chair, or in front of the same door.
      const how = r.known ? {} : waitedAt(target);
      if (how && p.name.trim() && !out) { const e = await enter(target, how); if (!on || !e) return; setError(e); }
      setThere({ ...r, code: target });
    });
    return () => { on = false; };
  }, [target, !!door]);
  const run = async (f: () => Promise<string | null>) => { if (busy) return; if (!named) { setError('Please enter a name'); document.getElementById('name')?.focus(); return; } setBusy(true); setError(''); const e = await f(); setBusy(false); if (e) setError(e); };
  if (door) return <Waiting d={door} look={look} />;
  if (target && !there && !error) return <main className="lobby loading"><Mark /><p className="note">{status === 'on' ? 'Opening the table…' : 'Connecting…'}</p></main>;
  const join = () => enter(target, { play: !there?.full });
  return (
    <main className="lobby">
      <div className="lobby-art" aria-hidden="true"><img key={look} src={`/faces/big-${look}.webp`} alt="" /><div className="lobby-table" /></div>
      <div className="lobby-form">
        <Mark />
        <h1>{there ? there.name : 'Poker night, wherever everyone is.'}</h1>
        {out && !error && <p className="error" role="alert">{out}</p>}
        {there && <div className="there">{there.players.length ? <><span className="stackfaces">{there.players.slice(0, 6).map((q, i) => <Face key={i} look={q.look} />)}</span><span>{there.players.map((q) => q.name).slice(0, 3).join(', ')}{there.players.length > 3 ? ` and ${there.players.length - 3} more` : ''} {there.players.length === 1 ? 'is' : 'are'} at the table</span></> : <span>Nobody is sitting yet</span>}</div>}
        {there && there.gone.length > 0 && <div className="box again"><b>Played here before, on another phone or link?</b><p>Tap your name{there.lead ? '' : `. ${there.admin} confirms it`}, and you get your seat and chips back.</p><div className="row">{there.gone.map((g) => <button key={g.id} className="btn" disabled={busy} onClick={() => { setPrefs({ name: g.name, look: g.look }); void run(() => enter(target, { was: g.id })); }}><Face look={g.look} />{g.name}</button>)}</div></div>}
        <label className="field"><span>Your name</span><input id="name" value={p.name} maxLength={NAME_MAX} autoComplete="nickname" placeholder="What friends call you" onChange={(e) => setPrefs({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void run(() => (there ? join() : code.length === 6 ? enter(code) : open('', set1))); } }} /></label>
        <LookPicker value={look} taken={taken} set={(look) => setPrefs({ look })} />
        {there ? <><button className="btn gold big" disabled={busy} onClick={() => void run(join)}>{there.known || there.lead ? 'Join table' : there.full ? 'Ask to watch' : 'Ask to join'}</button>{!there.full && <button className="link" onClick={() => void run(() => enter(target, {}))}>Only watch</button>}
          <p className="note">{there.full ? 'All seats are taken right now. ' : ''}{there.lead ? `${there.admin} is not at the table right now. This is the laptop that runs the game, so you can come in and be the admin.` : there.here ? `${there.admin} decides who comes in.` : `${there.admin} decides who comes in, and is not at the table right now.`}</p></> : <>
          <button className="btn gold big" disabled={busy} onClick={() => void run(() => open('', set1))}>Create a table</button>
          <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>Blinds {set1.sb}/{set1.bb} · {fmt(set1.stack)} chips · {set1.turn ? `${set1.turn} s per move` : 'no clock'} <b>{more ? 'Done' : 'Change'}</b></button>
          {more && <div className="box"><Choice label="Blinds" list={BLINDS} value={[set1.sb, set1.bb]} text={(b) => b.join('/')} set={([sb, bb]) => setSet({ ...set1, sb, bb, stack: bb * 100 })} /><Choice label="Chips to start" list={[50, 100, 200, 500].map((k) => k * set1.bb)} value={set1.stack} text={fmt} set={(stack) => setSet({ ...set1, stack })} /><Choice label="Time to act" list={TURNS} value={set1.turn} text={(t) => (t ? `${t} s` : 'Off')} set={(turn) => setSet({ ...set1, turn })} /></div>}
          <p className="note">You are the admin of a table you create: nobody comes in and nobody gets chips without your yes.</p>
          <form className="join" onSubmit={(e) => { e.preventDefault(); void run(() => (code.length === 6 ? enter(code) : Promise.resolve('The code has 6 letters'))); }}><input aria-label="Table code" placeholder="Have a code?" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => setCode(codeFrom(e.target.value))} /><button className="btn" disabled={busy || !code}>Join</button></form>
          {back && back !== code && <button className="link" onClick={() => setTarget(back)}><Icon n="history" s={16} />Back to table {back}</button>}
        </>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </main>
  );
}
