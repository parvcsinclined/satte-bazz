// Plays media/intro.mp4 once per visit, if there is one. Can always be skipped.
import { useRef, useState } from 'react';
export const introSeen = (): boolean => { try { return sessionStorage.getItem('satte.intro') === '1'; } catch { return true; } };
export function Intro({ file, done }: { file: string; done: () => void }) {
  const ref = useRef<HTMLVideoElement>(null), [muted, setMuted] = useState(false), [gone, setGone] = useState(false);
  const end = () => { if (gone) return; setGone(true); try { sessionStorage.setItem('satte.intro', '1'); } catch { /* fine */ } setTimeout(done, 450); };
  return <div className={`intro ${gone ? 'gone' : ''}`}>
    <video ref={(v) => { if (!v || ref.current) return; ref.current = v; v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(end); }); }} src={`/media/${file}`} playsInline preload="auto" onEnded={end} onError={end} />
    <div className="intro-bar">{muted && <button className="btn" onClick={() => { ref.current!.muted = false; setMuted(false); }}>Sound on</button>}<button className="btn" autoFocus onClick={end}>Skip</button></div>
  </div>;
}
