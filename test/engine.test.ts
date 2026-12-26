import test from 'node:test';
import assert from 'node:assert/strict';
import { Hand, dealSeats, nextBlinds, type HandOptions } from '../shared/engine.ts';
import { parseCards, freshDeck, cardCode } from '../shared/cards.ts';
import { score, describe, bestFive, categoryOf, coreCards } from '../shared/evaluate.ts';

let s = 12345;
const rnd = (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 4294967296) * n); };
const mix = () => { const d = freshDeck(); for (let i = 51; i > 0; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d; };
const hand = (stacks: number[], o: Partial<HandOptions> = {}) => {
  const d = mix(), n = stacks.length;
  return new Hand({ players: stacks.map((stack, seat) => ({ seat, stack })), button: 0, sbSeat: n === 2 ? 0 : 1, bbSeat: n === 2 ? 1 : 2, sb: 10, bb: 20, cardAt: (i) => d[i], ...o });
};
/** deck laid out so that seats get the given cards */
const rigged = (n: number, button: number, holes: string[], board: string) => {
  const d: number[] = []; const order = Array.from({ length: n }, (_, i) => (button + 1 + i) % n);
  order.forEach((seat, i) => { const c = parseCards(holes[seat]); d[i] = c[0]; d[i + n] = c[1]; });
  const b = parseCards(board); [1, 2, 3, 5, 7].forEach((k, i) => { d[n * 2 + k] = b[i]; });
  return (i: number) => d[i];
};
const runOut = (h: Hand) => { while (!h.finished) { h.returnUncalled(); h.collect(); h.nextStreet(); } h.returnUncalled(); h.collect(); };

test('hands are named and ranked in the right order', () => {
  const list: [string, string][] = [
    ['Ks Qd 9h 7c 4s 3d 2h', 'High card, king'], ['2s 2d 9h 7c 4s Kd Qh', 'Pair of twos'], ['Ks Kd 9h 9c 4s 4d Qh', 'Two pair, kings and nines'],
    ['7s 7d 7h Kc 4s 3d 2h', 'Three of a kind, sevens'], ['As 2d 3h 4c 5s Kd Kh', 'Straight, five high'], ['5s 6d 7h 8c 9s 9d 9h', 'Straight, nine high'],
    ['As 2s 9s Ks 4s 3d 2h', 'Flush, ace high'], ['Ks Kd Kh 9c 9s 9d 2h', 'Full house, kings full of nines'], ['Qs Qd Qh Qc 4s 4d 4h', 'Four of a kind, queens'],
    ['As 2s 3s 4s 5s 6d 7h', 'Straight flush, five high'], ['Ts Js Qs Ks As Ad Ah', 'Royal flush']];
  let last = 0;
  for (const [c, name] of list) { const v = score(parseCards(c)); assert.equal(describe(v), name); assert.ok(v > last, c); last = v; assert.equal(score(bestFive(parseCards(c))), v); }
  assert.deepEqual(coreCards(parseCards('Ks Kd 2h 7c 4s 9d Qh')).map(cardCode).sort(), ['Kd', 'Ks']);
});

test('all 2,598,960 five-card hands fall in the known categories', () => {
  const n = new Array(9).fill(0), c = [0, 0, 0, 0, 0];
  for (c[0] = 0; c[0] < 48; c[0]++) for (c[1] = c[0] + 1; c[1] < 49; c[1]++) for (c[2] = c[1] + 1; c[2] < 50; c[2]++) for (c[3] = c[2] + 1; c[3] < 51; c[3]++) for (c[4] = c[3] + 1; c[4] < 52; c[4]++) n[categoryOf(score(c))]++;
  assert.deepEqual(n, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
});

test('seven cards score the same as the best of the 21 five-card choices', () => {
  for (let t = 0; t < 40000; t++) {
    const c = mix().slice(0, 7); let best = 0;
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) best = Math.max(best, score(c.filter((_, k) => k !== i && k !== j)));
    const v = score(c); assert.equal(v, best); assert.equal(score(bestFive(c)), v); assert.equal(new Set(bestFive(c)).size, 5);
  }
});

test('heads-up: the button is the small blind, acts first before the flop and last after it', () => {
  const h = hand([1000, 1000]);
  assert.equal(h.toAct, 0); assert.equal(h.player(0).bet, 10); assert.equal(h.player(1).bet, 20);
  h.act(0, { kind: 'call' }); assert.equal(h.toAct, 1); assert.ok(h.legal(1)!.canRaise); h.act(1, { kind: 'check' });
  h.collect(); h.nextStreet(); assert.equal(h.toAct, 1);
});

test('a raise must be at least as big as the last one', () => {
  const h = hand([5000, 5000, 5000, 5000]);
  assert.equal(h.legal(3)!.minTo, 40); assert.throws(() => h.act(3, { kind: 'raise', to: 39 }));
  h.act(3, { kind: 'raise', to: 100 }); assert.equal(h.legal(0)!.minTo, 180); h.act(0, { kind: 'raise', to: 300 }); assert.equal(h.legal(1)!.minTo, 500);
  for (const to of [NaN, 1e9, 500.5, -5, Infinity]) assert.throws(() => h.act(1, { kind: 'raise', to }));
  assert.throws(() => h.act(2, { kind: 'call' }));
});

test('a short all-in does not re-open the betting, several that add up do', () => {
  const h = hand([5000, 130, 5000, 5000]);
  h.act(3, { kind: 'raise', to: 100 }); h.act(0, { kind: 'call' }); h.act(1, { kind: 'raise', to: 130 }); h.act(2, { kind: 'fold' });
  assert.equal(h.legal(3)!.canRaise, false); assert.equal(h.legal(3)!.call, 30);
  const g = hand([5000, 130, 210, 5000]);
  g.act(3, { kind: 'raise', to: 100 }); g.act(0, { kind: 'call' }); g.act(1, { kind: 'raise', to: 130 }); g.act(2, { kind: 'raise', to: 210 });
  assert.equal(g.legal(3)!.canRaise, true); assert.equal(g.legal(3)!.minTo, 290);
});

test('side pots go to the right people and the odd chip goes left of the button', () => {
  const cardAt = rigged(3, 0, ['As Ad', 'Ks Kd', '7c 2d'], '3h 4h 8s 9c Jd');
  const h = hand([100, 500, 900], { cardAt });
  h.act(0, { kind: 'raise', to: 100 }); h.act(1, { kind: 'raise', to: 500 }); h.act(2, { kind: 'call' }); assert.ok(h.runout); runOut(h);
  const r = h.settle(); assert.deepEqual(r.map((p) => [p.amount, p.winners]), [[800, [{ seat: 1, amount: 800 }]], [300, [{ seat: 0, amount: 300 }]]]);
  const t = hand([1000, 1000, 1000], { cardAt: rigged(3, 0, ['As Kd', '2c 3d', 'Ad Kh'], 'Qh Jh 8s 9c 4d'), sb: 5, bb: 20 });
  t.act(0, { kind: 'call' }); t.act(1, { kind: 'fold' }); t.act(2, { kind: 'check' }); t.collect(); t.nextStreet();
  while (!t.finished) { while (t.status === 'betting') t.act(t.toAct, { kind: 'check' }); t.collect(); if (!t.finished) t.nextStreet(); }
  assert.deepEqual(t.settle()[0].winners, [{ seat: 2, amount: 23 }, { seat: 0, amount: 22 }]);
});

test('everyone folds: the winner gets the uncalled part back and nothing is shown', () => {
  const h = hand([1000, 1000, 1000]);
  h.act(0, { kind: 'raise', to: 200 }); h.act(1, { kind: 'fold' }); h.act(2, { kind: 'fold' });
  assert.ok(h.finished); assert.deepEqual(h.returnUncalled(), { seat: 0, amount: 180 }); h.collect(); assert.equal(h.settle()[0].hand, null); assert.equal(h.player(0).stack, 1030);
});

test('a beaten hand may be thrown away, but not when someone is all-in', () => {
  const o = { cardAt: rigged(2, 0, ['As Ad', '7c 2d'], '3h 4h 8s 9c Jd') };
  const h = hand([1000, 1000], o); h.act(0, { kind: 'call' }); h.act(1, { kind: 'check' });
  for (let i = 0; i < 3; i++) { h.collect(); h.nextStreet(); if (i === 2) { h.act(1, { kind: 'check' }); h.act(0, { kind: 'raise', to: 50 }); h.act(1, { kind: 'call' }); } else { h.act(1, { kind: 'check' }); h.act(0, { kind: 'check' }); } }
  assert.deepEqual(h.showOrder(), [0, 1]); assert.deepEqual(h.mustShow(), [0]);
  const g = hand([1000, 1000], o); g.act(0, { kind: 'raise', to: 1000 }); g.act(1, { kind: 'call' }); runOut(g); assert.equal(g.mustShow().length, 2);
});

test('a bet stays on the table when its owner leaves, and the last one left cannot lose what they have won', () => {
  const h = hand([5000, 5000, 5000]); h.act(0, { kind: 'raise', to: 1000 }); assert.ok(h.forceFold(0)); assert.equal(h.legal(1)!.call, 990); h.act(1, { kind: 'fold' });
  assert.ok(h.finished); assert.equal(h.returnUncalled(), null); h.collect(); h.settle(); assert.deepEqual(h.players.map((p) => p.stack), [4000, 4990, 6010]);
  assert.equal(h.forceFold(2), false); assert.equal(h.live.length, 1);
});

test('both blinds leave before anybody else has paid: the button gets their chips', () => {
  const h = hand([1000, 1000, 1000]); assert.ok(h.forceFold(1)); assert.ok(h.forceFold(2)); assert.equal(h.status, 'closed'); assert.equal(h.returnUncalled(), null); h.collect();
  assert.deepEqual(h.pots, [{ amount: 30, seats: [0] }]); assert.equal(h.settle().length, 1); assert.deepEqual(h.players.map((p) => p.stack), [1030, 990, 980]);
});

test('nobody pays the small blind and everybody folds: the big blind wins their own chips, so every hand has a winner', () => {
  const h = hand([1000, 1000, 1000], { button: 3, sbSeat: 4 }); assert.equal(h.potTotal, 20); assert.equal(h.toAct, 0); h.act(0, { kind: 'fold' }); h.act(1, { kind: 'fold' });
  assert.equal(h.returnUncalled(), null); h.collect(); assert.deepEqual(h.settle().map((p) => [p.amount, p.winners]), [[20, [{ seat: 2, amount: 20 }]]]); assert.deepEqual(h.players.map((p) => p.stack), [1000, 1000, 1000]);
});

test('the blinds move on as in a casino, also when somebody leaves, joins or takes a break', () => {
  const at = (active: number[], sb: number, bb: number) => nextBlinds(active, { sb, bb }, () => 0), is = (button: number, sb: number, bb: number, wait: number[] = []) => ({ button, sb, bb, wait });
  assert.deepEqual(at([0, 3, 5], 0, 3), is(0, 3, 5)); assert.deepEqual(at([1, 2, 6, 8], 6, 8), is(6, 8, 1));
  // The small blind left: the button lies at the empty place. The big blind left: nobody pays the small blind.
  assert.deepEqual(at([3, 5, 7], 0, 3), is(0, 3, 5)); assert.deepEqual(at([0, 5, 7], 0, 3), is(0, 3, 5));
  // Two players: the button pays the small blind. Three become two: the big blind still moves on.
  assert.deepEqual(at([0, 5], 0, 5), is(5, 5, 0)); assert.deepEqual(at([0, 3], 0, 3), is(3, 3, 0)); assert.deepEqual(at([3, 6], 0, 3), is(3, 3, 6)); assert.deepEqual(at([0, 6], 0, 3), is(0, 0, 6));
  // Two become three, on either side.
  assert.deepEqual(at([0, 3, 6], 0, 3), is(0, 3, 6)); assert.deepEqual(at([0, 1, 3], 0, 3), is(1, 3, 0));
  // Between the button and the small blind you wait one hand, but not at a small table.
  assert.deepEqual(at([0, 1, 3, 6], 0, 3), is(0, 3, 6, [1])); assert.deepEqual(at([1, 3, 6], 0, 3), is(0, 3, 6)); assert.deepEqual(at([7, 8, 0, 2, 5].sort(), 7, 0), is(7, 0, 2, [8]));
  // The first hand is drawn by lot.
  assert.deepEqual([0, 1, 2].map((i) => nextBlinds([1, 4, 6], null, () => i)), [is(4, 6, 1), is(6, 1, 4), is(1, 4, 6)]); assert.deepEqual([0, 1].map((i) => nextBlinds([1, 4], null, () => i)), [is(4, 4, 1), is(1, 1, 4)]);
});

test('200,000 hands with people coming, going and taking breaks: every blind is paid in turn', () => {
  const here = new Set([0, 3, 6]); let last: { sb: number; bb: number } | null = null, ring = false, button = -1, waited: number[] = [], dead = 0, waits = 0;
  for (let t = 0; t < 200_000; t++) {
    for (let k = rnd(4) ? 0 : 1 + rnd(3); k > 0; k--) { const s = rnd(9); if (!here.delete(s)) here.add(s); }
    const active = [...here].sort((a, b) => a - b); if (active.length < 2) continue;
    const b = nextBlinds(active, last, rnd), play = active.filter((s) => !b.wait.includes(s)), say: string = JSON.stringify([active, last, b]), between = (s: number, x: number, y: number) => s !== x && s !== y && (s - x + 9) % 9 < (y - x + 9) % 9;
    assert.ok(play.length >= 2 && play.includes(b.bb), say);
    if (last) {
      // The big blind goes to the next one in line, and whoever had it pays the small blind now, if they are still here.
      assert.equal(b.bb, dealSeats(active, last.bb)[0], say); assert.notEqual(b.bb, last.bb, say); if (play.includes(last.bb)) assert.equal(b.sb, last.bb, say);
    }
    if (play.length === 2) { assert.equal(b.button, b.sb, say); assert.ok(play.includes(b.sb), say); }
    else { assert.equal(new Set([b.button, b.sb, b.bb]).size, 3, say); if (last) assert.equal(b.sb, last.bb, say); if (ring) assert.notEqual(b.button, button, say); if (!play.includes(b.sb) || !play.includes(b.button)) dead++; }
    // Nobody waits twice in a row, nobody waits at a small table, and only people between the button and the small blind wait.
    for (const s of b.wait) { waits++; assert.ok(!waited.includes(s), say); assert.ok(play.length > 2 && between(s, b.button, b.sb), say); }
    if (b.wait.length === 0 && play.length > 5) assert.ok(play.filter((s) => between(s, b.button, b.sb)).length < 1, say);
    last = { sb: b.sb, bb: b.bb }; button = b.button; ring = play.length > 2; waited = b.wait;
  }
  assert.ok(dead > 1000 && waits > 1000, `${dead} ${waits}`);
});

test('60,000 random hands: chips never appear or vanish, and every hand ends', () => {
  for (let t = 0; t < 60000; t++) {
    const n = 2 + rnd(8), stacks = Array.from({ length: n }, () => 1 + rnd(rnd(3) ? 2000 : 60)), sum = stacks.reduce((a, b) => a + b);
    const h = hand(stacks, rnd(5) ? {} : rnd(2) ? { owes: [n - 1] } : { sbSeat: 9 }), quit = rnd(8) ? 60 : 3; let steps = 0;
    const total = () => h.players.reduce((a, p) => a + p.stack + p.total, 0);
    for (;;) {
      while (h.status === 'betting') {
        assert.ok(++steps < 600); const seat = h.toAct, l = h.legal(seat)!; assert.ok(l.call >= 0 && l.minTo <= l.maxTo);
        if (rnd(quit) === 0) { h.forceFold(h.players[rnd(n)].seat); continue; }
        const x = rnd(10);
        if (l.canRaise && x < 3) h.act(seat, { kind: 'raise', to: x === 0 ? l.maxTo : l.minTo + rnd(l.maxTo - l.minTo + 1) });
        else if (l.canCheck) h.act(seat, { kind: 'check' }); else h.act(seat, { kind: x < 5 ? 'fold' : 'call' });
        assert.equal(total(), sum);
      }
      const back = h.returnUncalled(); if (back) assert.equal(h.player(back.seat).folded, false); h.collect(); assert.equal(h.pots.reduce((a, p) => a + p.amount, 0), h.potTotal);
      if (h.finished) break; h.nextStreet();
    }
    const cards = [...h.players.flatMap((p) => p.cards), ...h.board]; assert.equal(new Set(cards).size, cards.length);
    const shown = h.live.length > 1 ? h.mustShow() : [];
    const paid = h.settle(); assert.ok(paid.length > 0, 'there is always a winner');
    for (const r of paid) for (const w of r.winners) { assert.ok(w.amount > 0); if (r.hand) assert.ok(shown.includes(w.seat)); }
    assert.equal(h.players.reduce((a, p) => a + p.stack, 0), sum); assert.ok(h.players.every((p) => p.stack >= 0));
  }
});

test('the kicker is named only when it decided the hand', async () => {
  const { describeOver, score } = await import('../shared/evaluate.ts');
  const c = (s: string) => s.split(' ').map((x) => '23456789TJQKA'.indexOf(x[0]) + 13 * 'shdc'.indexOf(x[1]));
  const v = (own: string, board: string) => score(c(`${own} ${board}`));
  const b = 'Qd 8h 8c Qs 4c';
  assert.equal(describeOver(v('6s As', b), [v('9h 2s', b)]), 'Two pair, queens and eights, ace kicker');
  assert.equal(describeOver(v('6s As', b), [v('3h 3s', b)]), 'Two pair, queens and eights, ace kicker');
  assert.equal(describeOver(v('6s As', b), [v('Td Ad', b)]), 'Two pair, queens and eights');
  assert.equal(describeOver(v('Ah Kh', 'As 7d 6c 3h 2d'), [v('Ac Qh', 'As 7d 6c 3h 2d'), v('9c 9d', 'As 7d 6c 3h 2d')]), 'Pair of aces, king kicker');
  assert.equal(describeOver(v('Ah Kh', '9h 7h 6h 3s 2d'), [v('Qs Ad', '9h 7h 6h 3s 2d')]), 'Flush, ace high');
  assert.equal(describeOver(v('As Kh', '9h 7d 6h 3s 2d'), [v('Ac Jd', '9h 7d 6h 3s 2d')]), 'High card, ace, then king');
});
