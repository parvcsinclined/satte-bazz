// A card is a number from 0 to 51.
//   rank = card % 13          0 = two ... 8 = ten, 9 = jack, 10 = queen, 11 = king, 12 = ace
//   suit = floor(card / 13)   0 = spades, 1 = hearts, 2 = diamonds, 3 = clubs
export type Card = number;

/** A card that is on the table but that this viewer is not allowed to see. */
export const HIDDEN = -1;

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'shdc';
export const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const;
export const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'] as const;

const ONE = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const MANY = ['twos', 'threes', 'fours', 'fives', 'sixes', 'sevens', 'eights', 'nines', 'tens', 'jacks', 'queens', 'kings', 'aces'];

export const rankOf = (c: Card): number => c % 13;
export const suitOf = (c: Card): number => (c / 13) | 0;
export const makeCard = (rank: number, suit: number): Card => suit * 13 + rank;

/** Short code such as "As" or "Td", used in tests and logs. */
export const cardCode = (c: Card): string => (c < 0 ? '??' : RANK_CHARS[rankOf(c)] + SUIT_CHARS[suitOf(c)]);

/** What is printed on the card face: "10", "J", "A". */
export const rankLabel = (c: Card): string => (rankOf(c) === 8 ? '10' : RANK_CHARS[rankOf(c)]);

/** "ace of spades", for screen readers. */
export const cardWords = (c: Card): string => (c < 0 ? 'face-down card' : `${ONE[rankOf(c)]} of ${SUIT_NAMES[suitOf(c)]}`);

export const rankWord = (rank: number): string => ONE[rank];
export const rankWords = (rank: number): string => MANY[rank];

export function parseCard(code: string): Card {
  const r = RANK_CHARS.indexOf(code[0].toUpperCase());
  const s = SUIT_CHARS.indexOf(code[1].toLowerCase());
  if (r < 0 || s < 0 || code.length !== 2) throw new Error(`Not a card: ${code}`);
  return makeCard(r, s);
}

export const parseCards = (text: string): Card[] => (text.trim() ? text.trim().split(/\s+/).map(parseCard) : []);

export const freshDeck = (): Card[] => Array.from({ length: 52 }, (_, i) => i);

// Which card of the mixed deck goes where. Everybody gets one card, then everybody gets a second one. After that one card
// is burned before the flop, the turn and the river. The players' devices use the same two lines to check the dealer.
/** First and second card of the player who is served as number `place` (0 = first) out of `players`. */
export const holeAt = (place: number, players: number): [number, number] => [place, place + players];
/** Card number `i` (0 to 4) in the middle. */
export const boardAt = (i: number, players: number): number => players * 2 + [1, 2, 3, 5, 7][i];
