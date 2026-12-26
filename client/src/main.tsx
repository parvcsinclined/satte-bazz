import './old.ts';
import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/geist-mono/wght.css';
import './styles.css';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './sound.ts';
import './voice.ts';
import { useStore } from './store.ts';
import { Game } from './ui/Game.tsx';
import { Intro, introSeen } from './ui/Intro.tsx';
import { Lobby } from './ui/Lobby.tsx';
import { Safe } from './ui/Safe.tsx';

function App() {
  const inside = useStore((s) => !!s.view), toast = useStore((s) => s.toast), four = useStore((s) => s.prefs.four), intro = useStore((s) => s.info?.intro), [seen, setSeen] = useState(introSeen);
  return <MotionConfig reducedMotion="user"><div className={four ? 'four' : ''}>
    <Safe>{inside ? <Game /> : <Lobby />}</Safe>
    {intro && !seen && <Intro file={intro} done={() => setSeen(true)} />}
    <AnimatePresence>{toast && <motion.div key={toast.id} className={`toast ${toast.bad ? 'bad' : ''}`} role="status" initial={{ opacity: 0, y: -14, x: '-50%' }} animate={{ opacity: 1, y: 0, x: '-50%' }} exit={{ opacity: 0, x: '-50%' }}>{toast.text}</motion.div>}</AnimatePresence>
  </div></MotionConfig>;
}
createRoot(document.getElementById('app')!).render(<App />);
