import { useEffect, useRef, useState } from 'react';
import { CHAT_MAX, REACTIONS } from '../../../shared/protocol.ts';
import { send, useStore } from '../store.ts';
import { Icon } from './Icon.tsx';
import { Face } from './Table2D.tsx';

/** Said often and quickly, so nobody has to type on a phone in the middle of a hand. */
const QUICK = ['Nice hand', 'Hurry up', 'You are bluffing', 'Show it!', 'Lucky river', 'I needed that', 'One more hand', 'Good game'];
export const Reactions = ({ after }: { after?: () => void }) => <div className="reactions">{REACTIONS.map((r, i) => <button key={r} aria-label={`React ${r}`} onClick={() => { void send({ c: 'react', i }); after?.(); }}>{r}</button>)}</div>;

export function Chat() {
  const chat = useStore((s) => s.chat), id = useStore((s) => s.view!.me.id), turn = useStore((s) => !!s.view!.me.legal), set = useStore((s) => s.set), [text, setText] = useState(''), end = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chat.length]);
  useEffect(() => { set({ unread: 0 }); if (matchMedia('(hover: hover)').matches) input.current?.focus(); }, []);
  const go = async (e: React.FormEvent) => { e.preventDefault(); const t = text.trim(); if (!t) return; setText(''); if (!(await send({ c: 'chat', text: t }))) setText(t); };
  return (
    <aside className="chat" aria-label="Chat">
      <header><b>Chat</b>{turn && <button className="btn gold turn-note" onClick={() => set({ chatOpen: false })}>Your turn</button>}<button className="icon" aria-label="Close chat" onClick={() => set({ chatOpen: false })}><Icon n="close" /></button></header>
      <div className="msgs">
        {chat.length === 0 && <p className="note">Say hi. Everyone at the table can read this.</p>}
        {chat.map((m, i) => { const same = i > 0 && chat[i - 1].kind === 'msg' && chat[i - 1].from === m.from && m.at - chat[i - 1].at < 90_000;
          return m.kind === 'sys' ? <p key={m.id} className="sys">{m.text}</p> : <div key={m.id} className={`msg ${m.from === id ? 'me' : ''} ${same ? 'same' : ''}`}>{m.from !== id && (same ? <span className="face-gap" /> : <Face look={m.look} />)}<div>{!same && m.from !== id && <b>{m.name}</b>}<p>{m.text}</p></div></div>; })}
        <div ref={end} />
      </div>
      <div className="quick">{QUICK.map((q) => <button key={q} onClick={() => void send({ c: 'chat', text: q })}>{q}</button>)}</div>
      <Reactions />
      <form onSubmit={(e) => void go(e)}><input ref={input} value={text} maxLength={CHAT_MAX} placeholder="Message" aria-label="Message" enterKeyHint="send" autoComplete="off" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.currentTarget.blur(); set({ chatOpen: false }); } }} /><button className="icon gold" aria-label="Send" disabled={!text.trim()}><Icon n="send" s={18} /></button></form>
    </aside>
  );
}
