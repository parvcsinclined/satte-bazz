// ─────────────────────────────────────────────────────────────────────────────
//  THINGS YOU CAN TAP IN THE ROOM
//
//  1. Add an entry here:      kettle: { label: 'Kettle', run: () => play.pop() },
//  2. In room.config.ts give a thing  act: 'kettle'.  Done. The label appears when you point at it.
//
//  `run` gets the stage: stage.say('text') shows a short note, stage.gesture('laugh') moves your own character for you
//  (wave, laugh, thumb, shock, namaste, win, lose).
//  Switches for light and fan go through the server, so everybody in the room sees the same light. The game itself is never touched.
// ─────────────────────────────────────────────────────────────────────────────
import { play } from '../sound.ts';
import { send, toast } from '../store.ts';
import type { Gesture } from './avatar.ts';

export interface StageApi { say: (text: string) => void; gesture: (g: Gesture) => void }
export interface Action { label: string; run: (stage: StageApi) => void }

export const ACTIONS: Record<string, Action> = {
  tube: { label: 'Tube light', run: () => { play.click(); void send({ c: 'room', key: 'tube' }); } },
  fairy: { label: 'Fairy lights', run: () => { play.click(); void send({ c: 'room', key: 'fairy' }); } },
  fan: { label: 'Fan', run: () => { play.click(); void send({ c: 'room', key: 'fan' }); } },
  guitar: { label: 'Guitar', run: () => play.strum() },
  bat: { label: 'Bat', run: () => play.tock() },
};
export const note = (text: string): void => toast(text);
