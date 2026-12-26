// Works out what a poker hand is worth. Any 5, 6 or 7 cards in, one number out: the bigger number wins.
// The number is category * 16^5 + up to five tie-break ranks, so equal numbers are a genuine tie.
import { type Card, rankOf, suitOf, rankWord, rankWords } from './cards.ts';

export const HIGH = 0, PAIR = 1, TWO_PAIR = 2, TRIPS = 3, STRAIGHT = 4, FLUSH = 5, FULL = 6, QUADS = 7, STRAIGHT_FLUSH = 8;

export const CATEGORY_NAMES = [
  'High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush',
] as const;

const CAT = 1 << 20;
const cnt = new Int8Array(13);
const suitMask = new Int32Array(4);
const suitCount = new Int8Array(4);

/** Highest card of the best straight inside a 13-bit rank mask, or -1. Ace also plays low (5-4-3-2-A). */
function straightHigh(mask: number): number {
  const m = mask & (mask << 1) & (mask << 2) & (mask << 3) & (mask << 4) & 0x1fff;
  if (m) return 31 - Math.clz32(m);
  return (mask & 0x100f) === 0x100f ? 3 : -1;
}

/** Packs the top `n` ranks of a mask into 4-bit slots starting at `shift`. */
function packTop(mask: number, n: number, shift: number): number {
  let out = 0;
  while (n-- > 0 && mask) {
    const r = 31 - Math.clz32(mask);
    out |= r << shift;
    shift -= 4;
    mask ^= 1 << r;
  }
  return out;
}

export function score(cards: ArrayLike<Card>, extra?: ArrayLike<Card>): number {
  cnt.fill(0);
  suitMask.fill(0);
  suitCount.fill(0);
  let mask = 0;
  const na = cards.length, nb = extra ? extra.length : 0;
  for (let i = 0; i < na + nb; i++) {
    const c = i < na ? cards[i] : extra![i - na];
    const r = c % 13, s = (c / 13) | 0;
    cnt[r]++;
    suitMask[s] |= 1 << r;
    suitCount[s]++;
    mask |= 1 << r;
  }

  let flush = -1;
  for (let s = 0; s < 4; s++) if (suitCount[s] >= 5) flush = s;
  if (flush >= 0) {
    const h = straightHigh(suitMask[flush]);
    if (h >= 0) return STRAIGHT_FLUSH * CAT | h << 16;
  }

  let quad = -1, trip = -1, trip2 = -1, pair = -1, pair2 = -1;
  for (let r = 12; r >= 0; r--) {
    const n = cnt[r];
    if (n === 4) { if (quad < 0) quad = r; }
    else if (n === 3) { if (trip < 0) trip = r; else if (trip2 < 0) trip2 = r; }
    else if (n === 2) { if (pair < 0) pair = r; else if (pair2 < 0) pair2 = r; }
  }

  if (quad >= 0) return QUADS * CAT | quad << 16 | packTop(mask & ~(1 << quad), 1, 12);
  if (trip >= 0 && (trip2 >= 0 || pair >= 0)) return FULL * CAT | trip << 16 | Math.max(trip2, pair) << 12;
  if (flush >= 0) return FLUSH * CAT | packTop(suitMask[flush], 5, 16);
  const st = straightHigh(mask);
  if (st >= 0) return STRAIGHT * CAT | st << 16;
  if (trip >= 0) return TRIPS * CAT | trip << 16 | packTop(mask & ~(1 << trip), 2, 12);
  if (pair2 >= 0) return TWO_PAIR * CAT | pair << 16 | pair2 << 12 | packTop(mask & ~(1 << pair) & ~(1 << pair2), 1, 8);
  if (pair >= 0) return PAIR * CAT | pair << 16 | packTop(mask & ~(1 << pair), 3, 12);
  return packTop(mask, 5, 16);
}

export const categoryOf = (value: number): number => value >> 20;
const slot = (value: number, i: number): number => (value >> (16 - 4 * i)) & 15;

/** Full wording: "Full house, kings full of nines". */
export function describe(value: number): string {
  const a = slot(value, 0), b = slot(value, 1);
  switch (categoryOf(value)) {
    case STRAIGHT_FLUSH: return a === 12 ? 'Royal flush' : `Straight flush, ${rankWord(a)} high`;
    case QUADS: return `Four of a kind, ${rankWords(a)}`;
    case FULL: return `Full house, ${rankWords(a)} full of ${rankWords(b)}`;
    case FLUSH: return `Flush, ${rankWord(a)} high`;
    case STRAIGHT: return `Straight, ${rankWord(a)} high`;
    case TRIPS: return `Three of a kind, ${rankWords(a)}`;
    case TWO_PAIR: return `Two pair, ${rankWords(a)} and ${rankWords(b)}`;
    case PAIR: return `Pair of ${rankWords(a)}`;
    default: return `High card, ${rankWord(a)}`;
  }
}

/** The same, but it names the kicker when that is what beat another hand. */
export function describeOver(value: number, others: number[]): string {
  const name = describe(value), c = categoryOf(value);
  let at = -1;
  for (const o of others) {
    if (o >= value || describe(o) !== name) continue;
    for (let i = 0; i < 5; i++) if (slot(o, i) !== slot(value, i)) { at = Math.max(at, i); break; }
  }
  if (at < 0) return name;
  return c === HIGH || c === FLUSH ? `${name}, then ${rankWord(slot(value, at))}` : `${name}, ${rankWord(slot(value, at))} kicker`;
}
/** Just the name of the hand: "Full house". */
export function describeShort(value: number): string {
  const c = categoryOf(value);
  return c === STRAIGHT_FLUSH && slot(value, 0) === 12 ? 'Royal flush' : CATEGORY_NAMES[c];
}

/** The five cards that make the hand, most important first. Used to light up the winning cards. */
export function bestFive(cards: Card[]): Card[] {
  const value = score(cards);
  const cat = categoryOf(value);
  const byRank = [...cards].sort((a, b) => rankOf(b) - rankOf(a) || suitOf(a) - suitOf(b));
  const ofRank = (r: number, n: number) => byRank.filter((c) => rankOf(c) === r).slice(0, n);
  const rest = (used: Card[]) => byRank.filter((c) => !used.includes(c)).slice(0, 5 - used.length);
  const run = (pool: Card[], high: number) =>
    [0, 1, 2, 3, 4].map((i) => pool.find((c) => rankOf(c) === (high - i + 13) % 13)!);
  const a = slot(value, 0), b = slot(value, 1);
  const flushSuit = () => [0, 1, 2, 3].find((s) => cards.filter((c) => suitOf(c) === s).length >= 5)!;

  switch (cat) {
    case STRAIGHT_FLUSH: { const s = flushSuit(); return run(byRank.filter((c) => suitOf(c) === s), a); }
    case FLUSH: { const s = flushSuit(); return byRank.filter((c) => suitOf(c) === s).slice(0, 5); }
    case STRAIGHT: return run(byRank, a);
    case FULL: return [...ofRank(a, 3), ...ofRank(b, 2)];
    case QUADS: { const u = ofRank(a, 4); return [...u, ...rest(u)]; }
    case TRIPS: { const u = ofRank(a, 3); return [...u, ...rest(u)]; }
    case TWO_PAIR: { const u = [...ofRank(a, 2), ...ofRank(b, 2)]; return [...u, ...rest(u)]; }
    case PAIR: { const u = ofRank(a, 2); return [...u, ...rest(u)]; }
    default: return byRank.slice(0, 5);
  }
}

/** The cards that give the hand its name, without the kickers: both kings of "Pair of kings". */
export function coreCards(cards: Card[]): Card[] {
  const five = bestFive(cards);
  const keep = [1, 2, 4, 3, 5, 5, 5, 4, 5][categoryOf(score(cards))];
  return five.slice(0, keep);
}
