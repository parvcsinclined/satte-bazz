import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { startServer } from '../server/index.ts';
import { joinPots } from '../server/room.ts';
import { pack, serve } from '../server/web.ts';
import { newKeys } from '../shared/seal.ts';
import type { View } from '../shared/protocol.ts';
import { Player, boot, sleep, table, until } from './players.ts';

test('five friends play 60 hands: nobody ever receives a card they may not see, and every card proves itself', async () => {
  const srv = await boot(.01); const { ps } = await table(srv, 5); const shownBy = new Map<number, Set<string>>();
  for (const p of ps) p.onView = (v) => {
    // a card of another player may only appear once the server says it is shown
    if (!v.hand) return; for (const s of v.seats) if (s.id !== p.net.id && s.cards?.some((c) => c >= 0)) { const k = shownBy.get(v.hand.no) ?? new Set(); k.add(s.id); shownBy.set(v.hand.no, k); assert.ok(['show', 'street', 'collect', 'win', 'done'].includes(v.phase), v.phase); }
    if (v.seats.some((s) => s.stack === 0 && s.id === p.net.id) && v.phase === 'done') void p.net.cmd({ c: 'topup' });
  };
  assert.ok((await ps[0].net.cmd({ c: 'host', cmd: { do: 'start' } })).ok);
  await until(() => (ps[0].view?.last?.no ?? 0) >= 60, '60 hands', 50000); ps.forEach((p) => { p.auto = false; });
  let full = 0;
  for (const p of ps) {
    assert.deepEqual(p.errors.filter((e) => !/Too late|not your turn/.test(e)), []); assert.ok(p.hands.size > 40, `${p.name} got cards in only ${p.hands.size} hands`);
    for (const f of p.fairs.values()) assert.equal(f.problem, null);
    // Whoever got cards helped to shuffle them, and nobody was passed over. Somebody without chips sits a hand out, so it is not always five.
    for (const f of [...p.fairs.values()].slice(1, -1)) {
      const no = Number(f.hand.split('-')[1]), dealt = ps.filter((q) => q.hands.has(no)).map((q) => q.name), mine = p.hands.has(no), all = `${p.name}: ${JSON.stringify(f)}, cards for ${dealt}`;
      assert.deepEqual([...f.mixers].sort(), dealt, all); assert.deepEqual(f.silent, [], all); assert.equal(f.mine, mine, all); assert.ok(!mine || f.checked >= 2, all); if (dealt.length === 5) full++;
    }
  }
  assert.ok(full >= 5 * 30, `only ${full} records with all five`);
  // chips are conserved: what some won, others lost
  await sleep(100); assert.equal(ps[0].view!.people.reduce((a, p) => a + p.net, 0), 0, ps[0].view!.phase);
  // read the raw traffic: hole cards are never there in the clear, for anyone
  for (const p of ps) for (const raw of p.raw) if (raw.startsWith('["view"')) {
    const m = JSON.parse(raw)[1] as View; if (!m.hand) continue; const open = new Set([...m.hand.board, ...m.seats.flatMap((s) => s.cards ?? [])]);
    for (const [, c] of m.hand.open) assert.ok(open.has(c)); assert.equal(typeof (m.me.box ?? ''), 'string');
    for (const q of ps) { const h = q.hands.get(m.hand.no); const seat = m.seats.find((s) => s.id === q.net.id); if (h && seat && !seat.cards?.some((c) => c >= 0)) for (const c of h) assert.ok(!open.has(c)); }
  }
  ps.forEach((p) => p.net.close()); await srv.close();
});

test('cheating attempts are refused', async () => {
  const srv = await boot(.05); const { ps: [a, b, c] } = await table(srv, 3); [a, b, c].forEach((p) => { p.auto = false; });
  assert.equal((await b.net.cmd({ c: 'host', cmd: { do: 'start' } })).ok, false); await a.net.cmd({ c: 'host', cmd: { do: 'start' } });
  await until(() => a.view?.phase === 'bet' && b.view?.phase === 'bet' && c.view?.phase === 'bet', 'betting'); const all = [a, b, c];
  const turn = all.find((p) => p.view!.me.legal)!, other = all.find((p) => p !== turn)!; const h = turn.view!.hand!; assert.equal(all.filter((p) => p.view!.me.legal).length, 1);
  for (const m of [{ kind: 'fold' }, { kind: 'raise', to: 100 }]) assert.equal((await other.net.cmd({ c: 'act', hand: h.no, step: h.step, ...m } as never)).ok, false);
  for (const to of [-50, 1, 1e12, 40.5, NaN, null, '100', {}]) assert.equal((await turn.net.cmd({ c: 'act', hand: h.no, step: h.step, kind: 'raise', to } as never)).ok, false, String(to));
  assert.equal((await turn.net.cmd({ c: 'act', hand: h.no, step: h.step - 1, kind: 'fold' })).ok, false); assert.equal((await turn.net.cmd({ c: 'show', which: 2 })).ok, false); assert.equal((await turn.net.cmd({ c: 'topup' })).ok, false, 'the button has paid nothing yet, so the stack is full');
  for (const cmd of [{ do: 'chips', id: b.net.id, stack: 9e6 }, { do: 'kick', id: a.net.id }, { do: 'settings', settings: { bb: 1 } }]) assert.equal((await b.net.cmd({ c: 'host', cmd } as never)).ok, false);
  assert.equal((await a.net.cmd({ c: 'host', cmd: { do: 'chips', id: a.net.id, stack: 9e6 } })).ok, false);
  for (const junk of [null, 5, 'x', [], { c: '__proto__' }, { c: 'room', key: 'constructor' }, JSON.parse('{"c":"room","key":"__proto__"}')]) await a.net.socket.timeout(2000).emitWithAck('cmd', junk); assert.equal(a.view!.phase, 'bet'); assert.deepEqual(Object.keys(a.view!.room), ['tube', 'fairy', 'fan']);
  // someone who claims another player's public key without holding the secret gets nothing
  const thief = new Player(srv, 'T', { pub: a.keys.pub, secret: newKeys().secret }); await sleep(200); assert.equal(thief.net.id, ''); thief.net.close();
  all.forEach((p) => p.net.close()); await srv.close();
});

test('losing the connection keeps your seat and your cards, folded cards can be shown afterwards', async () => {
  const srv = await boot(.05); const { ps: [a, b], code } = await table(srv, 2); a.auto = b.auto = false; await a.net.cmd({ c: 'host', cmd: { do: 'start' } });
  await until(() => a.view?.phase === 'bet' && b.view?.phase === 'bet', 'betting'); const mine = b.cards; assert.equal(mine?.length, 2);
  b.net.close(); await until(() => a.view!.seats.find((s) => s.name === 'P1')!.online === false, 'offline');
  const b2 = new Player(srv, 'P1', b.keys); b2.auto = false; assert.ok((await b2.net.join(code, 'P1', 1)).ok); await until(() => b2.cards, 'cards back'); assert.deepEqual(b2.cards, mine); assert.equal(b2.fair?.problem, null);
  const t = [a, b2].find((p) => p.view!.me.legal)!; await t.net.cmd({ c: 'act', hand: 1, step: t.view!.hand!.step, kind: 'fold' }); await until(() => a.view?.last?.no === 1, 'hand over');
  assert.ok(a.view!.last!.byFold); assert.ok(a.view!.last!.players.every((p) => p.cards === null)); const cards = t.cards!; assert.ok((await t.net.cmd({ c: 'show', which: 0 })).ok);
  await until(() => a.view!.last!.players.some((p) => p.cards), 'shown'); const row = a.view!.last!.players.find((p) => p.cards)!; assert.deepEqual(row.cards, [cards[0], -1]); assert.equal(row.foldedOn, 'preflop');
  a.net.close(); b2.net.close(); await srv.close();
});

test('the clock folds for someone who does not act, twice in a row means sitting out', async () => {
  const srv = await boot(.05); const { ps: [a, b] } = await table(srv, 2, { turn: 1 }); a.auto = b.auto = false; for (const r of srv.rooms.values()) for (const p of (r as never as { people: Map<string, { bank: number }> }).people.values()) p.bank = -99;
  await a.net.cmd({ c: 'host', cmd: { do: 'start' } }); await until(() => a.view?.seats.some((s) => s.status === 'out'), 'sit out', 15000); a.net.close(); b.net.close(); await srv.close();
});

test('bots play on their own, the table survives a restart, hidden cards are not on disk', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sb-')); const srv = await boot(.004, dir); const { ps: [a] , code } = await table(srv, 1); for (let i = 0; i < 6; i++) assert.ok((await a.net.cmd({ c: 'host', cmd: { do: 'bot' } })).ok);
  a.onView = (v) => { if (v.seats.find((s) => s.id === a.net.id)?.stack === 0 && v.phase === 'done') void a.net.cmd({ c: 'topup' }); };
  await a.net.cmd({ c: 'host', cmd: { do: 'start' } }); await until(() => (a.view?.last?.no ?? 0) >= 40, '40 bot hands', 50000); await a.net.cmd({ c: 'host', cmd: { do: 'pause', on: true } }); await until(() => a.view?.phase === 'idle', 'paused');
  const net = a.view!.people.reduce((n, p) => n + p.net, 0); assert.equal(net, 0); const stacks = a.view!.seats.map((s) => s.stack); a.net.close(); await srv.close();
  const file = readFileSync(path.join(dir, readdirSync(dir).find((f) => f.endsWith('.json'))!), 'utf8'); assert.ok(!file.includes('"box"') && !file.includes('salt'));
  const s2 = await boot(.01, dir); const a2 = new Player(s2, 'P0', a.keys); assert.ok((await a2.net.join(code, 'P0', 0)).ok); await until(() => a2.view, 'view'); assert.deepEqual(a2.view!.seats.map((s) => s.stack), stacks); assert.ok(a2.view!.me.host); a2.net.close(); await s2.close();
});

test('a player on a new device gets seat and chips back, but never cards in the middle of a hand', async () => {
  const srv = await boot(.02); const { ps: [a, b, c], code } = await table(srv, 3); a.auto = b.auto = c.auto = false; const seat = b.view!.me.seat, oldId = b.net.id;
  await a.net.cmd({ c: 'host', cmd: { do: 'start' } }); await until(() => a.view?.phase === 'bet' && b.cards, 'betting');
  a.yes = false; const phone = new Player(srv, 'P1'); phone.auto = false; const look = await phone.net.peek(code); assert.ok(look.ok && look.gone.length === 0);
  assert.ok(!(await phone.net.join(code, 'P1', 1, { was: oldId })).ok, 'still connected'); assert.ok(!(await phone.net.join(code, 'P1', 1, { was: 'nobody' })).ok);
  b.net.close(); await until(() => !a.view!.seats.find((s) => s.id === oldId)!.online, 'offline'); const again = await phone.net.peek(code); assert.ok(again.ok && again.gone.some((g) => g.id === oldId && g.name === 'P1'));
  assert.ok((await phone.net.join(code, 'P1', 1, { was: oldId })).ok); await until(() => a.view!.asks.some((x) => x.was === 'P1'), 'the admin is asked'); assert.equal(c.view!.asks.length, 0);
  assert.ok(!(await c.answer({ id: phone.net.id, wish: 'back' })).ok, 'only the admin may say yes'); assert.equal(phone.door?.soon, false);
  assert.ok((await a.answer({ id: phone.net.id, wish: 'back' })).ok); await until(() => phone.door?.soon, 'after this hand'); await sleep(60); assert.equal(phone.view, null); assert.equal(phone.door!.was, 'P1');
  a.auto = c.auto = true; void a.play(); void c.play(); const t = setInterval(() => { const q = [...srv.rooms.values()][0] as never as { hand: { toAct: number } | null; phase: string; step: number; handNo: number; playerActs: (p: unknown, m: unknown) => void; people: Map<string, unknown> }; if (q.phase === 'bet' && q.hand?.toAct === seat && q.people.has(oldId)) q.playerActs(q.people.get(oldId), { step: q.step, hand: q.handNo, kind: 'fold' }); }, 10);
  await until(() => phone.seat === seat, 'seat is back'); clearInterval(t); const v = phone.view!; assert.ok(!v.people.some((p) => p.id === oldId)); assert.equal(v.people.filter((p) => p.name === 'P1').length, 1); assert.ok(v.last!.players.some((p) => p.id === phone.net.id));
  phone.auto = true; await until(() => phone.cards?.length === 2 && phone.view!.hand!.no > v.last!.no, 'plays the next hand'); await until(() => a.view?.phase === 'done' || a.view?.phase === 'win', 'a hand ends'); [a, c, phone].forEach((p) => p.net.close()); await srv.close();
});

test('files outside the app folder cannot be read', async () => {
  const srv = await boot(); for (const p of ['/../package.json', '/%2e%2e/package.json', '/media/../package.json', '/media/%2e%2e%2fpackage.json', '/.npmrc', '/data/x.json']) { const r = await fetch(`http://127.0.0.1:${srv.port}${p}`); assert.ok(!(await r.text()).includes('satte-bazz"'), p); } await srv.close();
});

test('packed files arrive complete, get smaller in the background, and are never old', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'satte-')), file = path.join(dir, 'x.bin'), one = Buffer.from(Array.from({ length: 90_000 }, (_, i) => (i * i) % 251 ^ (i >> 7))), two = Buffer.from(one).reverse(); writeFileSync(file, one);
  const srv = http.createServer((q, r) => void serve(q, r, dir, dir)); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok())); const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/x.bin`;
  const get = async (kind: string) => { const r = await fetch(url, { headers: { 'accept-encoding': kind } }); return { body: Buffer.from(await r.arrayBuffer()), size: Number(r.headers.get('content-length')), kind: r.headers.get('content-encoding') }; };
  const first = await Promise.all([get('br'), get('br'), get('gzip'), get('identity')]); for (const f of first) assert.deepEqual(f.body, one); assert.deepEqual(first.map((f) => f.kind), ['br', 'br', 'gzip', null]); assert.equal(first[3].size, one.length);
  await pack(dir); const small = await get('br'); assert.deepEqual(small.body, one); assert.ok(small.size <= first[0].size); assert.ok(existsSync(`${file}.br`)); assert.deepEqual((await get('gzip')).body, one);
  // A new version of the file: neither the kept nor the remembered version may come back.
  writeFileSync(file, two); utimesSync(file, new Date(), new Date(Date.now() + 5000)); assert.deepEqual((await get('br')).body, two); await pack(dir); assert.deepEqual((await get('br')).body, two); srv.closeAllConnections(); srv.close();
});

test('a link sent in a chat gets a picture with its full address, and nobody can smuggle anything into the page', async () => {
  const srv = await boot(), page = (headers: Record<string, string>) => new Promise<string>((ok) => http.get({ host: '127.0.0.1', port: srv.port, path: '/t/ABCDEF', headers }, (r) => { let s = ''; r.setEncoding('utf8').on('data', (d) => { s += d; }).on('end', () => ok(s)); }));
  assert.match(await page({ host: 'some-words.trycloudflare.com', 'x-forwarded-proto': 'https' }), /property="og:image" content="https:\/\/some-words\.trycloudflare\.com\/share\.jpg"/); assert.match(await page({ host: '10.0.0.7:5252' }), /content="http:\/\/10\.0\.0\.7:5252\/share\.jpg"/);
  const bad = await page({ host: 'x"><script>alert(1)</script>' }); assert.ok(!bad.includes('alert(1)') && bad.includes('content="/share.jpg"')); assert.equal((await fetch(`http://127.0.0.1:${srv.port}/share.jpg`)).headers.get('content-type'), 'image/jpeg'); await srv.close();
});

test('nobody at the table has the same face, whoever they are', async () => {
  const srv = await boot(); const { ps, code } = await table(srv, 4); ps.forEach((p) => { p.auto = false; });
  for (let i = 0; i < 4; i++) assert.ok((await ps[0].net.cmd({ c: 'host', cmd: { do: 'bot' } })).ok);
  await until(() => ps[0].view!.seats.length === 8, 'eight people'); const faces = () => ps[0].view!.seats.map((s) => s.look);
  assert.equal(new Set(faces()).size, 8, faces().join());
  // Changing to a face that is taken gives the next free one, and coming back keeps it.
  const taken = ps[0].view!.seats.find((s) => s.id === ps[2].net.id)!.look; assert.ok((await ps[1].net.cmd({ c: 'look', name: 'P1', look: taken })).ok); await sleep(40); assert.equal(new Set(faces()).size, 8);
  const mine = ps[1].view!.seats.find((s) => s.id === ps[1].net.id)!.look; assert.ok((await ps[1].net.join(code, 'P1', taken)).ok); await sleep(40); assert.equal(ps[0].view!.seats.find((s) => s.id === ps[1].net.id)!.look, mine);
  ps.forEach((p) => p.net.close()); await srv.close();
});

test('pots that go to the same people are paid as one, others stay apart', () => {
  const pot = (amount: number, ...w: [number, number][]) => ({ amount, seats: w.map((x) => x[0]), winners: w.map(([seat, n]) => ({ seat, amount: n })), hand: 'Flush', handShort: 'Flush', best: [], core: [] });
  assert.deepEqual(joinPots([pot(40, [3, 40]), pot(8080, [3, 8080])]).map((p) => [p.amount, p.winners]), [[8120, [{ seat: 3, amount: 8120 }]]]);
  assert.deepEqual(joinPots([pot(30, [1, 15], [4, 15]), pot(101, [4, 51], [1, 50])]).map((p) => p.winners), [[{ seat: 4, amount: 66 }, { seat: 1, amount: 65 }]]);
  assert.deepEqual(joinPots([pot(40, [3, 40]), pot(100, [5, 100])]).map((p) => p.amount), [40, 100]);
  assert.deepEqual(joinPots([pot(40, [3, 40]), pot(100, [3, 50], [5, 50])]).map((p) => p.amount), [40, 100]);
});

test('side pots are named, and paid before the main pot', async () => {
  const srv = await boot(.01); const { ps } = await table(srv, 4); const [a] = ps; const seen = new Map<number, string[]>(); ps.forEach((p) => { p.auto = false; });
  // Everybody goes all in with a different number of chips, so there are up to three pots.
  for (const p of ps) p.onView = (v) => {
    const l = v.me.legal; if (l && v.hand && p.busy !== v.hand.step) { p.busy = v.hand.step; void p.net.cmd({ c: 'act', hand: v.hand.no, step: v.hand.step, kind: l.canRaise ? 'raise' : l.canCheck ? 'check' : 'call', to: l.canRaise ? l.maxTo : undefined }); }
    if (v.phase === 'done' && v.seats.find((s) => s.id === p.net.id)?.stack === 0) void p.net.cmd({ c: 'topup' });
    if (p !== a || v.phase !== 'win' || !v.hand?.paying) return;
    const { pots } = v.last!, { part, amount, seats } = v.hand.paying, list = seen.get(v.hand.no) ?? [], key = `${part} ${amount} ${seats}`; if (list.at(-1) !== key) list.push(key); seen.set(v.hand.no, list);
    assert.equal(part, pots.length < 2 ? null : list.length === pots.length ? 'main' : 'side'); assert.equal(pots[list.length - 1].amount, amount); if (part === 'side') assert.ok(seats.length < pots.at(-1)!.seats.length);
  };
  for (const [i, stack] of [[1, 1500], [2, 900], [3, 400]]) assert.ok((await a.net.cmd({ c: 'host', cmd: { do: 'chips', id: ps[i].net.id, stack } })).ok);
  assert.ok((await a.net.cmd({ c: 'host', cmd: { do: 'start' } })).ok);
  await until(() => [...seen.values()].filter((x) => x.length > 1).length >= 3, 'three hands with side pots', 50000); ps.forEach((p) => p.net.close()); await srv.close();
});

test('when everybody gets up at once, the last one still wins the pot', async () => {
  const srv = await boot(.05); for (const phase of ['shuffle', 'deal', 'bet', 'collect']) {
    const { ps: [a, b], room } = await table(srv, 2); a.auto = b.auto = false; await a.net.cmd({ c: 'host', cmd: { do: 'start' } }); await until(() => room.phase === (phase === 'collect' ? 'bet' : phase), phase);
    if (phase === 'collect') { const t = [a, b].find((p) => p.view!.me.legal) ?? a; await t.net.cmd({ c: 'act', hand: room.handNo, step: room.step, kind: 'fold' }); }
    await Promise.all([a, b].map((p) => p.net.cmd({ c: 'stand' }))); await until(() => a.view!.seats.length === 0, `${phase}: both have left`);
    assert.equal(a.view!.people.reduce((n, p) => n + p.net, 0), 0, phase); assert.equal(room.history.length, 1); assert.equal(room.history[0].pots.length, 1); [a, b].forEach((p) => p.net.close());
  } await srv.close();
});

test('without a clock nobody is rushed, but nobody can block the table either', async () => {
  const srv = await boot(.05), { ps: [a, b], room } = await table(srv, 2); a.auto = b.auto = false; room.patience = 300; await a.net.cmd({ c: 'host', cmd: { do: 'start' } });
  await until(() => a.view?.phase === 'bet', 'betting'); assert.equal(a.view!.hand!.until, 0); await until(() => a.view!.hand!.until > Date.now() + 25_000, 'the last call');
  // Switching the clock on helps at once, also for the player everybody is waiting for.
  room.patience = 1e6; const step = room.step; for (const p of room.people.values()) p.bank = 0; await a.net.cmd({ c: 'host', cmd: { do: 'settings', settings: { turn: 1 } } }); await until(() => room.step > step, 'moved on', 3000); [a, b].forEach((p) => p.net.close()); await srv.close();
});

test('a seat is given back only to somebody who has none, never behind the back of the table, and not when the old device returns', async () => {
  const srv = await boot(.02), { ps: [a, b, c], code, room } = await table(srv, 3); [a, b, c].forEach((p) => { p.auto = false; }); const old = b.net.id, keys = b.keys, gone = () => until(() => a.view!.people.some((p) => p.id === old && !p.online), 'offline');
  a.yes = false; const mine = c.seat; b.net.close(); await gone(); assert.ok((await c.net.join(code, 'P2', 1, { was: old })).ok); await sleep(40); assert.equal(a.view!.asks.length, 0, 'c has a seat already'); assert.equal(c.seat, mine);
  // the old phone comes back while the admin is still thinking
  const phone = new Player(srv, 'P1'); phone.auto = false; assert.ok((await phone.net.join(code, 'P1', 1, { was: old })).ok); await until(() => a.view!.asks.length === 1, 'asked');
  const back = new Player(srv, 'P1', keys); back.auto = false; await back.net.join(code, 'P1', 1); await until(() => a.view!.asks.length === 0 && phone.out, 'the question is gone'); assert.match(phone.out!, /connected on the other device/); assert.ok(!(await phone.net.join(code, 'P1', 1, { was: old })).ok); assert.equal(back.seat, room.people.get(old).seat);
  // an admin without a seat takes one over: allowed, but everybody can read it
  a.yes = true; assert.ok((await phone.net.join(code, 'P1', 1)).ok); await until(() => phone.view, 'watches'); back.net.close(); await gone(); assert.ok((await a.net.cmd({ c: 'host', cmd: { do: 'host', id: phone.net.id } })).ok); assert.ok((await phone.net.join(code, 'P1', 1, { was: old })).ok); await until(() => c.chat.some((m) => m.kind === 'sys' && /^P1 2, the admin, took over P1's seat$/.test(m.text)), 'the table is told');
  [a, c, phone].forEach((p) => p.net.close()); await srv.close();
});

test('one device cannot fill the server with connections', async () => {
  const srv = await boot(), knock = async () => { const r = await fetch(`http://127.0.0.1:${srv.port}/socket.io/?EIO=4&transport=polling`); await r.text(); return r.status; };
  const all = await Promise.all(Array.from({ length: 230 }, knock)); assert.equal(all.filter((s) => s === 200).length, 200); assert.equal(await knock(), 403); await srv.close();
});

test('a page that was left open notices when the laptop has a newer game', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'satte-new-')); mkdirSync(path.join(root, 'dist')); const file = path.join(root, 'dist', 'index.html');
  const write = (name: string) => writeFileSync(file, `<meta name="edition" content="%EDITION%"><script src="/assets/${name}.js"></script>`); write('one');
  const srv = await startServer({ root, port: 0, host: '127.0.0.1', dataDir: null, limit: false });
  const page = async () => /content="([\w-]+)"/.exec(await (await fetch(`http://127.0.0.1:${srv.port}/t/ABCDEF`)).text())?.[1], told = async () => ((await (await fetch(`http://127.0.0.1:${srv.port}/api/info`)).json()) as { page: string }).page;
  const first = await page(); assert.match(first ?? '', /^[\w-]{12}$/); assert.equal(await told(), first); assert.equal(await page(), first, 'the same page keeps its mark');
  write('two'); const second = await page(); assert.notEqual(second, first); assert.equal(await told(), second);
  await srv.close();
});
