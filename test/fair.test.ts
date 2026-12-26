import test from 'node:test';
import assert from 'node:assert/strict';
import { secureShuffle, lockDeck, mixOrder, checkProof, newSeed, seedHash } from '../shared/fair.ts';
import { newKeys, sharedKey, seal, unseal, proveKey } from '../shared/seal.ts';

/** chi-square of a 52x52 table; about 2601 is expected, 2601 +- 5 * 72 is still fine */
const chi = (order: () => number[], rounds: number) => {
  const n = new Float64Array(52 * 52);
  for (let t = 0; t < rounds; t++) order().forEach((c, i) => n[i * 52 + c]++);
  const e = rounds / 52; return n.reduce((a, x) => a + (x - e) ** 2 / e, 0);
};
test('the shuffle puts every card everywhere equally often', () => { const x = chi(secureShuffle, 150000); assert.ok(x > 2240 && x < 2960, `chi ${x}`); });
test('so does the second shuffle made from the players\' seeds', () => { let i = 0; const x = chi(() => mixOrder('t', [{ from: 'a', seed: String(i++) }]), 60000); assert.ok(x > 2240 && x < 2960, `chi ${x}`); });
test('neighbouring cards do not stick together', () => {
  let n = 0; const R = 100000; for (let t = 0; t < R; t++) { const d = secureShuffle(); for (let i = 0; i < 51; i++) if (d[i + 1] === d[i] + 1) n++; }
  assert.ok(Math.abs(n / R - 51 / 52) < .02, String(n / R));
});
test('every real card proves itself and no other card can', () => {
  const deck = secureShuffle(), { leaves, salts } = lockDeck('R#1', deck), seeds = [{ from: 'x', seed: newSeed() }, { from: 'y', seed: newSeed() }];
  const order = mixOrder('R#1', seeds), lock = { hand: 'R#1', leaves }; assert.deepEqual(mixOrder('R#1', [...seeds].reverse()), order);
  for (let i = 0; i < 52; i++) {
    const c = deck[order[i]], s = salts[order[i]]; assert.ok(checkProof(lock, order, [i, c, s]));
    assert.ok(!checkProof(lock, order, [i, (c + 1) % 52, s])); assert.ok(!checkProof({ ...lock, hand: 'R#2' }, order, [i, c, s]));
  }
  assert.notDeepEqual(mixOrder('R#1', [seeds[0], { from: 'y', seed: newSeed() }]), order); assert.notEqual(seedHash('a'), seedHash('b'));
});
test('sealed cards open only with the right key', () => {
  const a = newKeys(), b = newKeys(), srv = newKeys(), k = sharedKey(srv.secret, a.pub, 'n');
  assert.deepEqual(unseal(sharedKey(a.secret, srv.pub, 'n'), seal(k, [1, 2])), [1, 2]);
  assert.equal(unseal(sharedKey(b.secret, srv.pub, 'n'), seal(k, [1, 2])), null); assert.notEqual(proveKey(k), proveKey(sharedKey(b.secret, srv.pub, 'n')));
});
