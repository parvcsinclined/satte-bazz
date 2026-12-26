// The 2D view on many screens: people, cards, pot and bets never cover each other.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LONE, boxes, cover, growth, loneButton, plan, type Ask, type Box, type Screen } from '../client/src/ui/plan.ts';

/** Browser window -> the area of the table, the same sums as in the style sheet. */
const PHONES: [number, number][] = [[360, 640], [360, 720], [375, 553], [375, 667], [375, 812], [390, 664], [390, 844], [393, 727], [412, 732], [412, 915], [430, 740], [430, 932], [744, 1133]];
const SIDEWAYS: [number, number][] = [[667, 375], [740, 360], [844, 340], [844, 390], [915, 412], [932, 430]];
const DESKS: [number, number][] = [[1024, 640], [1024, 768], [1180, 820], [1280, 640], [1280, 720], [1280, 800], [1440, 789], [1440, 900], [1512, 860], [1920, 1080], [2560, 1300], [820, 1180], [834, 1112], [768, 1024], [950, 720], [1110, 789]];
/** The table next to the open chat, which takes 330 px. */
const CHAT: [number, number][] = [[694, 768], [760, 640], [770, 700], [850, 820], [780, 800]];
/** Three rows of buttons instead of two: phones, tablets held upright, and small screens with the chat open. */
const rows3 = (screen: Screen, w: number, h: number) => screen === 'phone' || w / h <= 5 / 6 || (CHAT.some((c) => c[0] === w && c[1] === h) && w + 330 <= 1190 && h > 740);
const area = (screen: Screen, [w, h]: [number, number]) => { const short = screen === 'phone' && h <= 700, g = growth(screen, w, h); return { w: w / g, h: (h - 52) / g - (screen === 'side' ? 66 : rows3(screen, w, h) ? (short ? 150 : 172) : 124), short }; };

function check(screen: Screen, size: [number, number], n: number, watching: boolean): string[] {
  const q: Ask = { ...area(screen, size), n, watching, screen }, p = plan(q), b = boxes(q, p), bad: string[] = [], name = `${screen} ${size.join('x')} n=${n}${watching ? ' watching' : ''}`;
  // `allow`: square pixels that may touch. A bet is drawn a little smaller than its box.
  const hit = (what: string, x: Box, y: Box, allow = 0) => { const c = cover(x, y); if (c > allow) bad.push(`${name}: ${what} ${Math.round(c)}`); };
  b.pods.forEach((x, i) => { b.pods.slice(i + 1).forEach((y) => hit('player on player', x, y)); b.blocks.forEach((y) => hit('player on own cards or buttons', x, y)); hit('player on the pot', x, b.pot); if (x.l < 0 || x.r > q.w || x.t < 0) bad.push(`${name}: player off the screen`); });
  b.open.forEach((x) => hit('player on the board', x, b.cards));
  b.blocks.forEach((y) => { hit('own cards on the board', y, b.cards); hit('own cards on the pot', y, b.pot); });
  b.bets.forEach((x, i) => { b.bets.slice(i + 1).forEach((y) => hit('bet on bet', x, y, 20)); [...b.pods, ...b.blocks].forEach((y) => hit(`bet ${i} on a player`, x, y)); hit(`bet ${i} on the board`, x, b.cards, 8); hit(`bet ${i} on the pot`, x, b.pot); });
  // The button at an empty place, wherever that is. Then there are at most 8 people.
  if (n > 2 && n < 9) for (let i = 0; i < n; i++) {
    const c = loneButton(q, p, i), d = { l: c.x - LONE / 2, r: c.x + LONE / 2, t: c.y - LONE / 2, b: c.y + LONE / 2 };
    [...b.open, ...b.blocks, ...b.bets, b.cards, b.pot].forEach((y) => hit(`lone button ${i}`, d, y)); if (d.l < 0 || d.r > q.w || d.t < 0 || d.b > q.h) bad.push(`${name}: lone button off the screen`);
  }
  if (p.scale < 0.999 && n < 7 && size[1] >= 600) bad.push(`${name}: players shrunk to ${p.scale.toFixed(2)}`);
  if (p.card < (n < 8 ? 40 : 36)) bad.push(`${name}: small cards ${p.card}`);
  if (p.text < 150) bad.push(`${name}: little room for the winner ${Math.round(p.text)}`);
  return bad;
}
/** The smallest iPhone inside Safari has room for 7 people, everything else for all 9. */
const all = (screen: Screen, sizes: [number, number][]) => sizes.flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => n < 8 || screen !== 'phone' || s[1] >= 600).flatMap((n) => [false, true].flatMap((w) => check(screen, s, n, w))));

test('phones held upright: nothing covers anything', () => assert.deepEqual(all('phone', PHONES), []));
test('phones held sideways: nothing covers anything', () => assert.deepEqual(all('side', SIDEWAYS), []));
test('laptops and tablets: nothing covers anything', () => assert.deepEqual(all('desk', DESKS), []));
test('small screens with the chat next to the table: nothing covers anything', () => assert.deepEqual(all('desk', CHAT), []));
