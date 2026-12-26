// Where everything goes in the 2D view. Only numbers, no screen needed, so a test can prove that
// nothing covers anything else with 1 to 9 players on phones, laptops and tablets.

/** `phone`: narrow. `side`: a phone held sideways. `desk`: everything bigger. Same limits as in styles.css. */
export type Screen = 'desk' | 'phone' | 'side';
export interface Pt { x: number; y: number }
export interface Box { l: number; t: number; r: number; b: number }
export interface Ask { w: number; h: number; n: number; watching: boolean; screen: Screen; /** a phone with little height */ short: boolean }
export interface Plan {
  tall: boolean; small: boolean;
  /** little room: narrow name plates, and "Call" or "Raise" sits on the face instead of below it */ packed: boolean;
  /** size of the people: 1, or a bit less when the table is full and the screen small */ scale: number;
  rect: { x: number; y: number; w: number; h: number }; mid: Pt;
  /** place 0 is you, then clockwise */ seats: Pt[]; bets: Pt[];
  /** middle of the five cards, and the width of one */ board: Pt; card: number;
  pot: Pt; /** the pot stands right of the cards, not above them */ line: boolean;
  /** the winner is named above the cards, where the pot was (both are never there at once) */ above: boolean;
  /** widest the line about the winner may be */ text: number;
}
interface Size { w: number; h: number; tag: number }
const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));

/** Big screens get a bigger table and bigger buttons, not just more empty space around them. For the window without the chat. */
export const growth = (screen: Screen, w: number, h: number): number => (screen !== 'desk' ? 1 : Math.round(clamp(h > w * 1.2 ? Math.min(w / 725, h / 900) : Math.min(w / 1240, h / 720), 1, 1.7) * 100) / 100);

const around = (x: number, y: number, w: number, h: number): Box => ({ l: x - w / 2, t: y - h / 2, r: x + w / 2, b: y + h / 2 });
/** How much two boxes cover each other, with some air between them. */
export const cover = (a: Box, b: Box, air = 0): number => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l) + air) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t) + air);

/** A bet with its chips. Two cards that are turned over stand `OPEN` higher than closed ones. */
const bet = (small: boolean) => (small ? { w: 70, h: 26 } : { w: 80, h: 28 }), OPEN = 18;
/** Width of your own cards. */
export const ownCard = (h: number, short: boolean): number => (short ? (h < 400 ? 54 : 66) : 80);
const person = (small: boolean, packed: boolean, scale: number): Size => ({ w: (packed ? 78 : small ? 92 : 116) * scale, h: (small ? 78 : 98) * scale, tag: (packed ? 0 : small ? 25 : 26) * scale });
const boxOf = (p: Pt, s: Size, scale: number, open: boolean): Box => { const b = around(p.x, p.y, s.w, s.h); return { ...b, t: b.t - (open ? OPEN * scale : 0), b: b.b + s.tag }; };

/** What is on the screen besides the table: your own cards and name, and the round buttons on a phone. */
function fixed({ w, h, watching, screen, short }: Ask): Box[] {
  const own = ownCard(h, short), high = own * 1.4 - 20, wide = screen === 'desk' ? 170 : 118, out: Box[] = [];
  if (screen === 'side') return watching ? [] : [{ l: 0, r: 158, t: h - 57, b: h + 66 }];
  if (!watching) out.push({ l: w / 2 - own * 0.98, r: w / 2 + own * 0.98, t: h - 64 - high, b: h }, { l: w / 2 - wide, r: w / 2 + wide, t: h - 64, b: h });
  if (screen === 'phone') out.push({ l: w - 56, r: w, t: h - (short ? 62 : 118), b: h - 14 });
  return out;
}

/** The pot, the five cards and the line that says who won. */
function middle(x: number, y: number, card: number, { small, line, above }: { small: boolean; line: boolean; above: boolean }): { cards: Box; pot: Box; text: Box } {
  const cards = around(x, y, card * 5 + (small ? 16 : 28), card * 1.4);
  const pot = line ? { l: cards.r + 10, r: cards.r + 128, t: y - 26, b: y + 28 } : around(x, cards.t - (small ? 24 : 29), small ? 126 : 150, small ? 30 : 34), high = small ? 40 : 46;
  return { cards, pot, text: around(x, above ? cards.t - 10 - high / 2 : cards.b + (line ? 8 : 14) + high / 2, 176, high) };
}

// ------------------------------------------------------------------ where the people sit

/** Laptops: even places along the rounded edge. */
function oval(rect: Plan['rect'], n: number, watching: boolean): Pt[] {
  const a = rect.w / 2, b = rect.h / 2, N = 720, pts: Pt[] = [], len = [0], bend = 0.66;
  for (let i = 0; i <= N; i++) {
    const t = Math.PI / 2 + (i / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push({ x: rect.x + a + a * Math.sign(c) * Math.abs(c) ** bend, y: rect.y + b + b * Math.sign(s) * Math.abs(s) ** bend });
    if (i) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  // Your own cards need more room, so the others keep a little distance from the bottom.
  const gap = watching || n < 3 ? 0 : 0.035, at = (share: number) => pts[Math.max(0, len.findIndex((l) => l >= share * len[N] - 1e-6))];
  return Array.from({ length: n }, (_, i) => ({ ...(i ? at(gap + ((1 - 2 * gap) * i) / n) : pts[0]) }));
}

/** Upright screens: up to four people in an arc at the top and at most two on each side, so that the cards get the full width between them. */
function upright(w: number, n: number, p: Size, scale: number, rect: Plan['rect'], bottom: number, small: boolean): Pt[] {
  const k = n - 1, side = [0, 0, 0, 1, 1, 1, 1, 2, 2][k], top = k - side * 2, x = p.w / 2 + 6;
  const drop = p.h * [0, 0, 0, 0.28, 0.42][top], arc = [[], [0.5], [0.27, 0.73], [0.17, 0.5, 0.83], [0.125, 0.375, 0.625, 0.875]][top];
  // Room for a bet, the pot and the cards between the people at the top and those at the sides.
  const under = rect.y + drop + p.h / 2 + p.tag, high = under + (small ? 148 : 190) + OPEN * scale + p.h / 2, low = bottom - p.h / 2 - p.tag, step = p.h + p.tag + OPEN * scale + 4;
  const last = side === 1 ? clamp(rect.y + rect.h * 0.56, Math.min(high, low), low) : clamp(rect.y + rect.h * 0.8, Math.min(high + step, low), low);
  const ys = side === 0 ? [] : side === 1 ? [last] : [clamp(rect.y + rect.h * 0.44, Math.min(high, last - step), last - step), last];
  return [...[...ys].reverse().map((y) => ({ x, y })), ...arc.map((s, i) => ({ x: clamp(s * w, x, w - x), y: rect.y + (i === 0 || i === top - 1 ? drop : 0) })), ...ys.map((y) => ({ x: w - x, y }))];
}

/** A phone held sideways: you sit at the bottom left, the others in one flat arc. Below them is a free line for pot, cards and winner. */
function arc(w: number, h: number, k: number, p: Size): Pt[] {
  const half = w / 2 - p.w / 2 - 8, y = p.h / 2 + OPEN + 5, reach = [0, 0, 0.36, 0.6, 0.78, 0.9, 1, 1, 1, 1][k], drop = clamp(h - 90 - p.h / 2 - y, 0, 80);
  return Array.from({ length: k }, (_, i) => { const s = k < 2 ? 0 : ((i / (k - 1)) * 2 - 1) * reach; return { x: w / 2 + s * half, y: y + drop * Math.abs(s) ** 2.2 }; });
}

// ------------------------------------------------------------------ all together

export function plan(q: Ask): Plan {
  let best: Plan | null = null, least = Infinity;
  // Try everybody at full size first. Smaller people are only better when the cards gain a lot from it.
  for (const scale of [1, 0.94, 0.88, 0.82]) { const [p, cost] = attempt(q, scale), now = cost + (1 - scale) * 2600; if (now < least) { least = now; best = p; } if (cost < 120) break; }
  best!.bets = bets(q, best!);
  return best!;
}

function attempt(q: Ask, scale: number): [Plan, number] {
  const { w, h, n, watching, screen } = q, line = screen === 'side', tall = screen === 'phone' || (!line && h > w * 1.02), small = screen !== 'desk' || w < 720 || h < 470 || (n > 7 && w < 800), above = tall && small, kind = { small, line, above };
  const packed = line || (small && tall && (h < 520 || (n > 6 && w < 384))) || (small && !tall && n > 7), p = person(small, packed, scale), blocks = fixed(q);
  const x = line ? 58 : tall ? p.w / 2 + 6 : small ? 76 : Math.max(110, (w - 1120) / 2), y = line ? 52 : tall ? p.h / 2 + OPEN * scale + 8 : small ? 66 : 84;
  const low = line ? 14 : watching ? (small ? 66 : 88) : tall ? (q.short ? 104 : 118) : small ? 128 : 150, room = Math.max(60, h - y - low), high = line ? room : tall ? Math.min(room, w * 1.5) : Math.min(room, small ? 400 : 470);
  const rect = { x, y: y + (room - high) * 0.45, w: w - x * 2, h: high }, mid = { x: w / 2, y: rect.y + high / 2 };
  const seats = tall ? [{ x: mid.x, y: watching ? h - p.h / 2 - p.tag - 8 : rect.y + high }, ...upright(w, n, p, scale, rect, screen === 'phone' ? h - (q.short ? 66 : 122) : h - (watching ? 150 : 74), small)]
    : line ? (watching ? arc(w, h, n, p) : [{ x: 80, y: h - 10 }, ...arc(w, h, n - 1, p)]) : oval(rect, n, watching);
  const others = watching ? seats : seats.slice(1), open = others.map((s) => boxOf(s, p, scale, true));

  // People must not touch each other either.
  let cost = 0;
  others.forEach((a, i) => others.slice(i + 1).forEach((b) => { cost += cover(boxOf(a, p, scale, false), boxOf(b, p, scale, false)) * 30; }));

  // The five cards: as big as possible, where nobody sits, close to the middle of the free space.
  const most = line ? 48 : small ? 52 : tall ? 82 : 62, tops = others.filter((s) => s.y < h * 0.34), under = Math.max(0, ...tops.map((s) => s.y + p.h / 2 + p.tag)), over = Math.min((blocks[0]?.t ?? h - 60) - (above ? 20 : 60), ...others.filter((s) => s.y >= h * 0.34).map((s) => s.y - p.h / 2 - OPEN * scale));
  const home = tall ? (under + (above ? 56 : 40) + over) / 2 : line ? h * 0.56 : mid.y;
  const B = bet(small), lanes = others.filter((s) => s.y < h * 0.5 && Math.abs(s.x - mid.x) < 170).map((s) => around(s.x, s.y + p.h / 2 + p.tag + 4 + B.h / 2, B.w, B.h));
  // Above your own cards: your bet, and next to it the bets of the people at the sides.
  if (above && !watching) lanes.push({ l: mid.x - 130, r: mid.x + 130, t: blocks[0].t - (others.length > 2 ? 60 : 34), b: blocks[0].t });
  const miss = (b: Box, list: Box[], k: number, air = 4) => list.reduce((sum, o) => sum + cover(b, o, air) * k, 0);
  let card = most, board = { x: mid.x, y: home }, least = Infinity;
  for (let c = most; c >= 30; c -= 2) {
    for (let at = 40; at < h - 24; at += 3) {
      const m = middle(mid.x, at, c, kind);
      const now = miss(m.cards, open, 40) + miss(m.pot, open, 20) + miss(m.text, open, 0.8, 0) + miss(m.cards, blocks, 60) + miss(m.pot, blocks, 20) + miss(m.text, blocks, 6) + miss(m.cards, lanes, 0.12) + miss(m.pot, lanes, 0.12)
        + (most - c) * (small ? 26 : 110) + Math.max(0, 42 - c) ** 2 * 14 + Math.abs(at - home) * (small ? 1.2 : 6) + Math.max(0, m.cards.b + 4 - h) * 60 + (above ? 0 : Math.max(0, m.text.b - h - 6) * 30);
      if (now < least) { least = now; card = c; board = { x: mid.x, y: at }; }
    }
  }
  const m = middle(mid.x, board.y, card, kind);
  let text = Math.min(420, w * 0.74);
  for (const o of open) {
    if (Math.min(o.b, m.text.b) - Math.max(o.t, m.text.t) < 9) continue;
    text = Math.min(text, 2 * Math.max(0, o.r < mid.x ? mid.x - o.r - 6 : o.l > mid.x ? o.l - mid.x - 6 : text / 2));
  }
  return [{ tall, small, packed, scale, rect, mid, seats, bets: [], board, card, pot: { x: (m.pot.l + m.pot.r) / 2, y: (m.pot.t + m.pot.b) / 2 }, line, above, text }, cost + least];
}

/** Every bet lies in front of its owner, on the way to the middle, and never on top of anything. */
function bets(q: Ask, p: Plan): Pt[] {
  const { w, h, watching } = q, size = person(p.small, p.packed, p.scale), B = bet(p.small), blocks = fixed(q), m = middle(p.board.x, p.board.y, p.card, p), out: Pt[] = [], placed: Box[] = [];
  const people = (watching ? p.seats : p.seats.slice(1)).map((s) => boxOf(s, size, p.scale, false)), floor = p.line ? h + 6 : h, far = (a: Pt) => Math.hypot(a.x - p.board.x, a.y - p.board.y);
  const wish = p.seats.map((s, i) => {
    if (i === 0 && !watching) return p.line ? { x: 158 + B.w / 2 + 6, y: h - 14 } : { x: p.mid.x, y: blocks[0].t - B.h / 2 - 6 };
    // The point where the way from this person to the middle leaves their box.
    const beside = p.tall && s.y > p.board.y, dx = p.mid.x - s.x, dy = (p.board.y - s.y) * (beside ? 0.3 : 1), d = Math.hypot(dx, dy) || 1, down = dy > 0 ? size.tag : 0;
    const way = Math.min((size.w / 2 + B.w / 2 + 5) / Math.max(1e-6, Math.abs(dx / d)), (size.h / 2 + down + B.h / 2 + 5) / Math.max(1e-6, Math.abs(dy / d)));
    return { x: s.x + (dx / d) * way, y: s.y + (dy / d) * way };
  });
  // Your own bet is always in the same place. After that the tightest places choose first: those nearest to the cards.
  const near = (i: number) => (i === 0 && !watching ? -1 : Math.hypot(wish[i].x - p.board.x, (wish[i].y - p.board.y) * 2));
  for (const i of p.seats.map((_, i) => i).sort((a, b) => near(a) - near(b))) {
    let best = wish[i], least = Infinity;
    // Nearer to the middle than its owner. On wide tables also not above the owner's face when the cards are below.
    const home = i === 0 && !watching ? Infinity : far(p.seats[i]), roof = home < Infinity && !p.tall && p.board.y > p.seats[i].y + 30 ? p.seats[i].y + 8 : -Infinity;
    for (let dx = -132; dx <= 132; dx += 6) {
      for (let dy = -90; dy <= 90; dy += 3) {
        const at = { x: wish[i].x + dx, y: wish[i].y + dy }, b = around(at.x, at.y, B.w, B.h);
        const hit = [...people, ...blocks, ...placed].reduce((sum, o) => sum + cover(b, o, 2), 0) + cover(b, m.cards, 3) + cover(b, m.pot, 2), off = Math.max(0, 3 - b.l) + Math.max(0, b.r - w + 3) + Math.max(0, 3 - b.t) + Math.max(0, b.b - floor);
        const now = hit * 20 + off * 200 + Math.max(0, far(at) - home + 12) * 6 + Math.max(0, roof - at.y) * 8 + Math.hypot(dx, dy);
        if (now < least) { least = now; best = at; }
      }
    }
    out[i] = best; placed.push(around(best.x, best.y, B.w, B.h));
  }
  return out;
}

/** The dealer button of somebody who has left lies at their empty place, between person `i` and the next one. */
export function loneButton(q: Ask, p: Plan, i: number): Pt {
  const b = boxes(q, p), hard = [...b.open, ...b.blocks, ...b.bets, b.cards, b.pot], mx = p.rect.x + p.rect.w / 2, my = p.rect.y + p.rect.h / 2;
  const turn = (s: Pt) => Math.atan2((s.y - my) / p.rect.h, (s.x - mx) / p.rect.w), from = turn(p.seats[i]), t = from + ((turn(p.seats[(i + 1) % p.seats.length]) - from + Math.PI * 4) % (Math.PI * 2)) / 2;
  const wish = { x: mx + Math.cos(t) * p.rect.w * 0.4, y: my + Math.sin(t) * p.rect.h * 0.4 };
  let best = wish, least = Infinity;
  for (let x = LONE; x <= q.w - LONE; x += 5) {
    for (let y = LONE; y <= q.h - LONE; y += 5) {
      const o = around(x, y, LONE, LONE), now = hard.reduce((sum, r) => sum + cover(o, r, 3), 0) * 20 + cover(o, b.text) * 2 + Math.hypot(x - wish.x, y - wish.y);
      if (now < least) { least = now; best = { x, y }; }
    }
  }
  return best;
}
export const LONE = 24;

/** All boxes of a finished plan. */
export function boxes(q: Ask, p: Plan): { pods: Box[]; open: Box[]; blocks: Box[]; bets: Box[]; cards: Box; pot: Box; text: Box } {
  const size = person(p.small, p.packed, p.scale), B = bet(p.small), others = q.watching ? p.seats : p.seats.slice(1);
  return { pods: others.map((s) => boxOf(s, size, p.scale, false)), open: others.map((s) => boxOf(s, size, p.scale, true)), blocks: fixed(q), bets: p.bets.map((b) => around(b.x, b.y, B.w, B.h)), ...middle(p.board.x, p.board.y, p.card, p) };
}
