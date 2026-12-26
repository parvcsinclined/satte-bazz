// The fair deal.
//
// 1. Every device picks a secret random seed and sends only its fingerprint (a hash).
// 2. The server shuffles a deck with the operating system's secure random numbers and locks it: it publishes a
//    fingerprint of every card in it, and the order in which the players get their cards.
// 3. Only then do the devices reveal their seeds. All seeds together shuffle the locked deck a second time.
// 4. Every card anyone ever sees comes with the proof that it is the locked card for exactly that place.
//
// So nobody can pick the cards: the server is locked before it knows the seeds, and a player has to choose their
// seed before the deck is locked. Every device checks all of this by itself (client/src/net.ts), and a server that
// swaps, skips or repeats anything is reported on the screen (test/cheat.test.ts tries it).
//
// What this cannot do: the server knows the cards, and the page with the checks comes from the same laptop. Whoever
// rewrites the program there could look at cards or take the checks out. That is said openly in the game and the README.
import { sha256 } from '@noble/hashes/sha2.js';
import type { Card } from './cards.ts';
import { b64, below, concat, randomBytes, unb64, utf8 } from './bytes.ts';

export interface Seed { /** id of the device */ from: string; name: string; seed: string }
export interface Lock {
  hand: string;
  /** 52 fingerprints of 32 bytes each, joined */
  leaves: string;
  /** ids of the players, in the order in which they get their cards */
  players: string[];
  commits: { from: string; name: string; hash: string }[];
}
/** Proof of one card: [position dealt, card, salt] */
export type Proof = [number, Card, string];

const words = (key: Uint8Array): (() => number) => {
  let block = new Uint8Array(0), at = 0, n = 0;
  return () => {
    if (at >= block.length) { block = Uint8Array.from(sha256(concat(key, utf8(`#${n++}`)))); at = 0; }
    const v = (block[at] * 0x1000000 + (block[at + 1] << 16) + (block[at + 2] << 8) + block[at + 3]) >>> 0;
    at += 4;
    return v;
  };
};
const secureWords = (): (() => number) => {
  let pool = new Uint32Array(0), at = 0;
  return () => {
    if (at >= pool.length) { pool = crypto.getRandomValues(new Uint32Array(64)); at = 0; }
    return pool[at++];
  };
};
function shuffled(n: number, next32: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = below(i + 1, next32); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export const secureShuffle = (): Card[] => shuffled(52, secureWords());
export const secureInt = (n: number): number => below(n, secureWords());

export const newSeed = (): string => b64(randomBytes(16));
export const seedHash = (seed: string): string => b64(sha256(utf8(`seed:${seed}`)));

export const leafOf = (hand: string, index: number, card: Card, salt: string): Uint8Array =>
  sha256(utf8(`card:${hand}:${index}:${card}:${salt}`));

export function lockDeck(hand: string, deck: Card[]): { leaves: string; salts: string[] } {
  const salts = deck.map(() => b64(randomBytes(16)));
  return { salts, leaves: b64(concat(...deck.map((c, i) => leafOf(hand, i, c, salts[i])))) };
}

/** The second shuffle, made from everybody's seeds: position dealt -> position in the locked deck. */
export function mixOrder(hand: string, seeds: Pick<Seed, 'from' | 'seed'>[]): number[] {
  const parts = seeds.map((s) => `${s.from}=${s.seed}`).sort().join('|');
  return shuffled(52, words(sha256(utf8(`mix:${hand}:${parts}`))));
}

/** Is this really the card that was locked before anyone knew the seeds? */
export function checkProof(lock: Pick<Lock, 'hand' | 'leaves'>, order: number[], [index, card, salt]: Proof): boolean {
  const at = order[index];
  if (at === undefined || !Number.isInteger(card) || card < 0 || card > 51) return false;
  const leaves = unb64(lock.leaves);
  if (leaves.length !== 52 * 32) return false;
  return leafOf(lock.hand, at, card, salt).every((b, i) => b === leaves[at * 32 + i]);
}
