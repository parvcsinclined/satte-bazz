// What decided the hand: the text under the winner's name, and which cards light up.
// It only uses cards that everybody can see, so it never tells anything about a hand that was not shown.
import { bestFive, describeOver, score } from '../../../shared/evaluate.ts';
import type { HandRecord, View } from '../../../shared/protocol.ts';

/** `of`: the winning cards of that player, an empty set for those who lost, null for those who were not in this pot. */
export interface Win { text: string | null; board: Set<number>; of: (seat: number) => Set<number> | null }
type Pot = { winners: { seat: number }[]; seats: number[]; hand: string | null; best: number[] };
const NONE = new Set<number>(), cache = new WeakMap<object, Win | null>();

function work(pot: Pot, board: number[], cardsOf: (seat: number) => (number | null)[] | null | undefined): Win | null {
  if (!pot.hand || board.length < 3) return null;
  const all = (seat: number) => { const c = cardsOf(seat); return c?.length === 2 && c.every((x) => x !== null && x >= 0) ? [...(c as number[]), ...board] : null; };
  const won = new Map<number, Set<number>>(), lit = new Set(pot.best); let top = 0;
  for (const w of pot.winners) { const c = all(w.seat); if (!c) continue; const five = bestFive(c); won.set(w.seat, new Set(five)); five.forEach((x) => lit.add(x)); top = score(c); }
  const others = pot.seats.filter((s) => !pot.winners.some((w) => w.seat === s)).map(all).filter((c) => !!c).map((c) => score(c!));
  return { text: top ? describeOver(top, others) : pot.hand, board: lit, of: (seat) => won.get(seat) ?? (pot.seats.includes(seat) ? NONE : null) };
}
export function winOf(v: View): Win | null {
  const h = v.hand; if (!h?.paying) return null; let w = cache.get(v);
  if (w === undefined) { w = work(h.paying, h.board, (seat) => v.seats.find((s) => s.seat === seat)?.cards); cache.set(v, w); } return w;
}
export function winOfRecord(r: HandRecord): Win | null {
  let w = cache.get(r); if (w === undefined) { const main = r.pots.at(-1); w = r.byFold || !main ? null : work(main, r.board, (seat) => r.players.find((p) => p.seat === seat)?.cards); cache.set(r, w); } return w;
}
/** Class of a card: part of the winning five, or not. */
export const mark = (set: Set<number> | null | undefined, card: number): string => (set && card >= 0 ? (set.has(card) ? 'lit' : 'dim') : '');
