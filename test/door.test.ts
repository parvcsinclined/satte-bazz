// The door and the admin: who comes in, who gets chips, who may change the table, and who decides while the admin is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { Command, HostCommand } from '../shared/protocol.ts';
import { VOICE_BLOCK, VoiceCoder } from '../shared/voice.ts';
import { from } from '../server/index.ts';
import { Player, boot, sleep, start, table, until } from './players.ts';

const quiet = (...ps: Player[]) => ps.forEach((p) => { p.auto = p.yes = false; });
const said = (p: Player, text: RegExp) => p.chat.some((m) => m.kind === 'sys' && text.test(m.text));
const host = (p: Player, cmd: HostCommand) => p.net.cmd({ c: 'host', cmd });
const why = (r: { ok: boolean; error?: string }) => { assert.equal(r.ok, false); return r.error ?? ''; };
const stack = (p: Player) => p.view!.seats.find((s) => s.id === p.net.id)?.stack;
const bought = (p: Player) => p.view!.people.find((q) => q.id === p.net.id)!.bought;
/** Only checks and calls, so nobody loses everything and the hands go on. */
const calm = (p: Player) => { p.auto = false; p.onView = (v) => { const l = v.me.legal; if (!l || !v.hand || p.busy === v.hand.step) return; p.busy = v.hand.step; void p.net.cmd({ c: 'act', hand: v.hand.no, step: v.hand.step, kind: l.canCheck ? 'check' : 'call' }); }; };
/** The connection of this player breaks, `seconds` ago. */
const lose = async (room: any, p: Player, seconds = 0) => {
  p.net.close(); const who = () => room.people.get(p.net.id) ?? room.door.get(p.net.id); await until(() => !who()?.conns.size, `${p.name} is offline`);
  if (who()) who().offSince -= seconds * 1000; room.tick();
};
/** The same device again. */
const again = async (srv: Parameters<typeof table>[0], p: Player, code: string, how = {}) => { const q = new Player(srv, p.name, p.keys); quiet(q); const r = await q.net.join(code, p.name, 1, how); assert.ok(r.ok, JSON.stringify(r)); return q; };

test('whoever has the link waits outside: no cards, no chat, no voices and no seat before the admin says yes', async () => {
  const srv = await boot(.02), { ps: [a, b], code } = await table(srv, 2); a.yes = false; [a, b].forEach(calm); await start(a);
  const c = new Player(srv, 'Cid'), heard: string[] = [], packet = new VoiceCoder().encode(new Float32Array(VOICE_BLOCK).fill(.1), false); for (const [n, p] of [['a', a], ['b', b], ['c', c]] as const) p.net.onVoice = () => heard.push(n);
  const look = await c.net.peek(code); assert.ok(look.ok); assert.deepEqual([look.admin, look.here, look.known, look.full], ['P0', true, false, false]);
  const r = await c.net.join(code, 'Cid', 3, { play: true }); assert.ok(r.ok && r.outside); await until(() => c.door, 'waits'); assert.deepEqual(c.door, { code, table: 'Test', admin: 'P0', here: true, wish: 'play', was: null, soon: false, mac: true, moved: false });
  // Outside nothing works, and nobody inside notices more than the question.
  const ask = { id: c.net.id, wish: 'play' as const };
  for (const m of [{ c: 'sit' }, { c: 'topup' }, { c: 'chat', text: 'hi' }, { c: 'react', i: 0 }, { c: 'history' }, { c: 'room', key: 'tube' }, { c: 'out', on: false }, { c: 'show', which: 2 }, { c: 'host', cmd: { do: 'admit', id: ask.id, n: 1, gets: 2000, ok: true } }] as Command[]) assert.equal(why(await c.net.cmd(m)), 'Join the table first', m.c);
  c.net.voice(packet); assert.ok((await b.net.cmd({ c: 'chat', text: 'only for us' })).ok); a.net.voice(packet); await until(() => heard.includes('b') && (a.view?.last?.no ?? 0) >= 4, 'four hands'); assert.deepEqual(heard, ['b']);
  assert.deepEqual([...new Set(c.raw.map((x) => JSON.parse(x)[0]))].filter((e) => e !== 'info').sort(), ['door', 'hello']); assert.equal(c.raw.filter((x) => x.startsWith('["door"')).length, 1, 'told once, not with every card'); assert.ok(!c.raw.join().includes('only for us'));
  assert.ok(![...a.view!.people, ...b.view!.people].some((p) => p.id === c.net.id)); assert.ok(room(srv, code).order.every((i: number) => i >= 0));
  // Only the admin sees the question and can answer it.
  assert.equal(b.view!.asks.length, 0); assert.equal(why(await b.answer(ask)), 'Only the admin can do that'); const [q] = a.view!.asks; assert.deepEqual([q.id, q.name, q.wish, q.has, q.gets, q.was], [c.net.id, 'Cid', 'play', 0, 2000, null]);
  // An answer to something else does not count: the question may have changed while the finger was on its way.
  assert.ok((await a.answer({ id: c.net.id, wish: 'chips' })).ok); await sleep(40); assert.equal(c.view, null);
  assert.ok((await a.answer(ask)).ok); await until(() => c.seat >= 0, 'sits'); assert.equal(bought(c), 2000); assert.ok(c.chat.some((m) => m.text === 'only for us'), 'reads on from here'); await until(() => c.cards, 'plays'); assert.deepEqual(c.problems, []);
  [a, b, c].forEach((p) => p.net.close()); await srv.close();
});
const room = (srv: Parameters<typeof table>[0], code: string) => srv.rooms.get(code) as any;

test('after a no nobody can ask again at once, and strangers wait longer every time', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const c = new Player(srv, 'P1', undefined, true); quiet(c);
  const knock = async () => { c.out = null; const r = await c.net.join(code, 'P1', 1, { play: true }); assert.ok(r.ok, JSON.stringify(r)); await until(() => a.view!.asks.length === 1, 'asked'); }, refuse = async () => { assert.ok((await a.answer({ id: c.net.id, wish: 'play' }, false)).ok); await until(() => c.out, 'told'); assert.equal(c.out, 'P0 did not let you in.'); await until(() => !a.view!.asks.length, 'answered'); };
  await knock(); assert.equal(a.view!.asks[0].name, 'P1 2', 'a name inside is never taken away'); assert.equal(b.view!.seats.find((s) => s.id === b.net.id)!.name, 'P1'); await refuse();
  assert.match(why(await c.net.join(code, 'P1', 1, { play: true })), /^P0 said no\. You can ask again in (30|29|28) seconds$/); assert.equal(room.door.size, 0); room.refused.get(c.net.id).until = 0; await knock(); await refuse(); assert.match(why(await c.net.join(code, 'P1', 1)), /again in 2 minutes$/);
  // Whoever is removed stays out until the admin changes their mind.
  assert.ok((await host(a, { do: 'kick', id: b.net.id })).ok); await until(() => b.out, 'removed'); assert.equal(b.out, 'The admin removed you from the table.'); assert.equal(why(await b.net.join(code, 'P1', 1, { play: true })), 'The admin removed you from this table');
  // A crowd in front of the door does not get into the way of those inside.
  const conns = Array.from({ length: 31 }, (_, i) => ({ id: `x${i}`, key: new Uint8Array(32), send: () => {}, commit: null, from: `far 198.51.100.${i}` })), conn = (i: number) => conns[i]; for (let i = 0; i < 30; i++) assert.equal(room.join(conn(i), `stranger${i}`, `S${i}`, 0, { play: true }), true); assert.throws(() => room.join(conn(30), 'stranger30', 'S', 0, {}), /Too many people are asking/);
  await until(() => a.view!.asks.length === 30, 'all are listed'); assert.ok((await a.net.cmd({ c: 'chat', text: 'hi' })).ok);
  // Knocking all the time does not make the laptop send the whole table to everybody all the time.
  const news = () => a.raw.filter((x) => x.startsWith('["view"')).length, before = news(); for (let i = 0; i < 300; i++) { room.join(conn(i % 30), `stranger${i % 30}`, `S${i}`, 0, { play: i % 3 > 0 }); if (i % 10 === 9) await sleep(5); } await sleep(260); assert.ok(news() - before < 9, String(news() - before)); assert.equal(a.view!.asks.length, 30);
  // Whoever is gone makes room for a friend who is really there. One address alone never gets further than ten.
  room.drop(conn(7), 'stranger7'); assert.equal(room.join(conn(30), 'friend', 'Friend', 0, { play: true }), true); assert.ok(!room.door.has('stranger7') && room.door.has('friend') && room.door.size === 30);
  for (let i = 0; i < 20; i++) room.drop(conn(i), `stranger${i}`, true); assert.equal(room.door.size, 11); const same = (i: number) => ({ ...conn(0), id: `y${i}`, from: 'far 192.0.2.1' }); for (let i = 0; i < 10; i++) room.join(same(i), `one${i}`, 'One', 0, {}); assert.throws(() => room.join(same(10), 'one10', 'One', 0, {}), /Too many people are asking/); assert.equal(room.join({ ...conn(1), id: 'z', from: 'far 192.0.2.2' }, 'two', 'Two', 0, {}), true, 'somebody else still gets through');
  [a, b, c].forEach((p) => p.net.close()); await srv.close();
});

test('a seat and more chips need a yes every time, for everybody but the admin', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const ask = (wish: 'play' | 'chips', ok = true) => a.answer({ id: b.net.id, wish }, ok), asked = () => until(() => a.view!.asks.length === 1, 'asked');
  // Up and down again is no way to new chips, neither is opening the page once more.
  assert.ok((await b.net.cmd({ c: 'stand' })).ok); await until(() => b.seat < 0, 'up'); assert.ok((await b.net.cmd({ c: 'sit' })).ok); await until(() => b.view!.me.asking === 'play', 'asks'); assert.ok((await b.net.join(code, 'P1', 1, { play: true })).ok); await sleep(40); assert.equal(b.seat, -1); assert.equal(bought(b), 2000);
  assert.ok((await ask('play')).ok); await until(() => b.seat >= 0, 'down'); assert.equal(bought(b), 4000); assert.equal(b.view!.me.asking, null);
  // More chips: exactly up to a full stack, and only after the yes.
  assert.ok((await host(a, { do: 'chips', id: b.net.id, stack: 500 })).ok); assert.ok((await b.net.cmd({ c: 'topup' })).ok); await asked(); const [q] = a.view!.asks; assert.deepEqual([q.wish, q.has, q.gets], ['chips', 500, 1500]); assert.equal(stack(b), 500); assert.equal(why(await b.answer(q)), 'Only the admin can do that');
  assert.ok((await b.net.cmd({ c: 'cancel' })).ok); await until(() => !a.view!.asks.length, 'taken back'); assert.ok((await ask('chips')).ok); await sleep(40); assert.equal(stack(b), 500, 'an answer that comes too late');
  assert.ok((await b.net.cmd({ c: 'topup' })).ok); await asked(); assert.ok((await ask('chips', false)).ok); await until(() => b.notes.length, 'told'); assert.equal(b.notes[0], 'P0 said no to more chips'); await until(() => b.view!.me.asking === null, 'the question is over'); assert.match(why(await b.net.cmd({ c: 'topup' })), /You can ask again in/);
  room.refused.clear(); assert.ok((await b.net.cmd({ c: 'topup' })).ok); await asked(); assert.ok((await ask('chips')).ok); await until(() => stack(b) === 2000, 'chips'); assert.ok(said(b, /^P1 bought 1,500 more$/));
  // The admin asks nobody.
  assert.ok((await host(a, { do: 'chips', id: a.net.id, stack: 100 })).ok); assert.ok((await a.net.cmd({ c: 'topup' })).ok); await until(() => stack(a) === 2000, 'own chips'); assert.ok((await a.net.cmd({ c: 'stand' })).ok); await until(() => a.seat < 0, 'up'); assert.ok((await a.net.cmd({ c: 'sit' })).ok); await until(() => a.seat >= 0, 'down');
  [a, b].forEach((p) => p.net.close()); await srv.close();
});

test('only the admin changes the table, and everybody can read what was changed', async () => {
  const srv = await boot(), { ps: [a, b], room } = await table(srv, 2); quiet(a, b); const now = () => JSON.stringify([room.settings, room.paused, room.started, room.host, room.owner, [...room.standIns], [...room.people.values()].map((p) => [p.id, p.stack, p.kicked])]), before = now(), me = b.net.id;
  const all: HostCommand[] = [{ do: 'start' }, { do: 'pause', on: true }, { do: 'bot' }, { do: 'kick', id: a.net.id }, { do: 'pardon', id: me }, { do: 'chips', id: me, stack: 9000 }, { do: 'host', id: me }, { do: 'standin', id: me }, { do: 'admit', id: me, n: 1, gets: 2000, ok: true }, { do: 'settings', settings: { turn: 10 } }];
  for (const cmd of all) assert.equal(why(await host(b, cmd)), 'Only the admin can do that', cmd.do); assert.equal(now(), before);
  assert.ok((await host(a, { do: 'settings', settings: { turn: 45, sb: 25, bb: 50 } })).ok); await until(() => said(b, /^Time to act is 45 seconds now$/) && said(b, /^Blinds are 25\/50 from the next hand$/), 'everybody is told'); assert.equal(b.view!.settings.turn, 45); assert.ok(b.view!.asks.length === 0);
  [a, b].forEach((p) => p.net.close()); await srv.close();
});

test('a question waits while a phone is asleep, a yes counts even then, and nobody waits for ever', async () => {
  const srv = await boot(), { ps: [a], code, room } = await table(srv, 1); quiet(a); const come = async (name: string, how = {}) => { const p = new Player(srv, name); quiet(p); const r = await p.net.join(code, name, 1, how); assert.ok(r.ok && r.outside); await until(() => a.view!.asks.some((q) => q.id === p.net.id), 'asked'); return p; };
  const c = await come('Cid', { play: true }); await lose(room, c, 60); assert.equal(a.view!.asks.length, 1); assert.ok((await a.answer({ id: c.net.id, wish: 'play' })).ok); await until(() => a.view!.seats.some((s) => s.name === 'Cid' && !s.online), 'has a seat already');
  const c2 = await again(srv, c, code); await until(() => c2.seat >= 0, 'comes back to it'); assert.equal(a.view!.asks.length, 0);
  // Only watching: does not appear before the page is open again, and then without a second question.
  const d = await come('Dev'); await lose(room, d); assert.ok((await a.answer({ id: d.net.id, wish: 'watch' })).ok); await until(() => !a.view!.asks.length, 'answered'); assert.ok(!a.view!.people.some((p) => p.name === 'Dev')); const d2 = await again(srv, d, code); await until(() => d2.view, 'watches'); assert.equal(d2.seat, -1);
  // Whoever has left does not come back into the list by a no.
  assert.ok((await d2.net.cmd({ c: 'sit' })).ok); await until(() => a.view!.asks.length === 1, 'asks for a seat'); await lose(room, d2, 5); assert.ok((await a.answer({ id: d.net.id, wish: 'play' }, false)).ok); await until(() => !room.people.has(d.net.id), 'forgotten');
  const e = await come('Eli', { play: true }); await lose(room, e, 200); await until(() => !a.view!.asks.length, 'the question is over'); assert.equal(room.door.size, 0); const f = await come('Fay', { play: true }); await f.net.leave(); await until(() => !a.view!.asks.length, 'does not want to any more'); assert.equal(room.door.size, 0);
  [a, c2, f].forEach((p) => p.net.close()); await srv.close();
});

test('the admin stays the admin however long the connection is gone, as long as nobody was chosen', async () => {
  const srv = await boot(), { ps: [a, b, c], code, room } = await table(srv, 3); quiet(a, b, c); await lose(room, a, 7200); assert.equal(room.host, a.net.id); await sleep(40);
  for (const p of [b, c]) { assert.equal(p.view!.me.host, false); assert.equal(why(await host(p, { do: 'settings', settings: { turn: 10 } })), 'Only the admin can do that'); }
  const d = new Player(srv, 'Dev', undefined, true); quiet(d); const look = await d.net.peek(code); assert.ok(look.ok && !look.here && !look.lead && look.admin === 'P0'); assert.ok((await d.net.join(code, 'Dev', 1, { play: true })).ok); await until(() => d.door, 'waits'); assert.equal(d.door!.here, false);
  const a2 = await again(srv, a, code); await until(() => a2.view?.me.host && a2.view.asks.length === 1 && d.door!.here, 'is back and sees who is waiting'); [a2, b, c, d].forEach((p) => p.net.close()); await srv.close();
});

test('whoever the admin has chosen takes over when the connection is gone, and gives it back', async () => {
  const srv = await boot(), { ps: [a, b, c], code, room } = await table(srv, 3); quiet(a, b, c); assert.equal(a.view!.standIn, null); assert.ok((await host(a, { do: 'bot' })).ok); await until(() => a.view!.seats.length === 4, 'a bot');
  for (const id of [a.net.id, a.view!.seats.find((s) => s.bot)!.id]) assert.equal(why(await host(a, { do: 'standin', id })), 'That player cannot take over');
  assert.ok((await host(a, { do: 'standin', id: b.net.id })).ok); await until(() => c.view!.standIn === b.net.id && said(c, /^P1 takes over if P0 gets disconnected$/), 'everybody knows');
  await lose(room, a, 20); assert.equal(room.host, a.net.id, 'a short break changes nothing'); room.people.get(a.net.id).offSince -= 12_000; room.tick(); await until(() => b.view!.me.host, 'takes over'); assert.ok(said(c, /^P0 is disconnected\. P1 is the admin until P0 is back$/)); assert.equal(b.notes.at(-1), 'P0 is disconnected. You are the admin until they are back');
  // The job is a real one ...
  const d = new Player(srv, 'Dev', undefined, true); quiet(d); assert.ok((await d.net.join(code, 'Dev', 1, { play: true })).ok); await until(() => b.view!.asks.length === 1, 'asks the new admin'); assert.ok((await b.answer({ id: d.net.id, wish: 'play' })).ok); await until(() => d.seat >= 0, 'let in'); assert.equal(c.view!.me.host, false);
  // ... but not against whoever created the table.
  assert.equal(why(await host(b, { do: 'kick', id: a.net.id })), 'P0 created this table');
  const a2 = await again(srv, a, code); await until(() => a2.view?.me.host && !b.view!.me.host, 'has it back'); assert.ok(said(c, /^P0 is back and is the admin again$/)); assert.equal(why(await host(b, { do: 'bot' })), 'Only the admin can do that'); assert.equal(a2.view!.standIn, b.net.id, 'the choice stays');
  // The chosen one is gone too: nobody else gets the job. The same after "Nobody".
  await lose(room, b, 0); await lose(room, a2, 600); assert.equal(room.host, a.net.id); const a3 = await again(srv, a, code), b2 = await again(srv, b, code); await until(() => a3.view?.me.host, 'back'); assert.ok((await host(a3, { do: 'standin', id: '' })).ok); await until(() => b2.view!.standIn === '', 'nobody'); await lose(room, a3, 600); assert.equal(room.host, a.net.id);
  [b2, c, d].forEach((p) => p.net.close()); await srv.close();
});

test('an admin who stands in can get disconnected too, and everybody gets back what was theirs', async () => {
  const srv = await boot(), { ps: [a, b, c], code, room } = await table(srv, 3); quiet(a, b, c); assert.ok((await host(a, { do: 'standin', id: b.net.id })).ok); await lose(room, a, 40); assert.equal(room.host, b.net.id); await until(() => b.view!.me.host && b.view!.standIn === null, 'has to choose too'); assert.ok((await host(b, { do: 'standin', id: c.net.id })).ok); await lose(room, b, 40); assert.equal(room.host, c.net.id);
  const b2 = await again(srv, b, code); await until(() => b2.view?.me.host, 'the first one to stand in'); const a2 = await again(srv, a, code); await until(() => a2.view?.me.host && !b2.view!.me.host, 'the admin'); assert.deepEqual(room.away, []);
  // Straight to the admin, while both others are gone: whoever returns later is not the admin.
  await lose(room, a2, 40); await lose(room, b2, 40); assert.equal(room.host, c.net.id); const a3 = await again(srv, a, code); await until(() => a3.view?.me.host, 'the admin first'); const b3 = await again(srv, b, code); await until(() => b3.view, 'then the other'); assert.equal(room.host, a.net.id); assert.deepEqual(room.away, []); [a3, b3, c].forEach((p) => p.net.close()); await srv.close();
});

test('an admin who leaves hands the table over, and whoever created it can take it back', async () => {
  const srv = await boot(), { ps: [a, b, c], code, room } = await table(srv, 3); quiet(a, b, c); assert.ok((await host(a, { do: 'bot' })).ok); await until(() => a.view!.seats.some((s) => s.bot), 'a bot'); assert.equal(why(await host(a, { do: 'host', id: a.view!.seats.find((s) => s.bot)!.id })), 'A bot cannot be the admin');
  await lose(room, c); assert.equal(why(await host(a, { do: 'host', id: c.net.id })), 'P2 is offline'); assert.ok((await host(a, { do: 'host', id: b.net.id })).ok); await a.net.leave(); await until(() => b.view!.me.host, 'the new admin'); assert.match(b.notes.at(-1)!, /^You are the admin now/); assert.ok((await host(b, { do: 'settings', settings: { turn: 20 } })).ok); assert.ok(said(b, /^P1 is the admin now$/));
  // Coming back changes nothing by itself. One tap does, and nobody has to say yes.
  assert.ok((await a.net.join(code, 'P0', 0)).ok); await until(() => a.view, 'back'); assert.equal(a.view!.me.host, false); assert.equal(why(await host(a, { do: 'bot' })), 'Only the admin can do that'); assert.equal(a.view!.owner, a.net.id); assert.ok((await host(a, { do: 'host', id: a.net.id })).ok); await until(() => a.view!.me.host && !b.view!.me.host, 'taken back');
  // An admin on loan who disappears without having chosen anybody: then it is the table of whoever created it again, for good.
  assert.ok((await host(a, { do: 'host', id: b.net.id })).ok); await until(() => b.view!.me.host, 'on loan'); await lose(room, b, 40); await until(() => a.view!.me.host, 'the owner again'); assert.ok(said(a, /^P1 is disconnected\. P0 is the admin again$/)); const b2 = await again(srv, b, code); await until(() => b2.view, 'returns'); assert.equal(b2.view!.me.host, false); assert.equal(room.host, a.net.id);
  // Somebody on loan has chosen a stand-in who is offline: the owner is asked before nobody is.
  assert.ok((await host(a, { do: 'host', id: b.net.id })).ok); await until(() => b2.view!.me.host, 'once more'); assert.ok((await host(b2, { do: 'standin', id: c.net.id })).ok); await lose(room, b2, 40); assert.equal(room.host, a.net.id);
  // Without a seat and without a connection the owner is still not forgotten.
  assert.ok((await a.net.cmd({ c: 'stand' })).ok); await until(() => a.seat < 0, 'up'); await lose(room, a, 900); assert.ok(room.people.has(a.net.id)); const a2 = await again(srv, a, code); await until(() => a2.view?.me.host, 'still the admin'); a2.net.close(); await srv.close();
});

test('nobody can take the table away from whoever created it, not even while standing in', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const own = a.net.id, seat = a.seat, far = (name: string) => { const p = new Player(srv, name, undefined, true); quiet(p); return p; }, thief = far('P0'), eve = far('Eve');
  assert.ok((await eve.net.join(code, 'Eve', 1)).ok); await until(() => a.view!.asks.length === 1, 'asked'); assert.ok((await a.answer({ id: eve.net.id, wish: 'watch' })).ok); await until(() => eve.view, 'watches');
  // While the admin is gone nobody could confirm that it is them.
  await lose(room, a); assert.match(why(await thief.net.join(code, 'P0', 0, { was: own })), /^P0 is the admin, so nobody else can confirm this/); assert.match(why(await eve.net.join(code, 'Eve', 1, { was: own })), /^P0 is the admin/); assert.equal(room.host, own);
  // Standing in does not help either.
  const a2 = await again(srv, a, code); await until(() => a2.view, 'back'); assert.ok((await host(a2, { do: 'standin', id: eve.net.id })).ok); await lose(room, a2, 40); await until(() => eve.view!.me.host, 'Eve stands in'); assert.equal(why(await eve.net.join(code, 'Eve', 1, { was: own })), 'P0 created this table. Nobody can take that seat');
  // The admin on loan can confirm a new phone. That gives back seat and chips, but not the table.
  assert.ok((await thief.net.join(code, 'P0', 0, { was: own })).ok); await until(() => eve.view!.asks[0]?.was === 'P0', 'asked'); assert.ok((await eve.answer({ id: thief.net.id, wish: 'back' })).ok); await until(() => thief.seat === seat, 'has the seat'); assert.equal(thief.view!.me.host, false); assert.equal(room.owner, own); assert.equal(thief.notes.at(-1), 'Your seat is back. Eve is still the admin and can make you the admin under Players'); assert.equal(why(await host(thief, { do: 'host', id: thief.net.id })), 'Only the admin can do that');
  const a3 = await again(srv, a, code); await until(() => a3.view?.me.host && !eve.view!.me.host, 'the admin again'); assert.ok((await host(a3, { do: 'kick', id: thief.net.id })).ok); await until(() => thief.out, 'out'); assert.equal(a3.view!.people.reduce((n, p) => n + p.net, 0), 0); [a3, b, eve, thief].forEach((p) => p.net.close()); await srv.close();
});

test('with a lost phone the table can be taken back on the laptop that runs the game, and the phone gets it back from there', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const own = a.net.id, seat = a.seat, mac = new Player(srv, 'P0'), waits = async () => { const r = await mac.net.join(code, 'P0', 0, { was: own }); assert.ok(r.ok && r.outside, JSON.stringify(r)); await until(() => mac.door, 'waits'); }; quiet(mac);
  // Only a moment without a connection: the laptop waits like everybody else, and the phone finds everything as it was.
  assert.ok((await host(a, { do: 'standin', id: b.net.id })).ok); await lose(room, a, 1); await waits(); room.tick(); await sleep(40); assert.equal(mac.view, null); const a2 = await again(srv, a, code); await until(() => a2.view?.me.host && a2.seat === seat && mac.out, 'nothing has changed'); assert.match(mac.out!, /connected on the other device again/);
  // Gone for good, like the one who was chosen: now the page on the laptop opens by itself.
  await lose(room, b, 40); await lose(room, a2, 1); await waits(); assert.equal(mac.door!.mac, true); room.tick(); await sleep(40); assert.equal(mac.view, null, 'not yet'); room.people.get(own).offSince -= 40_000; room.tick(); await until(() => mac.view?.me.host && mac.seat === seat, 'everything is there'); assert.equal(room.owner, mac.net.id); assert.ok(!room.guests.has(own));
  // The choice of the stand-in has moved along.
  const b2 = await again(srv, b, code); await until(() => b2.view, 'back'); await lose(room, mac, 40); assert.equal(room.host, b2.net.id);
  // The phone was not lost after all. The laptop is not used any more, so everything goes back without a question.
  const a3 = await again(srv, a, code); await until(() => a3.view?.me.host && a3.seat === seat && !b2.view!.me.host, 'the first device'); assert.equal(room.owner, own); assert.deepEqual(room.away, []); assert.ok(said(b2, /^P0 is the admin again$/)); assert.equal(a3.view!.standIn, b2.net.id); assert.equal(room.moved.size, 0);
  // Once more, this time with a yes from the stand-in. And the phone comes back while the table is still open on the laptop.
  await lose(room, a3, 40); await until(() => b2.view!.me.host, 'stands in'); const mac2 = new Player(srv, 'P0', mac.keys); quiet(mac2); const r = await mac2.net.join(code, 'P0', 0, { was: own }); assert.ok(r.ok && r.outside); await until(() => b2.view!.asks[0]?.was === 'P0', 'has to ask'); assert.ok((await b2.answer(b2.view!.asks[0])).ok); await until(() => mac2.view?.me.host && mac2.seat === seat, 'again on the laptop'); assert.equal(room.owner, mac2.net.id);
  const a4 = await again(srv, a, code, { play: true }); await until(() => a4.door, 'waits'); assert.equal(a4.door!.moved, true); await lose(room, mac2, 5); await sleep(40); assert.equal(a4.view, null, 'the laptop may only have reloaded the page'); room.people.get(mac2.net.id).offSince -= 40_000; room.tick(); await until(() => a4.view?.me.host && a4.seat === seat, 'opens by itself'); assert.equal(room.owner, own); assert.equal(a4.view!.people.reduce((n, p) => n + p.net, 0), 0); assert.equal(a4.view!.people.length, 2);
  // Such a device is remembered over a restart too.
  room.moved.set('phone', own); const { Room } = await import('../server/room.ts'); const copy = Room.load(JSON.parse(JSON.stringify(room.save()))) as any; assert.equal(copy.mine('phone').id, own); assert.equal(copy.mine('other'), null); [a4, b2].forEach((p) => p.net.close()); await srv.close();
});

test('tables from before these rules belong to whoever came first, and everything survives a restart', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'satte-old-')); let srv = await boot(.02, dir); const { ps: [a, b, c], code } = await table(srv, 3); quiet(a, b, c); assert.ok((await host(a, { do: 'standin', id: b.net.id })).ok); await lose(srv.rooms.get(code), a, 40); [b, c].forEach((p) => p.net.close()); await srv.close();
  const file = path.join(dir, `${code}.json`), s = JSON.parse(readFileSync(file, 'utf8')); assert.deepEqual([s.owner, s.host, s.away, s.standIns, s.guests.length], [a.net.id, b.net.id, [a.net.id], [[a.net.id, b.net.id]], 3]); assert.ok(!('wish' in s.people[0]) && !('conns' in s.people[0]));
  srv = await boot(.02, dir); const b2 = await again(srv, b, code); await until(() => b2.view?.me.host, 'still stands in'); const a2 = await again(srv, a, code); await until(() => a2.view?.me.host && !b2.view!.me.host, 'is back'); [a2, b2].forEach((p) => p.net.close()); await srv.close();
  // The old version knew no owner, and had given the job to somebody else by itself.
  for (const k of ['owner', 'guests', 'standIns', 'away']) delete s[k]; s.host = c.net.id; s.settings.approve = false; writeFileSync(file, JSON.stringify(s)); srv = await boot(.02, dir);
  const c3 = await again(srv, c, code), a3 = await again(srv, a, code); await until(() => a3.view?.me.host && c3.view, 'the first one'); assert.equal(c3.view!.me.host, false); assert.equal(c3.seat >= 0, true, 'comes in without a question'); assert.ok(!('approve' in a3.view!.settings));
  const d = new Player(srv, 'Dev'); quiet(d); const r = await d.net.join(code, 'Dev', 1, { play: true }); assert.ok(r.ok && r.outside); [a3, c3, d].forEach((p) => p.net.close()); await srv.close();
});

/** A player who comes through the link for everyone. */
const far = (srv: Parameters<typeof table>[0], name: string) => { const p = new Player(srv, name, undefined, true); quiet(p); return p; };
const turnOf = (room: any, ...ps: Player[]) => ps.find((p) => p.seat === room.hand.toAct)!;
const act = async (room: any, p: Player, kind: 'raise' | 'call' | 'check' | 'fold', to?: number) => { await until(() => p.view!.me.legal && p.view!.hand!.step === room.step, `${p.name} is asked`); const r = await p.net.cmd({ c: 'act', hand: p.view!.hand!.no, step: p.view!.hand!.step, kind, to }); assert.ok(r.ok, JSON.stringify(r)); };

test('a yes gives exactly what the admin has read: never more chips and never another seat', async () => {
  const srv = await boot(.02), { ps: [a, b, c], code, room } = await table(srv, 3); quiet(a, b, c); assert.ok((await b.net.cmd({ c: 'stand' })).ok); await until(() => b.seat < 0, 'only two play'); await start(a); await until(() => room.phase === 'bet' && c.view?.hand, 'a hand');
  // Short of a few chips because of the blind. Then everything is lost before the yes is paid out.
  const p = room.people.get(c.net.id); assert.ok((await c.net.cmd({ c: 'topup' })).ok); await until(() => a.view!.asks.length === 1, 'asked'); const few = a.view!.asks[0]; assert.ok(few.gets === 10 || few.gets === 20, String(few.gets)); assert.ok((await a.answer(few)).ok); await until(() => c.view!.me.topUp, 'noted'); assert.equal(p.topUp, few.gets);
  room.nextHand = () => {}; await act(room, turnOf(room, a, c), 'raise', 2000); await act(room, turnOf(room, a, c), 'call'); await until(() => room.phase === 'done', 'all-in'); const total = () => room.people.get(a.net.id).stack + p.stack; assert.equal(total(), 4000);
  // Whatever the cards were: put the loss where it hurts, and go on.
  delete room.nextHand; room.people.get(a.net.id).stack = 4000; p.stack = 0; room.paused = true; room.nextHand(); assert.equal(p.stack, 0, 'no new stack without a new question'); assert.equal(p.bought, 2000); assert.equal(p.topUp, 0); await until(() => c.notes.at(-1) === `Those ${few.gets} chips came too late. Ask for a full stack`, 'and is told');
  assert.ok((await c.net.cmd({ c: 'topup' })).ok); await until(() => a.view!.asks[0]?.gets === 2000, 'a new question'); assert.notEqual(a.view!.asks[0].n, few.n); assert.ok((await a.answer(few)).ok); await sleep(40); assert.equal(p.stack, 0, 'the old answer does not count'); assert.ok((await a.answer({ ...a.view!.asks[0], gets: 500 })).ok); await until(() => stack(c) === 500, 'not more than on the screen'); assert.equal(p.bought, 2500);
  // Lost only a part: the few chips still come, and no more.
  p.topUp = 20; p.stack = 1500; room.nextHand(); assert.equal(p.stack, 1520);
  // Somebody asks for one seat, and for a richer one while the finger is on its way.
  assert.ok((await host(a, { do: 'chips', id: c.net.id, stack: 9000 })).ok); await lose(room, b); await lose(room, c); const eve = far(srv, 'Eve'); assert.ok((await eve.net.join(code, 'Eve', 1, { was: b.net.id })).ok); await until(() => a.view!.asks[0]?.was === 'P1', 'asked'); const q = a.view!.asks[0];
  assert.ok((await eve.net.join(code, 'Eve', 1, { was: c.net.id })).ok); assert.ok((await a.answer(q)).ok); await until(() => a.view!.asks[0]?.was === 'P2', 'a new question'); await sleep(40); assert.equal(eve.view, null); assert.ok(a.view!.asks[0].n > q.n); assert.equal(p.stack, 9000); assert.ok(room.people.has(c.net.id));
  // The same with the chips to start.
  const dev = far(srv, 'Dev'); assert.ok((await dev.net.join(code, 'Dev', 1, { play: true })).ok); await until(() => a.view!.asks.length === 2, 'asked'); const start1 = a.view!.asks.find((x) => x.name === 'Dev')!; assert.equal(start1.gets, 2000); assert.ok((await host(a, { do: 'settings', settings: { stack: 50_000 } })).ok); assert.ok((await a.answer(start1)).ok); await sleep(40); assert.equal(dev.view, null, 'read 2,000, not 50,000'); await until(() => a.view!.asks.find((x) => x.name === 'Dev')?.gets === 50_000, 'the new number'); assert.ok((await host(a, { do: 'settings', settings: { stack: 2000 } })).ok); assert.ok((await a.answer(start1)).ok); await until(() => stack(dev) === 2000, 'sits'); await dev.net.leave();
  // The same with a name. But a no always counts, or changing the question all the time would be a way around it.
  assert.ok((await eve.net.join(code, 'Gopal', 1, { was: c.net.id })).ok); assert.ok((await a.answer(a.view!.asks[0].name === 'Gopal' ? q : a.view!.asks[0])).ok); await until(() => a.view!.asks[0]?.name === 'Gopal', 'a new name'); assert.equal(eve.view, null); assert.ok((await a.answer(q, false)).ok); await until(() => eve.out, 'refused'); assert.equal(eve.out, 'P0 did not confirm that.');
  [a, eve].forEach((x) => x.net.close()); await srv.close();
});

test('whoever is removed takes all questions with them, and one seat goes to one device', async () => {
  const srv = await boot(.02), { ps: [a, b, c], code, room } = await table(srv, 3); quiet(a, b, c); await lose(room, b); const x = far(srv, 'X'), y = far(srv, 'Y');
  // The admin removes the seat somebody has just asked for.
  assert.ok((await x.net.join(code, 'X', 1, { was: b.net.id })).ok); await until(() => a.view!.asks.length === 1, 'asked'); const q = a.view!.asks[0]; assert.ok((await host(a, { do: 'kick', id: b.net.id })).ok); await until(() => x.out, 'told'); assert.equal(x.out, 'The admin removed that player.'); await until(() => !a.view!.asks.length, 'no question left'); assert.ok((await a.answer(q)).ok); await sleep(40); assert.equal(x.view, null);
  // A watcher who asks for a seat and is removed does not get it any more.
  assert.ok((await y.net.join(code, 'Y', 1)).ok); await until(() => a.view!.asks.length === 1, 'asked'); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => y.view, 'watches'); assert.ok((await y.net.cmd({ c: 'sit' })).ok); await until(() => a.view!.asks.length === 1, 'asks for a seat'); const s = a.view!.asks[0]; assert.ok((await host(a, { do: 'kick', id: y.net.id })).ok); await until(() => y.out && !a.view!.asks.length, 'removed'); assert.ok((await a.answer(s)).ok); await sleep(40); assert.equal(room.people.get(y.net.id).seat, -1);
  // Two devices say to be the same player while the hand is running. The last yes counts, and nobody is forgotten at the door.
  await start(a); await until(() => room.phase === 'bet' && room.inHand.size === 2, 'a hand'); await lose(room, c); const v = far(srv, 'V'), w = far(srv, 'W'); for (const p of [v, w]) assert.ok((await p.net.join(code, p.name, 1, { was: c.net.id })).ok); await until(() => a.view!.asks.length === 2, 'both'); const [one, two] = a.view!.asks; assert.ok((await a.answer(one)).ok); await until(() => v.door?.soon && w.out, 'one yes'); assert.equal(w.out, 'That seat went to another device.'); assert.ok((await a.answer(two)).ok);
  w.out = null; assert.ok((await w.net.join(code, 'W', 1, { was: c.net.id })).ok); await until(() => a.view!.asks.length === 1, 'asks once more'); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => v.out && w.door?.soon, 'the other one'); assert.equal(room.door.size, 1);
  // Somebody with a yes keeps the place at the door, even with the phone asleep and many others knocking.
  const at = room.door.get(w.net.id).from, wake = await (async () => { await lose(room, w); return () => again(srv, w, code, { was: c.net.id }); })(); for (let i = 0; i < 9; i++) room.door.set(`k${i}`, { ...room.newPerson(`k${i}`, `K${i}`, 0), from: at, wish: 'play', conns: new Set(i ? [{ send: () => {} }] : []), offSince: Date.now() }); room.makeRoom(at); assert.ok(room.door.has(w.net.id) && !room.door.has('k0')); room.door.set('k0', { ...room.door.get('k1'), id: 'k0' }); assert.throws(() => room.makeRoom(at), /Too many people/); for (let i = 0; i < 9; i++) room.door.delete(`k${i}`); const w2 = await wake(); await until(() => w2.door?.soon, 'no second question'); assert.equal(a.view!.asks.length, 0);
  // Whoever is removed loses the promise of a seat.
  const z = far(srv, 'Z'); assert.ok((await z.net.join(code, 'Z', 1)).ok); await until(() => a.view!.asks.length === 1, 'asked'); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => z.view, 'watches'); room.people.get(c.net.id).heir = z.net.id; assert.ok((await host(a, { do: 'kick', id: z.net.id })).ok); assert.equal(room.people.get(c.net.id).heir, null); room.people.get(c.net.id).heir = w.net.id;
  // The offline player is folded when the time is up, and that ends the hand.
  a.auto = true; void a.play(); room.settings = { ...room.settings, turn: 1 }; room.newClock(); await until(() => w2.seat >= 0, 'has the seat after the hand'); assert.equal(room.door.size, 0);
  // Even if something goes wrong there: whoever waits for a seat that is not waiting for them is told so.
  assert.ok((await v.net.join(code, 'V', 1)).ok); await until(() => v.door, 'at the door'); Object.assign(room.door.get(v.net.id), { wish: null, claims: 'nobody' }); v.out = null; room.tick(); await until(() => v.out, 'told'); assert.equal(room.door.size, 0);
  [a, v, w2, z].forEach((p) => p.net.close()); await srv.close();
});

test('somebody who watches has to wait after a no as well, and hears why a second seat does not work', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const w = far(srv, 'W'); assert.ok((await w.net.join(code, 'W', 1)).ok); await until(() => a.view!.asks.length === 1, 'asked'); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => w.view, 'watches'); await lose(room, b);
  assert.ok((await w.net.join(code, 'W', 1, { was: b.net.id })).ok); await until(() => a.view!.asks.length === 1, 'asked'); assert.ok((await a.answer(a.view!.asks[0], false)).ok); await until(() => w.notes.length === 1, 'told'); assert.match(why(await w.net.join(code, 'W', 1, { was: b.net.id })), /^P0 said no\. You can ask again in/);
  // Taking back one question and asking another one leaves nothing of the first.
  room.refused.clear(); assert.ok((await w.net.join(code, 'W', 1, { was: b.net.id })).ok); await until(() => a.view!.asks[0]?.was === 'P1', 'asks'); assert.ok((await w.net.cmd({ c: 'sit' })).ok); await until(() => a.view!.asks[0]?.wish === 'play', 'something else'); assert.equal(a.view!.asks[0].was, null); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => w.seat >= 0, 'sits'); assert.equal(stack(w), 2000); assert.ok(room.people.has(b.net.id));
  assert.ok((await w.net.join(code, 'W', 1, { was: b.net.id })).ok); await until(() => w.notes.at(-1) === 'You already play here as W', 'why not'); assert.equal(a.view!.asks.length, 0); [a, w].forEach((p) => p.net.close()); await srv.close();
});

test('when no admin is here, the laptop that runs the game can be one until somebody is back. Nobody else can', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const own = a.net.id, seat = a.seat, mac = new Player(srv, 'Mac'); quiet(mac);
  // As long as an admin is here, the laptop is a guest like everybody else.
  let look = await mac.net.peek(code); assert.ok(look.ok && !look.lead); const r = await mac.net.join(code, 'Mac', 1); assert.ok(r.ok && r.outside); await until(() => a.view!.asks.length === 1, 'asks'); await mac.net.leave(); await until(() => !a.view!.asks.length, 'gone again'); assert.equal(b.view!.me.mayLead, false); assert.equal(why(await host(b, { do: 'host', id: b.net.id })), 'Only the admin can do that');
  // Somebody far away stands in and confirms the new phone of the creator. The old one is lost, so nobody is the owner any more.
  const eve = far(srv, 'Eve'); assert.ok((await eve.net.join(code, 'Eve', 1)).ok); await until(() => a.view!.asks.length === 1, 'asked'); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => eve.view, 'watches'); assert.ok((await host(a, { do: 'standin', id: eve.net.id })).ok); await lose(room, a, 40); await until(() => eve.view!.me.host, 'stands in');
  const phone = far(srv, 'P0'); assert.ok((await phone.net.join(code, 'P0', 0, { was: own })).ok); await until(() => eve.view!.asks.length === 1, 'asked'); assert.ok((await eve.answer(eve.view!.asks[0])).ok); await until(() => phone.seat === seat, 'has the seat'); assert.ok(!room.people.has(own)); assert.equal(phone.view!.me.mayLead, false); assert.equal(why(await host(phone, { do: 'host', id: phone.net.id })), 'Only the admin can do that');
  // Even then the laptop has to ask, as long as there is somebody to ask. A short break of theirs changes nothing.
  look = await mac.net.peek(code); assert.ok(look.ok && !look.lead); const s = await mac.net.join(code, 'Mac', 1, { play: true }); assert.ok(s.ok && s.outside); await until(() => eve.view!.asks.length === 1, 'asks the stand-in'); await lose(room, eve, 5); await sleep(40); assert.equal(mac.view, null); look = await mac.net.peek(code); assert.ok(look.ok && !look.lead && !look.here);
  // After half a minute the page opens by itself, everybody hears that, and one tap makes it the admin. It cannot do anything else before that.
  room.people.get(eve.net.id).offSince -= 40_000; look = await mac.net.peek(code); assert.ok(look.ok && look.lead); room.tick(); await until(() => mac.view?.me.mayLead, 'may'); await until(() => said(phone, /^Mac came in on the laptop that runs the game$/), 'everybody hears it'); assert.equal(mac.seat, -1, 'a seat still needs a yes'); for (const cmd of [{ do: 'host', id: phone.net.id }, { do: 'bot' }] as HostCommand[]) assert.equal(why(await host(mac, cmd)), 'Only the admin can do that');
  assert.ok((await host(mac, { do: 'host', id: mac.net.id })).ok); await until(() => mac.view!.me.host, 'is the admin'); await until(() => said(phone, /^Eve is disconnected\. Mac, on the laptop that runs the game, is the admin until Eve is back$/), 'and that too'); assert.equal(mac.view!.me.mayLead, false); assert.ok((await mac.net.cmd({ c: 'sit' })).ok); await until(() => mac.seat >= 0, 'sits');
  // Whoever had the job gets it back, also when the laptop is closed in the meantime.
  const eve2 = await again(srv, eve, code); await until(() => eve2.view?.me.host && !mac.view!.me.host, 'has it back'); assert.equal(mac.view!.me.mayLead, false); await lose(room, eve2, 40); await until(() => mac.view!.me.mayLead, 'may once more, without a reload'); assert.ok((await host(mac, { do: 'host', id: mac.net.id })).ok); await until(() => mac.view!.me.host, 'again'); await lose(room, mac, 600); assert.equal(room.host, mac.net.id); const eve3 = await again(srv, eve, code); await until(() => eve3.view?.me.host, 'the table is not left alone');
  // The old device was not lost after all.
  const back = await again(srv, a, code); await until(() => back.view?.me.host && !eve3.view!.me.host, 'the admin again'); assert.equal(room.owner, own); assert.deepEqual(room.away, []); [b, eve3, phone, back].forEach((p) => p.net.close()); await srv.close();
});

test('as long as whoever created the table is here, the laptop gets no seat and no job without their yes', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const mac = new Player(srv, 'P1'), seat = b.seat, was = { was: b.net.id }; quiet(mac); assert.ok((await host(a, { do: 'host', id: b.net.id })).ok); await until(() => b.view!.me.host, 'on loan');
  await lose(room, b, 1); let r = await mac.net.join(code, 'P1', 1, was); assert.ok(r.ok && r.outside); room.tick(); await sleep(40); assert.equal(mac.view, null); const b2 = await again(srv, b, code); await until(() => b2.view?.me.host && mac.out, 'was only a moment'); assert.equal(b2.seat, seat);
  await lose(room, b2, 1); r = await mac.net.join(code, 'P1', 1, was); assert.ok(r.ok && r.outside); room.people.get(b.net.id).offSince -= 40_000; room.tick(); await until(() => a.view!.me.host && a.view!.asks[0]?.was === 'P1', 'the creator is asked'); assert.equal(mac.view, null); assert.ok((await a.answer(a.view!.asks[0])).ok); await until(() => mac.seat === seat, 'has the seat'); assert.equal(mac.view!.me.host, false); assert.equal(room.host, a.net.id); assert.equal(room.owner, a.net.id);
  // A table with many old players is full for new ones, but never for the laptop.
  for (let i = 0; i < 60; i++) room.people.set(`old${i}`, { ...room.newPerson(`old${i}`, `Old ${i}`, 0), bought: 1, cashed: 1 }); const d = far(srv, 'Dev'); assert.equal(why(await d.net.join(code, 'Dev', 1)), 'This table is full'); await lose(room, a, 600); const mac2 = new Player(srv, 'P0'); quiet(mac2); assert.equal(why(await d.net.join(code, 'Dev', 1)), 'This table is full'); r = await mac2.net.join(code, 'P0', 0, { was: a.net.id }); assert.ok(r.ok && !r.outside, JSON.stringify(r)); await until(() => mac2.view?.me.host, 'the admin'); [mac, mac2, d].forEach((p) => p.net.close()); await srv.close();
});

test('many addresses of one device count as one', () => {
  const at = (ip: string, remoteAddress = '127.0.0.1') => from({ socket: { remoteAddress }, headers: { 'cf-connecting-ip': ip } });
  assert.equal(at('2001:db8:1:2:aaaa:bbbb:cccc:1'), at('2001:0DB8:0001:2::7')); assert.notEqual(at('2001:db8:1:2::1'), at('2001:db8:1:3::1')); assert.equal(at('2001:db8::1'), 'far 2001:db8:0:0'); assert.equal(at('::1'), 'far 0:0:0:0'); assert.equal(at('203.0.113.9'), 'far 203.0.113.9'); assert.equal(at('::ffff:203.0.113.9'), 'far ::ffff:203.0.113.9');
  // Only the program on the laptop may say where somebody comes from.
  assert.equal(at('203.0.113.9', '192.168.1.20'), '192.168.1.20');
});

test('on the laptop a friend who lost a phone gets the seat back without anybody who could say yes', async () => {
  const srv = await boot(), { ps: [a, b], code, room } = await table(srv, 2); quiet(a, b); const seat = b.seat; assert.ok((await host(a, { do: 'chips', id: b.net.id, stack: 700 })).ok); await lose(room, b); await lose(room, a, 600); const mac = new Player(srv, 'P1'); quiet(mac); const r = await mac.net.join(code, 'P1', 1, { was: b.net.id }); assert.ok(r.ok && !r.outside); await until(() => mac.seat === seat, 'the seat'); assert.equal(stack(mac), 700); assert.equal(mac.view!.me.host, false); assert.equal(room.host, a.net.id);
  const dir = mkdtempSync(path.join(tmpdir(), 'satte-yes-')); mac.net.close(); await srv.close();
  // Before, a yes to more chips had no amount. After an update it still counts.
  let s2 = await boot(.02, dir); const t = await table(s2, 2); quiet(...t.ps); t.ps.forEach((p) => p.net.close()); await s2.close(); const file = path.join(dir, `${t.code}.json`), saved = JSON.parse(readFileSync(file, 'utf8')); assert.ok(!('from' in saved.people[1]) && !('about' in saved.people[1])); saved.people[1].topUp = true; saved.people[1].stack = 0; writeFileSync(file, JSON.stringify(saved)); s2 = await boot(.02, dir); const again2 = s2.rooms.get(t.code) as any; again2.nextHand(); assert.equal(again2.people.get(t.ps[1].net.id).stack, 2000); await s2.close();
});
