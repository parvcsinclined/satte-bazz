// What if somebody rewrites the program on the laptop to deal themselves better cards? The other players' devices run the
// normal page. Every trick here has to make them raise the alarm, and honest trouble must never do so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.ts';
import { lockDeck, mixOrder, newSeed, secureShuffle, seedHash, type Lock } from '../shared/fair.ts';
import { boot, rich, sleep, start, table, until, type Player } from './players.ts';

/** The tests reach into the private parts of a table, as somebody with an editor could. */
type Rigged = any;
const honest = Room.prototype as Rigged;
/** Changes what is sent to everybody. Return null to keep it back. */
const onTheWay = (r: Rigged, f: (event: string, data: any) => unknown) => { r.all = function (this: Rigged, event: string, data: unknown) { const d = f(event, data); if (d !== null) honest.all.call(this, event, d); }; };
/** Afterwards the cards of the running hand are what the deck now says. */
const dealAgain = (r: Rigged) => { for (const p of r.hand.players) p.cards = r.hand.cardIndex(p.seat).map((i: number) => r.deck[r.order[i]]); };

const tricks: [string, RegExp, (r: Rigged) => void][] = [
  ['swaps the deck and locks it a second time', /swapped after it was locked/, (r) => { r.deal = function (this: Rigged) {
    honest.deal.call(this); this.deck = secureShuffle(); dealAgain(this);
    const { leaves, salts } = lockDeck(this.lock.hand, this.deck); this.salts = salts; this.lock = { ...this.lock, leaves }; this.all('lock', this.lock);
  }; }],
  ['swaps a card without locking again', /does not match the locked deck/, (r) => { r.deal = function (this: Rigged) { honest.deal.call(this); this.deck = secureShuffle(); dealAgain(this); }; }],
  ['never tells how the deck was mixed', /without a complete shuffle/, (r) => onTheWay(r, (e, d) => (e === 'mix' ? null : d))],
  ['never locks a deck at all', /without a complete shuffle/, (r) => onTheWay(r, (e, d) => (e === 'mix' || e === 'lock' ? null : d))],
  ['invents the numbers of the other devices', /left out of the shuffle/, (r) => onTheWay(r, (e, d: Lock) => {
    if (e !== 'lock') return d;
    const fake = ['P0', 'P1', 'P2'].map((name, i) => ({ from: `x${i}`, name, seed: newSeed() }));
    r.waitingFor.clear(); r.seeds = fake; return (r.lock = { ...d, commits: fake.map((s) => ({ from: s.from, name: s.name, hash: seedHash(s.seed) })) });
  })],
  ['ignores a number that arrived in time', /left out of the shuffle/, (r) => { r.deal = function (this: Rigged) { this.seeds = this.seeds.filter((s: { name: string }) => s.name === 'P0'); honest.deal.call(this); }; }],
  ['uses its own fingerprint in the name of another device', /swapped on the way/, (r) => onTheWay(r, (e, d: Lock) => (e === 'lock' ? (r.lock = { ...d, commits: d.commits.map((c) => ({ ...c, hash: seedHash('mine') })) }) : d))],
  ['changes a number after the lock', /changed after the deck was locked/, (r) => { r.deal = function (this: Rigged) { this.seeds = this.seeds.map((s: { name: string; seed: string }) => (s.name === 'P0' ? { ...s, seed: newSeed() } : s)); honest.deal.call(this); }; }],
  ['counts one number several times until the order suits', /counted twice/, (r) => { r.deal = function (this: Rigged) { this.seeds = [...this.seeds, this.seeds[0]]; honest.deal.call(this); }; }],
  ['throws locked decks away until one suits', /thrown away and shuffled again/, (r) => { let n = 0; r.deal = function (this: Rigged) { if (++n % 3) return this.nextHand(); honest.deal.call(this); }; }],
  ['gives a seat the best place in the deck', /wrong place/, (r) => { r.deal = function (this: Rigged) {
    honest.deal.call(this); const h = this.hand, at = h.cardIndex.bind(h); h.cardIndex = (seat: number) => at(h.players[(h.players.findIndex((p: { seat: number }) => p.seat === seat) + 1) % h.players.length].seat); dealAgain(this);
  }; }],
  ['lets two players change places once the order is known', /wrong place/, (r) => { r.viewFor = function (this: Rigged, ...a: unknown[]) {
    const v = honest.viewFor.apply(this, a), [x, y] = v.seats; if (v.hand && x && y) { [x.id, y.id] = [y.id, x.id]; [x.name, y.name] = [y.name, x.name]; } return v;
  }; }],
  ['picks the cards in the middle from other places', /wrong place/, (r) => { r.deal = function (this: Rigged) { honest.deal.call(this); this.hand.boardIndex = (i: number) => 51 - i; }; }],
  ['locks a deck with the same cards twice', /in the deck twice/, (r) => { r.nextHand = function (this: Rigged) {
    onTheWay(this, (e, d: Lock) => { if (e !== 'lock') return d; this.deck = this.deck.map((c: number) => c % 13); const { leaves, salts } = lockDeck(d.hand, this.deck); this.salts = salts; return (this.lock = { ...d, leaves }); });
    honest.nextHand.call(this);
  }; }],
];
for (const [what, alarm, rig] of tricks) test(`everybody is warned when the laptop ${what}`, async () => {
  const srv = await boot(.01), { ps, room } = await table(srv, 3), others = ps.slice(1); ps.forEach(rich); rig(room); await start(ps[0]);
  await until(() => others.every((p) => (p.fair?.alarms ?? 0) > 0), 'alarm on both devices', 15000);
  for (const p of others) assert.match(p.problems[0], alarm); ps.forEach((p) => p.net.close()); await srv.close();
});

test('silent extra devices of a player are shown to everybody, even when another device of that player did help', async () => {
  const srv = await boot(.01), { ps, room } = await table(srv, 3); ps.forEach(rich); const host = room.people.get(ps[0].net.id), next = room.nextHand;
  for (let i = 0; i < 4; i++) host.conns.add({ id: `tab${i}`, key: new Uint8Array(32), send: () => {}, commit: seedHash(`tab${i}`) });
  room.nextHand = function (this: Rigged) { next.call(this); setTimeout(() => { for (let i = 0; i < 4; i++) this.waitingFor.delete(`tab${i}`); this.allAnswered(); }, 20); }; await start(ps[0]);
  await until(() => ps[1].fair?.mixers.length === 3, 'a shuffle'); assert.deepEqual(ps[1].fair!.silent, ['P0', 'P0', 'P0', 'P0']); assert.equal(ps[1].fair!.problem, null); ps.forEach((p) => p.net.close()); await srv.close();
});

test('a connection that breaks between the lock and the cards is counted, because a cheater could use that to get rid of a deck', async () => {
  const srv = await boot(.3), { ps, room } = await table(srv, 3); ps.forEach(rich); await start(ps[0]); const [, b] = ps;
  for (let n = 1; n <= 2; n++) { const seen = b.fairs.size; await until(() => room.phase === 'shuffle' && b.raw.at(-1)!.startsWith('["view"') && b.view!.phase === 'shuffle', 'a shuffle'); b.net.socket.io.engine.close(); await until(() => b.fairs.size > seen + 1 && b.fair!.cuts === n, 'counted'); }
  assert.deepEqual(b.problems, []); ps.forEach((p) => p.net.close()); await srv.close();
});

const quiet = (ps: Player[]) => { for (const p of ps) { assert.deepEqual(p.problems, [], p.name); assert.equal(p.fair?.alarms ?? 0, 0); } };
test('sleeping phones, broken connections and people who leave in the middle of the shuffle are no reason for an alarm', async () => {
  const srv = await boot(.02), { ps, room, code } = await table(srv, 4, { turn: 1 }); ps.forEach(rich); const [a, b, c, d] = ps; await start(a);
  await until(() => (a.view?.last?.no ?? 0) >= 2, 'two hands');
  // b's phone sleeps through at least two shuffles, and answers all of them when it wakes up
  const no = room.handNo, wake = b.nap(); const t = setInterval(() => { for (const p of room.people.values()) if (p.name === 'P1') { p.bank = 0; p.out = false; p.timeouts = 0; p.stack = Math.max(p.stack, 500); } }, 5);
  await until(() => room.handNo >= no + 3, 'hands without b', 30000); clearInterval(t); wake(); const before = b.fair!.helped;
  await until(() => b.fair!.helped >= before + 2, 'b helps again'); assert.ok(b.fair!.dealt > b.fair!.helped); assert.ok([...a.fairs.values()].some((f) => f.silent.includes('P1')));
  // c's connection breaks again and again, at any moment
  for (let i = 0; i < 6; i++) { c.net.socket.io.engine.close(); await sleep(450 + i * 70); await until(() => c.net.socket.connected, 'c is back'); }
  // d gets up while the deck is being shuffled: the locked deck is dealt anyway, and d folds
  const seat = d.view!.me.seat, nextHand = room.nextHand; let locked: string[] = [];
  room.nextHand = function (this: Rigged) { nextHand.call(this); if (this.phase === 'shuffle' && !locked.length && this.lock.players.includes(d.net.id)) { locked = this.lock.players; d.auto = false; void d.net.cmd({ c: 'stand' }); this.waitingFor.set('slow', {}); } };
  await until(() => locked.length && a.view!.last!.players.some((p) => p.seat === seat && p.foldedOn === 'preflop') && !a.view!.seats.some((s) => s.seat === seat), 'd has left');
  await sleep(300); quiet(ps);
  // a new device that joins while a hand is running can check that hand too
  const e = new (d.constructor as typeof Player)(srv, 'P9'); assert.ok((await e.net.join(code, 'P9', 3)).ok); await until(() => (e.fair?.checked ?? 0) > 0, 'e checks'); quiet([...ps, e]); [...ps, e].forEach((p) => p.net.close()); await srv.close();
});

test('the locked places are the places the cards are dealt to, at every table size', async () => {
  for (const n of [2, 3, 6, 9]) {
    const srv = await boot(.01), { ps, room } = await table(srv, n); ps.forEach(rich); await start(ps[0]); await until(() => (ps[0].view?.last?.no ?? 0) >= 12, 'twelve hands', 40000); ps.forEach((p) => { p.auto = false; }); quiet(ps);
    await until(() => room.hand && room.lock, 'a hand'); assert.deepEqual(room.lock.players, room.hand.dealOrder().map((p: { seat: number }) => room.inHand.get(p.seat).id)); assert.deepEqual(room.order, mixOrder(room.lock.hand, room.seeds)); ps.forEach((p) => p.net.close()); await srv.close();
  }
});
