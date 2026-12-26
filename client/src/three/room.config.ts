// ─────────────────────────────────────────────────────────────────────────────
//  THE ROOM.  Uniworld 1, Neeladri, Bengaluru. Everything you may want to change is in this file.
//
//  Metres. Stand in the room door and look in:  x = left (−) to right (+),  y = up,  z = into the room.
//  z = 0 is the corridor wall, z = size.d is the window wall. Turning: ry = 0 looks into the room, 90 looks to the right.
//
//  Own pictures: put files into  media/room/  and write their name behind `image`.
//  After moving walls, beds, wardrobes, the desk or lamps just start the game again. It works out the light first (about a minute).
// ─────────────────────────────────────────────────────────────────────────────
export type Side = 'left' | 'right' | 'door' | 'window';

export const ROOM = {
  size: { w: 4.5, d: 6.1, h: 2.85 },
  colours: { wall: '#f1efe8', yellow: '#dbac3a', ceiling: '#f7f6f2', tile: '#f0f1ef', laminate: '#cbc9c7', cream: '#dcd6c5', steel: '#e9e7e0', door: '#8a6d4f', doorFrame: '#857661', curtain: '#d9731f', chair: '#c6d318' },

  /** Study corner behind the beam: starts at this z. The bathroom takes `bathroom` metres on the right of it. */
  study: { z: 3.95, bathroom: 1.95, desk: { depth: 0.5, height: 0.765 } },
  roomDoor: { x: -1.39, w: 1.0, h: 2.12 },
  window: { x: -1.05, w: 1.2, y0: 0.62, y1: 2.42 },

  /** Beds stand with their heads on the right wall. z = the edge nearest the door. */
  beds: [
    { z: 0.06, sheet: 'patchwork', pillow: '#ffffff', folded: null as string | null },
    { z: 2.0, sheet: null, pillow: '#e9e6dc', folded: '#5b6f8c' as string | null },
  ],
  wardrobes: [{ z: 1.02 }, { z: 2.98 }],

  /** The poker table: middle, length along z, width along x. */
  table: { x: -0.52, z: 1.85, length: 2.34, width: 1.16, felt: '#17584c', rail: '#1d1714', wood: '#4a3222' },
  /** Seat 1 to 9 as in the game, clockwise. `chair: false` = sits on the bed. The ones at the corners are turned towards the rounded edge of the table. */
  seats: [
    { x: -1.275, z: 2.808, ry: 116, chair: true }, { x: -1.36, z: 2.16, ry: 90, chair: true }, { x: -1.36, z: 1.54, ry: 90, chair: true }, { x: -1.275, z: 0.892, ry: 64, chair: true },
    { x: -0.52, z: 0.42, ry: 0, chair: true },
    { x: 0.28, z: 0.86, ry: -63, chair: false }, { x: 0.33, z: 1.52, ry: -90, chair: true }, { x: 0.33, z: 2.36, ry: -90, chair: false },
    { x: -0.52, z: 3.28, ry: 180, chair: true },
  ],

  /** Pictures on the walls. `image` = file in media/room/, otherwise the built-in drawing with this name is used. at = middle, along the wall. */
  posters: [
    { wall: 'left' as Side, at: 0.95, y: 1.58, w: 0.56, h: 0.80, draw: 'jam', image: null as string | null },
    { wall: 'left' as Side, at: 1.72, y: 1.61, w: 0.46, h: 0.66, draw: 'ship', image: null as string | null },
    { wall: 'left' as Side, at: 2.80, y: 1.65, w: 0.42, h: 0.58, draw: 'biryani', image: null as string | null },
    { wall: 'door' as Side, at: 0.30, y: 1.62, w: 0.62, h: 0.44, draw: 'poker', image: null as string | null },
  ],

  /** Small things. m = model: bag bat bottle chair chap fold guitar lap laps mug phones shoes. c = colour. `act` = what a tap does, see interactions.ts */
  things: [
    { m: 'guitar', x: 1.86, y: 0.52, z: 3.18, ry: -90, act: 'guitar' },
    { m: 'bottle', x: 1.90, y: 0.52, z: 1.18, ry: 0, c: '#79cc2a' },
    { m: 'laps', x: 0.98, y: 0.44, z: 2.52, ry: -62, screen: 'dark' },
    { m: 'lap', x: -1.93, y: 0.766, z: 4.70, ry: 94, screen: 'code' },
    { m: 'phones', x: -1.96, y: 0.80, z: 5.05, ry: 40 },
    { m: 'mug', x: -1.86, y: 0.766, z: 4.36, ry: 126, c: '#20242a' },
    { m: 'bag', x: -2.00, y: 0, z: 3.72, ry: 82, c: '#20283a' },
    { m: 'shoes', x: -0.40, y: 0.006, z: 0.14, ry: 9, c: '#e9e8e4' },
    { m: 'chap', x: 0.10, y: 0.006, z: 3.78, ry: 168, c: '#3a4a5c' },
    { m: 'bat', x: -2.10, y: 0, z: 0.30, ry: 96, act: 'bat' },
    { m: 'chair', x: -1.50, y: 0, z: 4.72, ry: -78 },
    { m: 'chair', x: -1.42, y: 0, z: 5.42, ry: -110 },
  ] as { m: string; x: number; y: number; z: number; ry: number; c?: string; act?: string; screen?: 'code' | 'dark' }[],
  books: [{ x: -2.00, y: 0.766, z: 5.40, n: 4 }, { x: 1.98, y: 0.52, z: 1.34, n: 1 }],

  tubeLight: { z: 2.0, y: 2.44, length: 1.2 },
  fairyLights: { count: 34, y: 2.47 },
  fan: { x: -0.30, z: 2.05 },
  /** Switch plates that can be tapped. */
  switches: [{ wall: 'left' as Side, at: 3.42, y: 1.22 }],
};
export type RoomConfig = typeof ROOM;
