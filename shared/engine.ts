// One hand of No-Limit Texas Hold'em, from the blinds to the last chip of the pot.
// This file only knows the rules. It has no clock, no network and no screen: server/room.ts drives it.
import { boardAt, holeAt, type Card } from './cards.ts';
import { score, bestFive, coreCards, describe, describeShort } from './evaluate.ts';

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];

export interface EnginePlayer {
  seat: number;
  /** chips still behind */
  stack: number;
  /** chips when the hand began */
  start: number;
  /** chips in front of the player on this street, not yet in the pot */
  bet: number;
  /** all chips put in during this hand */
  total: number;
  cards: Card[];
  folded: boolean;
  /** has acted on this street */
  acted: boolean;
  foldedOn: Street | null;
}

export type ActionKind = 'fold' | 'check' | 'call' | 'raise';
/** `to` is the total bet the player will have in front of them on this street. */
export interface Action { kind: ActionKind; to?: number }

export type DoneKind = 'fold' | 'check' | 'call' | 'bet' | 'raise';
export interface Done { seat: number; kind: DoneKind; /** chips moved */ paid: number; /** bet in front afterwards */ to: number; allIn: boolean }

export interface Legal {
  canCheck: boolean;
  /** chips needed to call, already limited to the player's stack */
  call: number;
  canRaise: boolean;
  /** smallest and biggest total bet the player may raise to */
  minTo: number;
  maxTo: number;
  /** true when nobody has bet yet on this street, so a raise is called a bet */
  isBet: boolean;
}

export interface Pot { amount: number; seats: number[] }
export interface PotResult {
  amount: number;
  seats: number[];
  winners: { seat: number; amount: number }[];
  /** null when everybody else folded */
  hand: string | null;
  handShort: string | null;
  /** the five cards of the winning hand, from the first winner */
  best: Card[];
  core: Card[];
}

export interface HandOptions {
  /** players clockwise by seat number */
  players: { seat: number; stack: number }[];
  /** The places of the button and the small blind may be empty: see nextBlinds(). */
  button: number;
  sbSeat: number;
  bbSeat: number;
  sb: number;
  bb: number;
  /** seats that must also post a big blind because they skipped theirs */
  owes?: number[];
  /** hands out the card at a position of the shuffled deck */
  cardAt: (index: number) => Card;
}

export class Hand {
  readonly players: EnginePlayer[];
  readonly button: number;
  readonly sbSeat: number;
  readonly bbSeat: number;
  readonly sb: number;
  readonly bb: number;
  readonly board: Card[] = [];
  street: Street = 'preflop';
  /** the bet everybody has to match on this street */
  currentBet = 0;
  /** size of the last full bet or raise: the next raise must be at least this much more */
  minRaise: number;
  /** seat that must act now, or -1 */
  toAct = -1;
  /** who made the last bet or raise on this street, or -1 */
  aggressor = -1;
  /** pots already pushed to the middle */
  pots: Pot[] = [];
  /** 'betting' = waiting for toAct. 'closed' = this betting round is finished. */
  status: 'betting' | 'closed' = 'betting';

  private readonly cardAt: (index: number) => Card;

  constructor(o: HandOptions) {
    if (o.players.length < 2) throw new Error('A hand needs two players');
    this.button = o.button;
    this.sbSeat = o.sbSeat;
    this.bbSeat = o.bbSeat;
    this.sb = o.sb;
    this.bb = o.bb;
    this.minRaise = o.bb;
    this.cardAt = o.cardAt;
    this.players = [...o.players].sort((a, b) => a.seat - b.seat).map((p) => ({
      seat: p.seat, stack: p.stack, start: p.stack, bet: 0, total: 0, cards: [], folded: false, acted: false, foldedOn: null,
    }));
    for (const p of this.players) if (!(p.stack > 0)) throw new Error('Every player needs chips');

    // Two cards each, one at a time, starting left of the button. Heads-up that is the big blind.
    const n = this.players.length;
    for (let round = 0; round < 2; round++) {
      this.dealOrder().forEach((p, i) => p.cards.push(this.cardAt(round * n + i)));
    }

    // Blinds. A short blind is posted all-in, but the others still have to match the full big blind.
    for (const p of this.players) {
      const owed = p.seat === o.bbSeat || o.owes?.includes(p.seat) ? o.bb : p.seat === o.sbSeat ? o.sb : 0;
      if (owed) this.pay(p, Math.min(owed, p.stack));
    }
    this.currentBet = o.bb;
    this.moveOn(o.bbSeat);
  }

  // ---- lookups

  player(seat: number): EnginePlayer {
    const p = this.players.find((q) => q.seat === seat);
    if (!p) throw new Error(`Seat ${seat} is not in this hand`);
    return p;
  }
  has(seat: number): boolean { return this.players.some((p) => p.seat === seat); }
  get live(): EnginePlayer[] { return this.players.filter((p) => !p.folded); }
  isAllIn(p: EnginePlayer): boolean { return !p.folded && p.stack === 0; }
  /** chips in the middle plus everything in front of the players */
  get potTotal(): number { return this.players.reduce((sum, p) => sum + p.total, 0); }

  /** Players clockwise, starting with the one after `seat`. */
  after(seat: number): EnginePlayer[] {
    const i = this.players.findIndex((p) => p.seat > seat);
    return i < 0 ? [...this.players] : [...this.players.slice(i), ...this.players.slice(0, i)];
  }
  /** The order in which cards are dealt. */
  dealOrder(): EnginePlayer[] { return dealSeats(this.players.map((p) => p.seat), this.button).map((s) => this.player(s)); }

  /** Position in the shuffled deck of each board card. */
  boardIndex(i: number): number { return boardAt(i, this.players.length); }
  /** Position in the shuffled deck of a player's first and second card. */
  cardIndex(seat: number): [number, number] { return holeAt(this.dealOrder().findIndex((p) => p.seat === seat), this.players.length); }

  // ---- betting

  private pay(p: EnginePlayer, chips: number): void {
    p.stack -= chips;
    p.bet += chips;
    p.total += chips;
  }

  /** What this player has to match. When everyone else is all-in, only their real chips count. */
  private toMatch(p: EnginePlayer): number {
    const others = this.live.filter((q) => q !== p);
    if (others.some((q) => q.stack > 0)) return this.currentBet;
    return Math.min(this.currentBet, Math.max(0, ...others.map((q) => q.bet)));
  }

  private mustAct(p: EnginePlayer): boolean {
    if (p.folded || p.stack === 0) return false;
    const others = this.live.filter((q) => q !== p);
    if (!others.length) return false;
    // Nobody left to bet against: only a bet that is still unanswered needs a decision.
    if (others.every((q) => q.stack === 0)) return p.bet < this.toMatch(p);
    return !p.acted || p.bet < this.currentBet;
  }

  /** Finds the next player to act after `seat`, or closes the betting round. */
  private moveOn(seat: number): void {
    const next = this.live.length > 1 ? this.after(seat).find((p) => this.mustAct(p)) : undefined;
    this.toAct = next ? next.seat : -1;
    this.status = next ? 'betting' : 'closed';
  }

  legal(seat: number): Legal | null {
    if (this.status !== 'betting' || seat !== this.toAct) return null;
    const p = this.player(seat);
    const match = this.toMatch(p);
    const call = Math.max(0, Math.min(match - p.bet, p.stack));
    const maxTo = p.bet + p.stack;
    // A short all-in does not re-open the betting for someone who has already acted,
    // unless several of them add up to a full raise.
    const open = !p.acted || this.currentBet - p.bet >= this.minRaise;
    const someoneCanCall = this.live.some((q) => q !== p && q.stack > 0);
    const canRaise = open && someoneCanCall && maxTo > this.currentBet;
    return {
      canCheck: call === 0,
      call,
      canRaise,
      minTo: Math.min(this.currentBet + this.minRaise, maxTo),
      maxTo,
      isBet: this.currentBet === 0,
    };
  }

  act(seat: number, action: Action): Done {
    const legal = this.legal(seat);
    if (!legal) throw new Error('It is not your turn');
    const p = this.player(seat);
    let kind: DoneKind;
    const before = p.stack;

    if (action.kind === 'fold') {
      kind = 'fold';
      p.folded = true;
      p.foldedOn = this.street;
    } else if (action.kind === 'check') {
      if (!legal.canCheck) throw new Error('You cannot check, there is a bet to call');
      kind = 'check';
    } else if (action.kind === 'call') {
      if (legal.canCheck) throw new Error('There is nothing to call');
      kind = 'call';
      this.pay(p, legal.call);
    } else if (action.kind === 'raise') {
      const to = action.to;
      if (!legal.canRaise) throw new Error('You cannot raise here');
      if (typeof to !== 'number' || !Number.isSafeInteger(to)) throw new Error('That is not a valid amount');
      if (to > legal.maxTo) throw new Error('You do not have that many chips');
      if (to < legal.minTo) throw new Error(`The smallest raise is to ${legal.minTo}`);
      kind = this.currentBet === 0 ? 'bet' : 'raise';
      this.pay(p, to - p.bet);
      const by = to - this.currentBet;
      if (by >= this.minRaise) this.minRaise = by;
      this.currentBet = to;
      this.aggressor = seat;
    } else {
      throw new Error('Unknown action');
    }
    p.acted = true;
    this.moveOn(seat);
    return { seat, kind, paid: before - p.stack, to: p.bet, allIn: kind !== 'fold' && p.stack === 0 };
  }

  /** Someone leaves the table: their hand is folded even if it is not their turn. */
  forceFold(seat: number): boolean {
    const p = this.player(seat);
    // The last one left has won already, also when they are on their way out.
    if (p.folded || this.live.length < 2) return false;
    p.folded = true;
    p.foldedOn = this.street;
    if (this.status !== 'betting') return true;
    if (this.toAct === seat || this.live.length < 2 || !this.mustAct(this.player(this.toAct))) this.moveOn(this.toAct === seat ? seat : this.before(this.toAct));
    return true;
  }
  private before(seat: number): number {
    const order = this.after(seat);
    return order[order.length - 2]?.seat ?? seat;
  }

  // ---- between streets

  /** A bet nobody could match goes back to the player who made it. */
  returnUncalled(): { seat: number; amount: number } | null {
    const top = [...this.players].sort((a, b) => b.bet - a.bet), p = top[0];
    const extra = p.bet - (top[1]?.bet ?? 0);
    // Whoever bets and then leaves has given that bet up. Otherwise leaving would be a way to take a bluff back.
    if (extra <= 0 || p.folded) return null;
    // Nobody paid the small blind and everybody folds: the big blind wins their own chips, so that every hand has a pot.
    if (this.potTotal === p.total) return null;
    p.bet -= extra;
    p.total -= extra;
    p.stack += extra;
    return { seat: p.seat, amount: extra };
  }

  /** Pushes the bets into the middle and works out main pot and side pots. */
  collect(): void {
    for (const p of this.players) p.bet = 0;
    this.pots = this.sidePots();
  }

  private sidePots(): Pot[] {
    const live = this.live;
    const levels = [...new Set(live.map((p) => p.total))].sort((a, b) => a - b);
    const pots: Pot[] = [];
    let done = 0;
    for (const level of levels) {
      const amount = this.players.reduce((sum, p) => sum + Math.min(p.total, level) - Math.min(p.total, done), 0);
      if (amount > 0) pots.push({ amount, seats: live.filter((p) => p.total >= level).map((p) => p.seat) });
      done = level;
    }
    // Chips of people who put in more than anyone still in the hand and then left. When both blinds go before anybody
    // else has paid, that is the whole pot.
    const over = this.players.reduce((sum, p) => sum + Math.max(0, p.total - done), 0);
    if (over > 0 && pots.length) pots[pots.length - 1].amount += over;
    else if (over > 0) pots.push({ amount: over, seats: live.map((p) => p.seat) });
    return pots;
  }

  /** True when no more betting is possible and the rest of the board is simply dealt. */
  get runout(): boolean {
    const live = this.live;
    return live.length > 1 && live.filter((p) => p.stack > 0).length <= 1;
  }
  get finished(): boolean { return this.live.length < 2 || (this.street === 'river' && this.status === 'closed'); }

  /** Deals the next street and opens its betting round. Returns the new cards. */
  nextStreet(): Card[] {
    if (this.status !== 'closed' || this.finished) throw new Error('The street is not over');
    const i = STREETS.indexOf(this.street) + 1;
    this.street = STREETS[i];
    const from = this.board.length;
    const to = i === 1 ? 3 : from + 1;
    for (let k = from; k < to; k++) this.board.push(this.cardAt(this.boardIndex(k)));
    for (const p of this.players) { p.acted = false; p.bet = 0; }
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.aggressor = -1;
    this.moveOn(this.button);
    return this.board.slice(from);
  }

  // ---- the end

  value(seat: number): number { return score(this.player(seat).cards, this.board); }

  /** The order in which hands are shown: last player to bet on the river first, otherwise left of the button. */
  showOrder(): number[] {
    const live = this.live;
    const first = this.street === 'river' && this.aggressor >= 0 && live.some((p) => p.seat === this.aggressor) ? this.aggressor : -1;
    const order = first >= 0 ? [this.player(first), ...this.after(first).filter((p) => p.seat !== first)] : this.after(this.button);
    return order.filter((p) => !p.folded).map((p) => p.seat);
  }

  /** Seats that have to show at showdown. A beaten hand may be thrown away unseen, unless someone is all-in. */
  mustShow(): number[] {
    const order = this.showOrder();
    if (order.some((s) => this.player(s).stack === 0)) return order;
    const winners = new Set(this.settle(true).flatMap((p) => p.winners.map((w) => w.seat)));
    const shown: number[] = [];
    let best = -1;
    for (const seat of order) {
      const v = this.value(seat);
      if (v >= best || winners.has(seat)) { shown.push(seat); best = Math.max(best, v); }
    }
    return shown;
  }

  /** Splits every pot between its best hands and pays the winners. Side pots come first, the main pot last. */
  settle(dryRun = false): PotResult[] {
    const pots = this.sidePots();
    const results: PotResult[] = [];
    for (const pot of pots.reverse()) {
      const contested = this.live.length > 1;
      let winners = pot.seats;
      let best = 0;
      if (contested) {
        best = Math.max(...pot.seats.map((s) => this.value(s)));
        winners = pot.seats.filter((s) => this.value(s) === best);
      }
      // Odd chips go one by one to the first winners left of the button.
      const order = this.after(this.button).map((p) => p.seat).filter((s) => winners.includes(s));
      const share = Math.floor(pot.amount / order.length);
      let odd = pot.amount - share * order.length;
      const paid = order.map((seat) => ({ seat, amount: share + (odd-- > 0 ? 1 : 0) }));
      if (!dryRun) for (const w of paid) this.player(w.seat).stack += w.amount;
      const all = contested ? [...this.player(order[0]).cards, ...this.board] : [];
      results.push({
        amount: pot.amount,
        seats: pot.seats,
        winners: paid,
        hand: contested ? describe(best) : null,
        handShort: contested ? describeShort(best) : null,
        best: contested ? bestFive(all) : [],
        core: contested ? coreCards(all) : [],
      });
    }
    if (!dryRun) this.pots = [];
    return results;
  }
}

/** Seats in the order in which they get their cards: clockwise from the first player after the button. `active` must be sorted. */
export const dealSeats = (active: number[], button: number): number[] => [...active.filter((s) => s > button), ...active.filter((s) => s <= button)];

/** Places at the table. `wait`: people between the button and the small blind, they get cards one hand later. */
export interface Blinds { button: number; sb: number; bb: number; wait: number[] }

/**
 * Who has the button and the blinds in the next hand: the "dead button" of every card room. The big blind moves on by one
 * player. The small blind is where the big blind was, and the button where the small blind was, even if that chair is empty
 * by now. Then nobody pays the small blind, or the button lies in front of an empty chair. So everybody pays each blind once
 * per round, whoever comes, goes or takes a break.
 * `active` must be sorted. `last` = the blinds of the hand before, null = the first hand, which is drawn by lot.
 */
export function nextBlinds(active: number[], last: { sb: number; bb: number } | null, pick: (n: number) => number): Blinds {
  const n = active.length;
  if (n < 2) throw new Error('Two players are needed');
  if (!last) { const i = pick(n); last = { bb: active[(i + n - 1) % n], sb: active[(i + n - 2) % n] }; }
  const order = dealSeats(active, last.bb), bb = order[0], { sb: from, bb: to } = last;
  if (n === 2) return { bb, sb: order[1], button: order[1], wait: [] };
  const between = (s: number) => (from < to ? s > from && s < to : s > from || s < to);
  // Everybody else came in between the two old blinds. The last of them gets the button, so no one has to wait.
  if (bb === from || between(bb)) return { bb, sb: to, button: order.filter((s) => s !== to).at(-1)!, wait: [] };
  const wait = active.filter(between);
  return { bb, sb: to, button: from, wait: n - wait.length < 3 ? [] : wait };
}
