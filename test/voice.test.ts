import test from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_BLOCK, VOICE_MAX, VOICE_RATE, VoiceCoder, decodeVoice } from '../shared/voice.ts';
import { sealBytes } from '../shared/seal.ts';
import { boot, sleep, table, until } from './players.ts';

const speech = (n: number) => Float32Array.from({ length: n }, (_, i) => { const t = i / VOICE_RATE; return 0.3 * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) + 0.12 * Math.sin(2 * Math.PI * 950 * t) + 0.05 * Math.sin(2 * Math.PI * 2600 * t); });

test('a voice survives the trip clearly, without clicks between packets', () => {
  const x = speech(VOICE_BLOCK * 25), coder = new VoiceCoder(); let noise = 0, sound = 0, jump = 0, before = 0;
  for (let k = 0; k < 25; k++) {
    const p = decodeVoice(coder.encode(x.subarray(k * VOICE_BLOCK, (k + 1) * VOICE_BLOCK), k === 24))!; assert.equal(p.last, k === 24); assert.equal(p.no, k + 1);
    if (k) jump = Math.max(jump, Math.abs(p.x[0] - before)); before = p.x[VOICE_BLOCK - 1]; if (k) for (let i = 0; i < VOICE_BLOCK; i++) { const s = x[k * VOICE_BLOCK + i]; sound += s * s; noise += (p.x[i] - s) ** 2; }
  }
  const db = 10 * Math.log10(sound / noise); assert.ok(db > 24, `signal to noise ${db.toFixed(1)} dB`); assert.ok(jump < 0.12, String(jump));
  // Loud, silent and broken input
  const c = new VoiceCoder(), loud = decodeVoice(c.encode(new Float32Array(VOICE_BLOCK).fill(3), false))!; assert.ok(loud.x.every((s) => s >= -1 && s <= 1)); assert.equal(decodeVoice(new Uint8Array(10)), null); const bad = new Uint8Array(VOICE_MAX); bad[4] = 200; assert.equal(decodeVoice(bad), null);
});

test('voices reach everybody else at the table, sealed, and nobody at another table', async () => {
  const srv = await boot(), one = await table(srv, 3), two = await table(srv, 2), [a, b, c] = one.ps, heard: string[] = [], packet = new VoiceCoder().encode(speech(VOICE_BLOCK), false);
  for (const [n, p] of [['a', a], ['b', b], ['c', c], ['x', two.ps[0]], ['y', two.ps[1]]] as const) p.net.onVoice = (from, data) => { assert.equal(from, a.net.id); assert.deepEqual(data, packet); heard.push(n); };
  a.net.voice(packet); await until(() => heard.length >= 2, 'heard'); await sleep(60); assert.deepEqual(heard.sort(), ['b', 'c']);
  // What travels is not the packet itself, and a packet made with the wrong key goes nowhere.
  a.net.socket.emit('voice', sealBytes(new Uint8Array(32).fill(7), packet)); a.net.socket.emit('voice', packet); a.net.socket.emit('voice', 'x'); a.net.socket.emit('voice', null); await sleep(60); assert.equal(heard.length, 2);
  assert.ok((await c.net.ears(false)).ok); a.net.voice(packet); await until(() => heard.length >= 3, 'b hears'); await sleep(60); assert.deepEqual(heard.sort(), ['b', 'b', 'c']);
  // One device cannot flood the others, and the game goes on meanwhile.
  for (let i = 0; i < 600; i++) a.net.voice(packet); assert.ok((await a.net.cmd({ c: 'chat', text: 'hi' })).ok); await sleep(200); assert.ok(heard.length < 110, String(heard.length));
  // Whoever left is not heard any more.
  const n = heard.length; await a.net.leave(); a.net.voice(packet); await sleep(80); assert.equal(heard.length, n); [...one.ps, ...two.ps].forEach((p) => p.net.close()); await srv.close();
});
