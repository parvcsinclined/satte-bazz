// The twelve characters people can pick. `shirt` colours the top, `accent` is the ring and plate colour in the 2D view.
export interface Look { name: string; shirt: number; pattern: 0 | 1 | 2; second: number; accent: string; scale: number; fem?: boolean }
export const LOOK_LIST: Look[] = [
  { name: 'Curls', shirt: 0x2c4f9c, pattern: 1, second: 0x0b0e16, accent: '#4f7df0', scale: 1 },
  { name: 'Classic', shirt: 0xb9852f, pattern: 0, second: 0, accent: '#dfa53a', scale: 0.99 },
  { name: 'Crop', shirt: 0x2d6a50, pattern: 0, second: 0, accent: '#3f9d76', scale: 1.01 },
  { name: 'Quiff', shirt: 0x6b2331, pattern: 2, second: 0xcdb4a2, accent: '#b84a5b', scale: 1.02 },
  { name: 'Uncle', shirt: 0xa9c3d8, pattern: 2, second: 0xf4f6f7, accent: '#8fb2cc', scale: 0.98 },
  { name: 'Cap', shirt: 0x23262c, pattern: 0, second: 0, accent: '#c04a44', scale: 1.03 },
  { name: 'Long hair', shirt: 0x24807c, pattern: 0, second: 0, accent: '#2fb3ad', scale: 1, fem: true },
  { name: 'Bun', shirt: 0xc7b089, pattern: 1, second: 0x5d3b2c, accent: '#c9a878', scale: 1, fem: true },
  { name: 'Bob', shirt: 0xc2607c, pattern: 0, second: 0, accent: '#e0708f', scale: 1, fem: true },
  { name: 'Beard', shirt: 0xe2dfd6, pattern: 0, second: 0, accent: '#c9c6ba', scale: 1 },
  { name: 'Beanie', shirt: 0x574c86, pattern: 0, second: 0, accent: '#8576cf', scale: 1 },
  { name: 'Pagri', shirt: 0x263a5a, pattern: 0, second: 0, accent: '#e08a3a', scale: 1.02 },
];

/** Everybody at a table has a face of their own: the one they like, or else the next free one of the same kind. */
export function freeLook(want: number, used: Set<number>): number {
  if (!used.has(want)) return want;
  const next = LOOK_LIST.map((_, i) => (want + i) % LOOK_LIST.length).filter((i) => !used.has(i));
  return next.find((i) => !LOOK_LIST[i].fem === !LOOK_LIST[want].fem) ?? next[0] ?? want;
}
