// Computer players for practice and for filling empty seats.
// A bot gets its own two cards, the board and the public numbers. Nothing else, exactly like a person.
import { score } from '../shared/evaluate.ts';
import { secureInt } from '../shared/fair.ts';
import type { Card } from '../shared/cards.ts';
import type { Action, Legal } from '../shared/engine.ts';

export interface BotStyle { /** how many hands it plays, 0..1 */ loose: number; /** how often it bets */ bold: number }
export interface BotSees { cards: Card[]; board: Card[]; pot: number; rivals: number; legal: Legal; bb: number; bet: number }

export const BOTS: { name: string; look: number; style: BotStyle }[] = [
  { name: 'Raju', look: 1, style: { loose: 0.7, bold: 0.35 } },
  { name: 'Meera', look: 6, style: { loose: 0.35, bold: 0.6 } },
  { name: 'Bunty', look: 3, style: { loose: 0.85, bold: 0.7 } },
  { name: 'Shenoy', look: 4, style: { loose: 0.25, bold: 0.35 } },
  { name: 'Tara', look: 7, style: { loose: 0.5, bold: 0.5 } },
  { name: 'Gowda', look: 5, style: { loose: 0.45, bold: 0.75 } },
  { name: 'Pinky', look: 8, style: { loose: 0.65, bold: 0.45 } },
  { name: 'Iyer', look: 9, style: { loose: 0.3, bold: 0.5 } },
];

const chance = (p: number): boolean => secureInt(10000) < p * 10000;

/** How often these cards win against `rivals` unknown hands, by dealing the rest at random. */
export function equity(cards: Card[], board: Card[], rivals: number, runs = 360): number {
  const known = new Set([...cards, ...board]);
  const rest = Array.from({ length: 52 }, (_, i) => i).filter((c) => !known.has(c));
  const need = 5 - board.length, take = need + rivals * 2;
  let won = 0;
  for (let t = 0; t < runs; t++) {
    for (let i = 0; i < take; i++) { const j = i + Math.floor(Math.random() * (rest.length - i)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    const full = [...board, ...rest.slice(0, need)], mine = score(cards, full);
    let ties = 1, lost = false;
    for (let r = 0; r < rivals && !lost; r++) {
      const v = score([rest[need + r * 2], rest[need + r * 2 + 1]], full);
      if (v > mine) lost = true; else if (v === mine) ties++;
    }
    if (!lost) won += 1 / ties;
  }
  return won / runs;
}

export function decide(see: BotSees, style: BotStyle): Action {
  const { legal, pot, bb } = see;
  const rivals = Math.max(1, Math.min(see.rivals, 5));
  const fair = 1 / (rivals + 1);
  const eq = equity(see.cards, see.board, rivals);
  const price = legal.call / Math.max(1, pot + legal.call);
  const edge = eq / fair; // 1 = an average hand
  const raiseTo = (part: number): Action => {
    const base = pot + legal.call;
    const step = Math.max(1, Math.round(bb / 2));
    const to = Math.round((see.bet + legal.call + base * part) / step) * step;
    return { kind: 'raise', to: Math.max(legal.minTo, Math.min(legal.maxTo, to)) };
  };
  const strong = edge > 1.55 || eq > 0.72;
  const good = edge > 1.18;

  if (legal.canCheck) {
    if (legal.canRaise && ((strong && chance(0.55 + style.bold * 0.4)) || (good && chance(style.bold * 0.55)) || chance(style.bold * 0.09))) {
      return raiseTo(strong ? 0.55 + style.bold * 0.35 : 0.4);
    }
    return { kind: 'check' };
  }
  const big = legal.call > see.pot * 0.8 && legal.call > bb * 6;
  if (legal.canRaise && !big && ((strong && chance(0.3 + style.bold * 0.45)) || chance(style.bold * 0.025))) return raiseTo(0.8);
  if (legal.canRaise && eq > 0.82 && chance(0.6)) return raiseTo(1);
  const cheap = legal.call <= bb && see.board.length === 0;
  const need = price * (1.12 - style.loose * 0.22) + (big ? 0.07 : 0);
  // A handful of chips more for a big pot: nobody folds there.
  if (eq > need && (good || cheap || price < 0.07 || eq > 0.3 + (1 - style.loose) * 0.12)) return { kind: 'call' };
  if (cheap && chance(style.loose * 0.6)) return { kind: 'call' };
  return { kind: 'fold' };
}
