// People leave, take breaks, run out of chips and come back. The server stops in the middle of a hand. Nobody may lose a chip or a turn by it.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Player, boot, sleep, start, table, until } from './players.ts';

type Table = Awaited<ReturnType<typeof table>>;
/** Nobody plays by themselves here: every move is made by the test. */
const quiet = async (srv: Awaited<ReturnType<typeof boot>>, n: number, settings = {}) => { const t = await table(srv, n, settings); t.ps.forEach((p) => { p.auto = false; }); return t; };
const betting = (t: Table, board = 0) => until(() => t.room.phase === 'bet' && t.room.hand.board.length === board, `betting with ${board} cards`);
const onTurn = ({ ps, room }: Table) => ps.find((p) => p.net.id === room.inHand.get(room.hand.toAct).id)!;
const act = async (t: Table, kind: 'fold' | 'check' | 'call' | 'raise', to?: number, p = onTurn(t)) => { const r = await p.net.cmd({ c: 'act', hand: t.room.handNo, step: t.room.step, kind, to }); assert.ok(r.ok, r.ok ? '' : r.error); return p; };
const seatOf = (t: Table, p: Player) => t.room.people.get(p.net.id)?.seat as number;
const chips = (t: Table, p: Player) => t.room.people.get(p.net.id).stack as number;
const net = (t: Table) => [...t.room.people.values()].reduce((n: number, p: any) => n + t.room.net(p), 0);
const over = (t: Table, no: number) => until(() => t.room.history.at(-1)?.no >= no, `end of hand ${no}`);
const end = async (srv: Awaited<ReturnType<typeof boot>>, ...ps: Player[]) => { ps.forEach((p) => p.net.close()); await srv.close(); };

test('a bet stays when its owner leaves, and whoever is thinking keeps clock and turn', async () => {
  const srv = await boot(.02), t = await quiet(srv, 3, { turn: 30 }), { ps, room } = t; await start(ps[0]); await betting(t);
  await act(t, 'call'); await act(t, 'call'); await act(t, 'check'); await betting(t, 3);
  const bluff = await act(t, 'raise', 1000), next = onTurn(t), { step, since, until: till } = room; await sleep(30);
  assert.ok((await bluff.net.cmd({ c: 'stand' })).ok); assert.deepEqual([room.step, room.since, room.until, room.phase], [step, since, till, 'bet']); assert.equal(onTurn(t), next);
  await until(() => next.view!.seats.find((s) => s.id === bluff.net.id)?.status === 'folded', 'fold is seen'); assert.equal(next.view!.me.legal!.call, 1000);
  await act(t, 'call', undefined, next); await act(t, 'fold'); await over(t, 1); assert.equal(room.history[0].players.find((p: any) => p.id === bluff.net.id).net, -1020); assert.equal(chips(t, next), 3040); assert.equal(net(t), 0);
  await end(srv, ...ps);
});

test('both blinds get up before anybody has acted: the button wins the blinds, and there is a hand to look back at', async () => {
  const srv = await boot(.05), t = await quiet(srv, 3), { ps, room } = t, [low, mid, high] = [...ps].sort((a, b) => seatOf(t, a) - seatOf(t, b)); room.blinds = { sb: seatOf(t, low), bb: seatOf(t, mid) };
  await start(ps[0]); await betting(t); assert.equal(onTurn(t), low); assert.equal(room.hand.bbSeat, seatOf(t, high)); await Promise.all([mid, high].map((p) => p.net.cmd({ c: 'stand' }))); await over(t, 1);
  assert.deepEqual(room.history[0].pots.map((p: any) => [p.amount, p.winners]), [[30, [{ seat: seatOf(t, low), amount: 30 }]]]); assert.equal(chips(t, low), 2030); assert.equal(net(t), 0); await end(srv, ...ps);
});

test('a break: nobody else pays more or less because of it, whoever skips a blind posts one, and buying chips does not end it', async () => {
  const srv = await boot(.01), t = await quiet(srv, 4), { ps, room } = t, away = ps[2], seen: string[] = []; let from = 0;
  for (const p of ps) p.onView = (v) => { const l = v.me.legal; if (l && v.hand && p.busy !== v.hand.step) { p.busy = v.hand.step; void p.net.cmd({ c: 'act', hand: v.hand.no, step: v.hand.step, kind: l.canCheck ? 'check' : 'call' }); } };
  ps[0].onView = ((old) => (v) => { old(v); if (v.phase === 'deal' && v.hand!.no > from) { from = v.hand!.no; const at = (l: string) => v.seats.find((s) => s.label === l)?.name ?? '-'; seen.push(`${at('sb')} ${at('bb')}${v.seats.some((s) => s.label === 'post') ? ` +${at('post')}` : ''}`); } })(ps[0].onView);
  await start(ps[0]); await over(t, 2); await away.net.cmd({ c: 'out', on: true }); await over(t, 9);
  const all = room.people.get(away.net.id); assert.ok(all.owes); await ps[0].net.cmd({ c: 'host', cmd: { do: 'pause', on: true } }); await until(() => room.phase === 'idle', 'paused');
  assert.ok((await ps[0].net.cmd({ c: 'host', cmd: { do: 'chips', id: away.net.id, stack: 500 } })).ok); assert.ok((await away.net.cmd({ c: 'topup' })).ok); await until(() => all.stack === 2000, 'chips'); assert.equal(all.out, true, 'still on a break');
  await away.net.cmd({ c: 'out', on: false }); const back = seen.length; await ps[0].net.cmd({ c: 'host', cmd: { do: 'pause', on: false } }); await over(t, 14); await until(() => seen.length >= back + 4, 'deals');
  // In every hand the big blind is somebody else, and it pays the small blind in the next one (unless it went on a break).
  const blinds = seen.map((s) => s.split(' ')); blinds.slice(1).forEach(([sb, bb], i) => { assert.notEqual(bb, blinds[i][1], seen.join(', ')); if (blinds[i][1] !== away.name) assert.equal(sb, blinds[i][1], seen.join(', ')); });
  const first = blinds.slice(back, back + 2); assert.ok(first.some((b) => b[1] === away.name || b[2] === `+${away.name}`), `${away.name} posts: ${seen.join(', ')}`); assert.ok(!all.owes); assert.equal(net(t), 0); await end(srv, ...ps);
});

test('a hand that goes wrong is called off: everybody keeps their chips, the next one is dealt, and after three the game waits', async (c) => {
  const log = c.mock.method(console, 'error', () => {}), srv = await boot(.02), t = await quiet(srv, 2), { ps, room } = t; await start(ps[0]);
  const ruin = async () => { await betting(t); room.hand.nextStreet = () => { throw new Error('planned by the test'); }; const no = room.handNo; await act(t, 'raise', 300); await act(t, 'call'); return no; };
  const no = await ruin(); await until(() => room.handNo > no && room.phase === 'bet', 'the next hand'); assert.deepEqual(ps.map((p) => chips(t, p)), [2000, 2000]); assert.equal(room.history.length, 0); assert.ok(ps[1].chat.some((m) => /does not count/.test(m.text)));
  await ruin(); await until(() => room.trouble === 2, 'second'); await ruin(); await until(() => room.paused, 'paused'); assert.equal(room.phase, 'idle'); assert.deepEqual(ps.map((p) => chips(t, p)), [2000, 2000]); assert.equal(log.mock.callCount(), 3);
  // The host tries again, and this time it works.
  await sleep(80); assert.equal(room.phase, 'idle'); await ps[0].net.cmd({ c: 'host', cmd: { do: 'pause', on: false } }); await betting(t); await act(t, 'fold'); await until(() => room.history.length === 1, 'a real hand'); assert.equal(room.trouble, 0); await end(srv, ...ps);
});

test('the server stops in the middle of a hand: chips, blinds, breaks and the pause are as they were before it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sb-')), srv = await boot(.02, dir), t = await quiet(srv, 4), { ps, room, code } = t; await start(ps[0]);
  await betting(t); await act(t, 'raise', 500); await act(t, 'fold'); await act(t, 'fold'); await act(t, 'fold'); await over(t, 1); const before = ps.map((p) => chips(t, p)), blinds = { ...room.blinds };
  await until(() => room.handNo === 2 && room.phase === 'bet', 'second hand'); const bb = room.hand.bbSeat; await act(t, 'raise', 700); const goes = ps.find((p) => seatOf(t, p) !== bb && p !== ps[0])!; await goes.net.cmd({ c: 'stand' }); await ps[0].net.cmd({ c: 'host', cmd: { do: 'pause', on: true } });
  assert.equal(room.history.length, 1); ps.forEach((p) => p.net.close()); await srv.close();
  const again = await boot(.02, dir), r = again.rooms.get(code) as any; assert.deepEqual(r.blinds, blinds); assert.equal(r.paused, true); assert.equal(r.people.get(goes.net.id)?.seat, -1, 'gone for good');
  ps.forEach((p, i) => { const q = r.people.get(p.net.id); assert.equal(p === goes ? q.cashed : q.stack, before[i]); }); assert.equal([...r.people.values()].reduce((n: number, p: any) => n + r.net(p), 0), 0);
  const back = ps.filter((p) => p !== goes).map((p) => new Player(again, p.name, p.keys)); for (const p of back) { p.auto = false; assert.ok((await p.net.join(code, p.name, 0)).ok); }
  await sleep(80); assert.equal(r.phase, 'idle', 'still paused'); await back.find((p) => p.net.id === r.host)!.net.cmd({ c: 'host', cmd: { do: 'pause', on: false } }); await until(() => r.phase === 'bet', 'goes on'); assert.equal(r.hand.bbSeat, bb, 'nobody skips the big blind'); await end(again, ...back);
});

test('chips: buying in again right after losing everything, in the middle of a hand, and changes by the admin', async () => {
  const srv = await boot(.05), t = await quiet(srv, 2), { ps, room } = t; let i = 0;
  // All in until somebody has lost everything (a split pot may come first).
  await start(ps[0]); let broke: Player | undefined; while (!broke) { i++; await until(() => room.handNo === i && room.phase === 'bet', `hand ${i}`); await act(t, 'raise', 2000); await act(t, 'call'); await until(() => room.phase === 'win' && room.handNo === i, 'the end'); broke = ps.find((p) => chips(t, p) === 0); }
  await until(() => broke!.view!.phase === 'win' && broke!.view!.seats.find((s) => s.id === broke!.net.id)!.stack === 0, 'seen'); assert.ok((await broke.net.cmd({ c: 'topup' })).ok); await until(() => broke!.view!.me.topUp, 'noted');
  await until(() => room.handNo === i + 1 && room.phase === 'bet', 'plays the very next hand'); assert.ok(broke.cards); assert.equal(room.people.get(broke.net.id).bought, 4000);
  // With 700 in the pot there are fewer than 2,000 left, so more can be ordered now. It comes when the hand is over.
  const rich = ps.find((p) => p !== broke)!; if (onTurn(t) === rich) await act(t, 'call'); await act(t, 'raise', 700, broke); assert.ok((await broke.net.cmd({ c: 'topup' })).ok); assert.ok(!(await rich.net.cmd({ c: 'topup' })).ok, 'has plenty'); await until(() => broke!.view!.me.topUp, 'the admin has said yes'); await act(t, 'call'); await betting(t, 3);
  while (room.phase === 'bet' && onTurn(t) !== broke) await act(t, 'check'); await act(t, 'fold'); await over(t, i + 1); await until(() => room.phase === 'done', 'done'); assert.equal(chips(t, broke), 1300);
  // The admin changes chips in the short break after a hand: everybody sees it at once.
  assert.ok((await ps[0].net.cmd({ c: 'host', cmd: { do: 'chips', id: rich.net.id, stack: 5555 } })).ok); await until(() => broke!.view!.seats.find((s) => s.id === rich.net.id)!.stack === 5555, 'visible at once', 1000); assert.equal(room.phase, 'done');
  await until(() => room.handNo === i + 2 && room.phase === 'bet', 'next'); assert.equal(room.hand.player(seatOf(t, broke)).start, 2000); assert.equal(net(t), 0); await end(srv, ...ps);
});

test('a full table: the chair of somebody who has been gone for a long time is given to a friend who wants to play', async () => {
  const srv = await boot(.02), t = await quiet(srv, 9), { ps, room, code } = t, away = ps[4], seat = seatOf(t, away); const late = new Player(srv, 'Late'); assert.ok((await late.net.join(code, 'Late', 0, { play: true })).ok); await until(() => late.view, 'may watch'); assert.match(late.notes[0], /All seats are taken/); assert.ok(!(await late.net.cmd({ c: 'sit' })).ok); assert.equal(late.view!.free, false);
  away.net.close(); await until(() => !room.online(room.people.get(away.net.id)), 'offline'); assert.ok(!(await late.net.cmd({ c: 'sit' })).ok, 'not so fast'); const old = room.people.get(away.net.id); old.stack = 3500; old.offSince -= 11 * 60_000;
  await ps[1].net.cmd({ c: 'chat', text: 'hi' }); assert.ok((await late.net.cmd({ c: 'sit' })).ok); await until(() => late.view!.me.seat === seat, 'has the chair'); assert.deepEqual([old.seat, old.cashed, room.net(old)], [-1, 3500, 1500]); assert.ok(late.view!.people.some((p) => p.id === away.net.id && p.net === 1500)); await end(srv, late, ...ps);
});

test('bots stay in the list of scores like everybody else, so wins and losses always add up', async () => {
  const srv = await boot(.004), { ps: [a], room } = await table(srv, 1), host = (cmd: object) => a.net.cmd({ c: 'host', cmd } as never), all = () => [...room.people.values()] as any[]; a.onView = (v) => { if (v.phase === 'done' && v.seats.find((s) => s.id === a.net.id)?.stack === 0) void a.net.cmd({ c: 'topup' }); };
  for (let i = 0; i < 8; i++) assert.ok((await host({ do: 'bot' })).ok); assert.ok(!(await host({ do: 'bot' })).ok, 'nine people'); await start(a); await until(() => room.history.length >= 12, '12 hands'); await host({ do: 'pause', on: true }); await until(() => room.phase === 'idle', 'paused');
  const bot = all().find((p) => p.bot && room.net(p) !== 0), score = room.net(bot); assert.ok((await host({ do: 'kick', id: bot.id })).ok); assert.equal(room.people.get(bot.id).seat, -1); assert.equal(room.net(bot), score); assert.equal(all().reduce((n, p) => n + room.net(p), 0), 0);
  // The only free name is the one that left, so it comes back, with its score. A bot that has never played leaves no trace.
  assert.ok((await host({ do: 'bot' })).ok); assert.ok(room.people.get(bot.id).seat >= 0); assert.equal(room.net(bot), score); await end(srv, a);
  const s2 = await boot(), t2 = await quiet(s2, 1); await t2.ps[0].net.cmd({ c: 'host', cmd: { do: 'bot' } }); const id = [...t2.room.people.values()].find((p: any) => p.bot).id; await t2.ps[0].net.cmd({ c: 'host', cmd: { do: 'kick', id } }); assert.equal(t2.room.people.size, 1); await end(s2, ...t2.ps);
});

test('changing your mind about leaving, and being let back in after the admin removed you', async () => {
  const srv = await boot(.03), t = await quiet(srv, 3), { ps, room, code } = t, [a, b, c] = ps; await start(a); await betting(t);
  const seat = seatOf(t, b); await b.net.cmd({ c: 'stand' }); await until(() => b.view!.me.leaving, 'leaving'); assert.ok((await b.net.cmd({ c: 'sit' })).ok); while (room.phase === 'bet') await act(t, 'fold'); await until(() => room.handNo === 2 && room.phase === 'bet', 'next hand'); assert.equal(seatOf(t, b), seat); assert.ok(room.hand.has(seat));
  await a.net.cmd({ c: 'host', cmd: { do: 'kick', id: c.net.id } }); await until(() => c.view === null, 'removed'); assert.ok(!(await c.net.join(code, 'P2', 1)).ok); while (room.phase === 'bet') await act(t, 'fold'); await until(() => room.handNo === 3 && a.view!.people.find((p) => p.id === c.net.id)?.seat === -1, 'third hand');
  const row = a.view!.people.find((p) => p.id === c.net.id)!; assert.ok(row.removed && row.bought === 2000 && row.seat === -1, 'the score stays'); assert.equal(a.view!.people.reduce((n, p) => n + p.net, 0), 0);
  assert.ok(!(await b.net.cmd({ c: 'host', cmd: { do: 'pardon', id: c.net.id } })).ok); assert.ok((await a.net.cmd({ c: 'host', cmd: { do: 'pardon', id: c.net.id } })).ok); assert.ok((await c.net.join(code, 'P2', 1)).ok); await until(() => c.view, 'inside'); assert.ok((await c.net.cmd({ c: 'sit' })).ok); await until(() => c.seat >= 0, 'back'); await end(srv, ...ps);
});
