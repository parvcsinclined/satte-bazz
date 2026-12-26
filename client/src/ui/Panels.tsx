// The side sheet: players, invite, last hands, settings, fair deal, help.
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'react';
import { bestFive, describe, score } from '../../../shared/evaluate.ts';
import { winOfRecord } from './winner.ts';
import type { HandRecord, Move, View } from '../../../shared/protocol.ts';
import { adminOf, clock, clockBy, fmt, friends, host, leave, loadInfo, mySeat, net, send, setLink, setPrefs, signed, toast, together, useStore, type Panel } from '../store.ts';
import { AskList } from './Asks.tsx';
import { Mini } from './Card.tsx';
import { Icon } from './Icon.tsx';
import { silence } from '../voice.ts';
import { LookPicker } from './Lobby.tsx';
import { Face } from './Table2D.tsx';

const TITLES: Record<Exclude<Panel, null>, string> = { players: 'Players', invite: 'Invite friends', history: 'Hands', settings: 'Settings', fair: 'Fair deal', help: 'How to play', standin: 'If you get disconnected', leave: 'Leave the table' };

export function Panels() {
  const panel = useStore((s) => s.panel), set = useStore((s) => s.set);
  useEffect(() => { if (!panel) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') set({ panel: null }); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [panel]);
  if (!panel) return null;
  const Body = { players: Players, invite: Invite, history: Hands, settings: SettingsPanel, fair: Fair, help: Help, standin: StandIn, leave: Leaving }[panel];
  return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) set({ panel: null }); }}><section className="sheet" role="dialog" aria-modal="true" aria-label={TITLES[panel]}><header><h2>{TITLES[panel]}</h2><button className="icon" aria-label="Close" autoFocus onClick={() => set({ panel: null })}><Icon n="close" /></button></header><div className="sheet-body" key={panel}><Body /></div></section></div>;
}

// ------------------------------------------------------------------ players and scores
function Players() {
  const v = useStore((s) => s.view)!, set = useStore((s) => s.set), talkers = useStore((s) => s.talkers), me = v.me, [open, setOpen] = useState<string | null>(null), [chips, setChips] = useState('');
  // Whoever only watches comes last, but is somebody the admin can remove and everybody can mute like the others.
  const watches = (p: View['people'][number]) => p.seat < 0 && !p.bought && !p.removed, list = v.people.filter((p) => !watches(p) || p.online).sort((a, b) => Number(watches(a)) - Number(watches(b)) || b.net - a.net);
  // Whoever created the table is the admin, and may lend that to somebody and take it back.
  const owner = v.owner === me.id, role = (id: string) => (id === v.host ? 'Admin' : id === v.owner ? 'Created the table' : id === v.standIn ? 'Stand-in for the admin' : ''), deputy = v.people.find((p) => p.id === v.standIn)?.name;
  return <>
    <AskList v={v} />
    {me.mayLead && <div className="line ask"><b>{adminOf(v)} is the admin{owner ? ' right now' : ' and is offline'}<small>{owner ? 'You created this table, so you can be the admin again whenever you like.' : 'You are on the laptop that runs the game, so you can be the admin until they are back.'}</small></b><button className="btn gold" onClick={() => void host({ do: 'host', id: me.id })}>{owner ? 'Take it back' : 'Be the admin'}</button></div>}
    {me.host && (deputy || friends(v).length > 0) && <button className="line nav next" onClick={() => set({ panel: 'standin' })}><span className="who"><b>If you get disconnected</b><small>{deputy ? `${deputy} is the admin until you are back` : 'Nobody takes over'}</small></span><span className="link"><b>{deputy ? 'Change' : 'Choose'}</b></span></button>}
    <div className="lines">{list.map((p) => { const s = v.seats.find((q) => q.id === p.id), can = me.host && p.id !== me.id, name = [p.name, p.id === me.id && '(you)'].filter(Boolean).join(' '); return <div key={p.id} className="person"><div className="both">
      <button className="line" disabled={!me.host || (p.bot && p.seat < 0)} aria-expanded={open === p.id} onClick={() => { setOpen(open === p.id ? null : p.id); setChips(String(s?.stack ?? '')); }}>
        <Face look={p.look} className={p.online ? '' : 'off'} /><span className="who"><b>{name}</b><small>{p.removed ? 'Removed by the admin' : [p.bot ? 'Bot' : role(p.id), !p.online && 'Offline', watches(p) ? 'Watching' : p.seat < 0 && 'Left the table'].filter(Boolean).join(' · ')}</small></span>
        {!watches(p) && <span className="num"><b>{s ? fmt(s.stack) : '–'}</b><small className={p.net > 0 ? 'up' : p.net < 0 ? 'down' : ''}>{signed(p.net)}</small></span>}
      </button>
      {talkers[p.id] && p.id !== me.id ? <button className={`icon mic ${talkers[p.id] === 'off' ? 'mute' : ''}`} aria-label={talkers[p.id] === 'off' ? `Hear ${p.name} again` : `Do not hear ${p.name}`} title={talkers[p.id] === 'off' ? 'Hear again' : 'Do not hear'} onClick={() => silence(p.id, talkers[p.id] === 'on')}><Icon n={talkers[p.id] === 'off' ? 'micoff' : 'mic'} /></button> : Object.keys(talkers).length > 0 && <span className="icon" />}</div>
      {open === p.id && me.host && <div className="tools">
        {s && <form onSubmit={(e) => { e.preventDefault(); void host({ do: 'chips', id: p.id, stack: Number(chips) }).then((ok) => ok && toast('Chips changed')); }}><input inputMode="numeric" aria-label="Chips" value={chips} onChange={(e) => setChips(e.target.value.replace(/\D/g, ''))} /><button className="btn">Set chips</button></form>}
        {can && !p.bot && !p.removed && p.online && <button className="btn" onClick={() => void host({ do: 'host', id: p.id }).then((ok) => ok && toast(`${p.name} is the admin now`))}>Make admin</button>}
        {can && p.id !== v.owner && (p.removed ? <button className="btn" onClick={() => void host({ do: 'pardon', id: p.id }).then((ok) => ok && toast(`${p.name} can come in again`))}>Let back in</button> : <button className="btn red" onClick={() => void host({ do: 'kick', id: p.id })}>Remove</button>)}
      </div>}
    </div>; })}</div>
    {!me.host && <p className="note">{adminOf(v)} is the admin: only they let people in, give chips and change the table.</p>}
    <p className="note">The small number is everything won or lost since sitting down. Tokens only, no real money.</p>
    {me.host && v.seats.length < 9 && <button className="btn wide" onClick={() => void host({ do: 'bot' })}><Icon n="bot" />Add a bot</button>}
  </>;
}

// ------------------------------------------------------------------ who is the admin when the admin is gone
function NextAdmin({ leaving }: { leaving: boolean }) {
  const v = useStore((s) => s.view)!, set = useStore((s) => s.set), list = v.people.filter((p) => friends(v).includes(p) || (!leaving && p.id === v.standIn));
  const [pick, setPick] = useState(v.standIn && list.some((p) => p.id === v.standIn) ? v.standIn : leaving ? null : v.standIn), name = list.find((p) => p.id === pick)?.name;
  const done = async () => {
    if (pick === null) return;
    if (leaving) { if (await host(pick ? { do: 'host', id: pick } : { do: 'standin', id: '' })) void leave(); }
    else if (await host({ do: 'standin', id: pick })) { set({ panel: null }); toast(name ? `${name} takes over if you get disconnected` : 'Nobody takes over'); }
  };
  const row = (id: string, face: React.ReactNode, title: string, sub = '') => <button key={id} className="line pick" role="radio" aria-checked={pick === id} onClick={() => setPick(id)}>{face}<span className="who"><b>{title}</b>{sub && <small>{sub}</small>}</span><i className={pick === id ? 'on' : ''}>{pick === id && <Icon n="check" s={15} />}</i></button>;
  return <>
    <p className="note">{leaving ? 'Who is the admin when you are gone?' : 'Who is the admin then?'} The admin lets people in, gives chips and changes the table.</p>
    <div role="radiogroup" aria-label="New admin">
      {list.map((p) => row(p.id, <Face look={p.look} className={p.online ? '' : 'off'} />, p.name, p.online ? '' : 'Offline'))}
      {row('', <span className="face none"><Icon n="close" s={18} /></span>, 'Nobody', 'The game goes on. New people and new chips wait until you are back.')}
    </div>
    <button className="btn gold big wide" disabled={pick === null} onClick={() => void done()}>{!leaving ? 'Done' : name ? `Leave, ${name} is the admin` : pick === '' ? 'Leave without an admin' : 'Choose somebody first'}</button>
    <p className="note">{leaving ? v.owner === v.me.id && 'You created this table. When you come back, you can be the admin again under Players.' : 'It happens by itself after half a minute without your connection. When you are back, you are the admin again.'}</p>
  </>;
}
const StandIn = () => <NextAdmin leaving={false} />, Leaving = () => <NextAdmin leaving />;

// ------------------------------------------------------------------ invite
export async function copy(text: string): Promise<void> {
  try { if (!navigator.clipboard || !isSecureContext) throw 0; await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); if (!ok) { toast('Copying is blocked here. Press and hold the link.', true); return; } }
  toast('Link copied');
}
function Qr({ text }: { text: string }) {
  const path = useMemo(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; return { d, n }; }, [text]);
  return <svg className="qr" viewBox={`-2 -2 ${path.n + 4} ${path.n + 4}`} role="img" aria-label="QR code of the link"><rect x="-2" y="-2" width="100%" height="100%" fill="#fff" /><path d={path.d} fill="#111" shapeRendering="crispEdges" /></svg>;
}
/** One link for everybody. On the laptop it is switched on here, everyone else only passes it on. */
function Invite() {
  const v = useStore((s) => s.view)!, info = useStore((s) => s.info), who = v.me.host ? 'You' : adminOf(v), [near, setNear] = useState(false), [sure, setSure] = useState(false), mouse = matchMedia('(hover: hover)').matches;
  useEffect(() => { void loadInfo(); }, []);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 4000); return () => clearTimeout(t); }, [sure]);
  const opens = info?.link?.step === 'open', [slow, setSlow] = useState(false);
  useEffect(() => { setSlow(false); if (!opens) return; const t = setTimeout(() => setSlow(true), 25_000); return () => clearTimeout(t); }, [opens]);
  const link = info?.link ?? null, step = link?.step ?? 'off', here = location.origin, local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  if (!info) return <p className="note">Loading…</p>;
  if (link && !near && step !== 'on') return <>
    <div className="opener" aria-live="polite">
      <span className={`globe ${link.until ? 'off' : step}`}><Icon n="globe" s={34} /></span>
      {step === 'off' && <><h2>One link for everyone</h2><p>Friends open it on any phone or laptop, with any Wi-Fi or mobile data. Nothing to install.</p><button className="btn gold big wide" onClick={() => void setLink('cloudflare')}>Turn on the link</button><small>Runs through Cloudflare, a free service. It opens only this game, and it is gone when you close the game.</small></>}
      {step === 'fetch' && <><h2>Getting ready</h2><p>Only the first time: a program from Cloudflare, about 40 MB.</p><div className="bar" role="progressbar" aria-valuenow={Math.round(link.part * 100)}><i style={{ width: `${link.part * 100}%` }} /></div><button className="link" onClick={() => void setLink(null)}>Cancel</button></>}
      {step === 'open' && <><h2>Opening the link</h2><p>{slow ? 'It takes longer than usual this time, up to two minutes. You can keep playing.' : 'This can take 20 seconds.'}</p><div className="bar wait" role="progressbar"><i /></div><button className="link" onClick={() => void setLink(null)}>Cancel</button></>}
      {step === 'fail' && (link.until ? <><h2>The link opens at {clockBy(link.until)}</h2><p>{link.why}. You do not have to do anything, the game opens it then.</p>{link.by === 'cloudflare' && <button className="btn big wide" onClick={() => void setLink('ssh')}>Open it now through localhost.run</button>}<small>That is another free service, in case you do not want to wait.</small></> : <><h2>The link did not open yet</h2><p>{link.why}. The game keeps trying.</p><button className="btn gold big wide" onClick={() => void setLink('cloudflare')}>Try again</button>{link.by === 'cloudflare' && <button className="link" onClick={() => void setLink('ssh')}>Try it through localhost.run instead</button>}</>)}
    </div>
    {info.lan[0] && (step === 'off' || step === 'fail') && <button className="link mid" onClick={() => setNear(true)}><Icon n="wifi" s={17} />Only for the same Wi-Fi</button>}
  </>;
  const wide = !near && (info.share ?? (here.startsWith('https:') ? here : null)), url = `${wide || (local ? info.lan[0] ?? here : here)}/t/${v.code}`, text = `Poker? Open this and sit down: ${url}`;
  return <>
    <Qr text={url} />
    <button className="linkbox" onClick={() => void copy(url)}><span>{url.replace(/^https?:\/\//, '')}</span><Icon n="copy" /></button>
    <div className="pair">
      {mouse ? <><button className="btn gold" onClick={() => void copy(url)}>Copy link</button><a className="btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a></>
        : typeof navigator.share === 'function' ? <button className="btn gold" onClick={() => void navigator.share({ title: 'Satte Bazz', text: 'Poker? Open this and sit down.', url }).catch(() => {})}>Share link</button> : <button className="btn gold" onClick={() => void copy(url)}>Copy link</button>}
    </div>
    <p className="note">{wide ? 'Works on every phone and laptop, with any Wi-Fi or mobile data.' : 'Works only in the same Wi-Fi. Many hostel networks keep devices apart, or the phone warns about the address. Then use the link for everyone.'}</p>
    <p className="note">Everybody may pass this on. {who} {v.me.host ? 'decide' : 'decides'} who comes in. Table code <b className="code">{v.code}</b></p>
    {link && !near && <><p className="note">{info.fixed ? 'This link always stays the same. It works while the game is open on this computer.' : 'The link is new each time you start the game, so send it again next time.'}</p><button className={`link mid ${sure ? 'down' : ''}`} onClick={() => { if (!sure) return setSure(true); setSure(false); void setLink(null); }}>{sure ? 'Really turn it off? Everyone using it is cut off' : 'Turn off the link'}</button></>}
    {near && <button className="link mid" onClick={() => setNear(false)}><Icon n="globe" s={17} />Back to the link for everyone</button>}
  </>;
}

// ------------------------------------------------------------------ last hand and history
const ON = { preflop: 'before the flop', flop: 'on the flop', turn: 'on the turn', river: 'on the river' };
const ROUNDS = [['preflop', 'Before the flop', 0, 0], ['flop', 'Flop', 0, 3], ['turn', 'Turn', 3, 4], ['river', 'River', 4, 5]] as const;
const DID: Record<Move[2], [string, string]> = { sb: ['small blind', 'small blind'], bb: ['big blind', 'big blind'], post: ['posts', 'post'], fold: ['folds', 'fold'], check: ['checks', 'check'], call: ['calls', 'call'], bet: ['bets', 'bet'], raise: ['raises to', 'raise to'] };
/** Every move of a hand, round by round. */
function Story({ r, me }: { r: HandRecord; me: string }) {
  const who = (seat: number) => { const p = r.players.find((q) => q.seat === seat); return p?.id === me ? 'You' : p?.name ?? '?'; };
  return <div className="story">{ROUNDS.map(([round, name, a, b]) => { const moves = r.moves!.filter((m) => m[0] === round), cards = r.board.slice(a, b); if (!moves.length && !cards.length) return null;
    return <section key={round}><header><b>{name}</b>{cards.length > 0 && <span className="minis">{cards.map((c) => <Mini key={c} card={c} lit />)}</span>}</header>
      {moves.length ? <ol>{moves.map(([, seat, kind, chips, allIn], i) => { const n = who(seat); return <li key={i} className={allIn ? 'k-allin' : `k-${kind}`}><b>{n}</b> {DID[kind][n === 'You' ? 1 : 0]}{chips > 0 && ` ${fmt(chips)}`}{allIn && ', all in'}</li>; })}</ol> : <p>Nobody could bet any more</p>}</section>; })}</div>;
}
function HandCard({ r, me }: { r: HandRecord; me: string }) {
  const [story, setStory] = useState(false), main = r.pots.at(-1); if (!main) return null;
  const win = winOfRecord(r), rows = [...r.players].sort((a, b) => b.won - a.won || Number(!!b.cards) - Number(!!a.cards) || b.net - a.net), winners = main.winners.map((w) => r.players.find((p) => p.seat === w.seat)!);
  return <article className="handcard">
    <header><b>{together(winners.map((w) => (w.id === me ? 'You' : w.name)))} won {fmt(main.amount)}</b><small>Hand {r.no} · {clock(r.at)}</small></header>
    <p className="how">{r.byFold ? 'Everyone else folded' : win?.text ?? main.hand}</p>
    {r.board.length > 0 && <div className="minis">{r.board.map((c) => <Mini key={c} card={c} lit={!win || win.board.has(c)} />)}</div>}
    {r.pots.length > 1 && <p className="how">{r.pots.slice(0, -1).map((p, i) => `Side pot ${i + 1}: ${fmt(p.amount)} to ${together(p.winners.map((w) => { const q = r.players.find((x) => x.seat === w.seat)!; return q.id === me ? 'You' : q.name; }))}`).join('. ')}</p>}
    <div className="lines">{rows.map((p) => { const five = p.cards && !p.cards.includes(-1) && r.board.length >= 3 ? new Set(bestFive([...p.cards, ...r.board])) : null; return <div key={p.id} className={`line ${p.won ? 'winner' : ''}`}><Face look={p.look} /><span className="who"><b>{p.id === me ? 'You' : p.name}</b><small>{p.foldedOn ? `Folded ${ON[p.foldedOn]}` : p.hand ?? (p.won && r.byFold ? 'Won without showing' : 'Did not show')}</small></span>{p.cards && <span className="minis">{p.cards.map((c, i) => <Mini key={i} card={c} lit={!five || five.has(c)} />)}</span>}<span className={`num ${p.net > 0 ? 'up' : p.net < 0 ? 'down' : ''}`}>{signed(p.net)}</span></div>; })}</div>
    {r.moves && <button className="link" aria-expanded={story} onClick={() => setStory(!story)}><Icon n="history" s={16} />{story ? 'Hide the moves' : 'Every move'}</button>}
    {story && <Story r={r} me={me} />}
  </article>;
}
/** The evening in three numbers. It begins after the last break of more than three hours. */
function Evening({ list, me }: { list: HandRecord[]; me: string }) {
  let from = list.length - 1; while (from > 0 && list[from].at - list[from - 1].at < 3 * 3600_000) from--;
  const hands = list.slice(from), name = (r: HandRecord, seat: number) => { const p = r.players.find((q) => q.seat === seat); return p?.id === me ? 'You' : p?.name ?? '?'; };
  if (hands.length < 3) return null;
  const total = (r: HandRecord) => r.pots.reduce((n, p) => n + p.amount, 0), big = hands.reduce((a, b) => (total(b) > total(a) ? b : a));
  let best = 0, whose = ''; for (const r of hands) if (r.board.length === 5) for (const p of r.players) if (p.cards && p.cards.every((c) => c >= 0)) { const s = score([...p.cards, ...r.board]); if (s > best) { best = s; whose = name(r, p.seat); } }
  return <div className="evening"><div><small>Hands</small><b>{hands[hands.length - 1].no - hands[0].no + 1}</b><small>{clock(hands[0].at)} to now</small></div><div><small>Biggest pot</small><b>{fmt(total(big))}</b><small>{together(big.pots.at(-1)!.winners.map((w) => name(big, w.seat)))}</small></div>{best > 0 && <div><small>Best hand</small><b>{describe(best).split(',')[0]}</b><small>{whose}</small></div>}</div>;
}
function Hands() {
  const v = useStore((s) => s.view)!, [list, setList] = useState<HandRecord[] | null>(null), key = `${v.last?.no}-${v.last?.players.map((p) => p.cards?.join()).join('|')}`;
  useEffect(() => { let on = true; void net.cmd<{ history: HandRecord[] }>({ c: 'history' }).then((r) => { if (on && r.ok) setList(r.history); }); return () => { on = false; }; }, [key]);
  if (!list) return <p className="note">Loading…</p>;
  if (!list.length) return <p className="note">No hand has been finished yet. Who won, with which cards, and who folded will be listed here.</p>;
  return <><Evening list={list} me={v.me.id} />{[...list].reverse().map((r) => <HandCard key={r.no} r={r} me={v.me.id} />)}</>;
}

// ------------------------------------------------------------------ settings
const Switch = ({ on, set, children, sub }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode; sub?: string }) => <button className="line switch" role="switch" aria-checked={on} onClick={() => set(!on)}><span className="who"><b>{children}</b>{sub && <small>{sub}</small>}</span><i className={on ? 'on' : ''} /></button>;
export const BLINDS: [number, number][] = [[5, 10], [10, 20], [25, 50], [50, 100], [100, 200]], TURNS = [15, 30, 60, 0];
export const Choice = <T,>({ label, list, value, text, set }: { label: string; list: T[]; value: T; text: (v: T) => string; set: (v: T) => void }) => <div className="choice"><span>{label}</span><div className="seg">{list.map((x) => <button key={text(x)} className={text(x) === text(value) ? 'on' : ''} onClick={() => set(x)}>{text(x)}</button>)}</div></div>;
function SettingsPanel() {
  const v = useStore((s) => s.view)!, p = useStore((s) => s.prefs), set = useStore((s) => s.set), s = v.settings, [name, setName] = useState(p.name), [sure, setSure] = useState(false), put = (settings: Partial<typeof s>) => void host({ do: 'settings', settings });
  const save = (n: string, look: number) => { if (!n.trim()) return; setPrefs({ name: n.trim(), look }); void send({ c: 'look', name: n.trim(), look }); };
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 4000); return () => clearTimeout(t); }, [sure]);
  return <>
    <h3>You</h3>
    <form className="field" onSubmit={(e) => { e.preventDefault(); save(name, p.look); (document.activeElement as HTMLElement | null)?.blur(); }}><input value={name} maxLength={14} aria-label="Your name" onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== p.name && save(name, p.look)} /></form>
    <LookPicker value={mySeat(v)?.look ?? p.look} taken={v.seats.filter((q) => q.id !== v.me.id).map((q) => q.look)} set={(look) => save(name || p.name, look)} />
    <h3>This device</h3>
    <Switch on={p.sound} set={(sound) => setPrefs({ sound })}>Sound</Switch>
    <Switch on={p.voices} set={(voices) => { setPrefs({ voices }); void net.ears(voices); }} sub="Hear friends who have switched their microphone on">Voices</Switch>
    <Switch on={p.hide} set={(hide) => setPrefs({ hide })} sub="For friends sitting next to you. Tap your cards to look.">Keep my cards covered</Switch>
    <Switch on={p.four} set={(four) => setPrefs({ four })} sub="Diamonds blue, clubs green">Four-colour cards</Switch>
    <Choice label="3D quality" list={['auto', 'low', 'high'] as const as ('auto' | 'low' | 'high')[]} value={p.quality} text={(q) => q[0].toUpperCase() + q.slice(1)} set={(quality) => setPrefs({ quality })} />
    <h3>Table</h3>
    {v.me.host ? <>
      <Choice label="Blinds" list={BLINDS} value={[s.sb, s.bb]} text={(b) => b.join('/')} set={([sb, bb]) => put({ sb, bb, stack: Math.max(s.stack, bb * 100) })} />
      <Choice label="Chips to start" list={[50, 100, 200, 500].map((k) => k * s.bb)} value={s.stack} text={fmt} set={(stack) => put({ stack })} />
      <Choice label="Time to act" list={TURNS} value={s.turn} text={(t) => (t ? `${t} s` : 'Off')} set={(turn) => put({ turn })} /></>
      : <p className="note">Blinds {s.sb}/{s.bb} · {fmt(s.stack)} chips · {s.turn ? `${s.turn} s to act` : 'no clock'}. Only {adminOf(v)} can change this.</p>}
    <h3>Game</h3>
    <button className="line nav" onClick={() => set({ panel: 'help' })}><Icon n="help" /><b>How to play</b></button>
    <button className="line nav" onClick={() => set({ panel: 'fair' })}><Icon n="shield" /><b>Is the deal fair?</b></button>
    <button className="line nav danger" onClick={() => { if (v.me.host && friends(v).length) set({ panel: 'leave' }); else if (sure) void leave(); else setSure(true); }}><Icon n="door" /><b>{sure ? <>Tap again to leave<small>{v.me.host || v.owner === v.me.id ? 'Your seat becomes free' : `Your seat becomes free. To play again, ask ${adminOf(v)}`}</small></> : 'Leave table'}</b></button>
  </>;
}

// ------------------------------------------------------------------ fair deal
function Fair() {
  const f = useStore((s) => s.fair), late = [...new Set(f?.silent)].map((n) => { const k = f!.silent.filter((x) => x === n).length; return k > 1 ? `${n} (${k} devices)` : n; });
  return <>
    {f ? <div className={`box ${f.alarms ? 'bad' : f.mine ? 'good' : ''}`}>
      <b>{f.problem ?? (f.checked ? `This device checked ${f.checked} ${f.checked === 1 ? 'card' : 'cards'} of this hand. All correct.` : 'Checking starts when cards are dealt.')}</b>
      {f.alarms > (f.problem ? 1 : 0) && <p>Hands with a failed check so far: {f.alarms}.</p>}
      {f.checked > 0 && <p>Shuffled by the laptop {f.mixers.length ? `and the devices of ${f.mixers.join(', ')}` : 'alone'}.{late.length > 0 && ` No answer in time from ${late.join(', ')}.`}</p>}
      {f.dealt > 0 && <p>Your device helped to shuffle {f.helped} of your {f.dealt} {f.dealt === 1 ? 'hand' : 'hands'} since you opened this page.</p>}
      {f.cuts > 0 && <p>Your connection broke in the middle of a shuffle {f.cuts === 1 ? 'once' : `${f.cuts} times`}. That can happen now and then. If it happens again and again, ask why.</p>}
    </div> : <p className="note">The first deal has not started yet.</p>}
    <ol className="steps">
      <li><b>The deck is locked first.</b> The laptop shuffles 52 cards with secure random numbers. Then it seals the order, and who gets which place in it.</li>
      <li><b>Then every player shuffles too.</b> Each device adds a secret random number that it tells only after the lock. One honest device is enough to make the order unpredictable for everybody.</li>
      <li><b>Your cards are sent only to you.</b> They are encrypted for this device. Nobody else's screen receives them, so there is nothing to find in the browser.</li>
      <li><b>Every card is checked.</b> Your device compares each card it sees with the sealed deck. If anything does not fit, you get a red warning at the top.</li>
    </ol>
    <h3>The honest limit</h3>
    <p>One laptop deals the cards and sends this page to everybody. Somebody who rewrites the program on that laptop could look at cards, or cheat and switch these checks off. So it should belong to someone you all trust. Nobody else at the table can do that.</p>
  </>;
}

// ------------------------------------------------------------------ help
const RANKS: [string, string][] = [['Royal flush', 'As Ks Qs Js Ts'], ['Straight flush', '9h 8h 7h 6h 5h'], ['Four of a kind', 'Kc Kd Kh Ks 4d'], ['Full house', 'Qh Qs Qd 7c 7h'], ['Flush', 'Ad Jd 8d 5d 2d'], ['Straight', 'Tc 9d 8s 7h 6c'], ['Three of a kind', '8c 8h 8s Kd 3c'], ['Two pair', 'Jh Js 4c 4d Ah'], ['Pair', 'Ts Tc Ad 7h 2s'], ['High card', 'As Qh 9c 6d 3s']];
const LIT = [5, 5, 4, 5, 5, 5, 3, 4, 2, 1], code = (t: string) => 'shdc'.indexOf(t[1]) * 13 + '23456789TJQKA'.indexOf(t[0]);
function Help() {
  return <>
    <p>No-limit Texas hold'em. You get two cards, five more come to the middle. The best five of those seven win. You also win when everybody else folds.</p>
    <h3>Hands, best first</h3>
    <div className="ranks">{RANKS.map(([n, c], i) => <div key={n}><b>{n}</b><span className="minis">{c.split(' ').map((x, k) => <Mini key={x} card={code(x)} lit={k < LIT[i]} />)}</span></div>)}</div>
    <h3>Rounds</h3>
    <p>Two players post the blinds. Then there are four betting rounds: before the flop, after three cards, after the fourth, after the fifth. A raise must be at least as big as the last one. All-in players can only win the part of the pot they paid for.</p>
    <h3>Breaks and chips</h3>
    <p>Sit out from the menu whenever you like. If the blinds go past you meanwhile, you pay one big blind when you come back. Out of chips? Ask for new ones, as often as you want.</p>
    <h3>The admin</h3>
    <p>Whoever creates the table is its admin. Only the admin lets people in, gives them a seat or more chips, and changes the blinds and the time to act. Everybody may pass on the link: new people wait outside until the admin says yes. An admin who leaves chooses the next one. And under Players the admin can choose who takes over if their connection breaks.</p>
    <h3>Talking</h3>
    <p>Tap the microphone and everybody at the table hears you. On a small screen it is in the menu first. It is off until you tap it. If you sit in the same room, leave it off, or it echoes. Somebody is too loud? Tap the microphone next to the name under Players, then only you stop hearing them. An iPhone that stays quiet is usually in silent mode.</p>
    <h3 className="keys-head">Keys</h3>
    <p className="keys"><kbd>F</kbd> fold <kbd>C</kbd> check or call <kbd>R</kbd> raise <kbd>1</kbd>–<kbd>5</kbd> sizes <kbd>←</kbd><kbd>→</kbd> amount <kbd>V</kbd> 2D / 3D <kbd>M</kbd> microphone <kbd>Enter</kbd> chat</p>
  </>;
}
