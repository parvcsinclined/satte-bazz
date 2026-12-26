// The one lamp that throws real shadows. tools/light.ts and the browser share these numbers: what the lamp gives here is left out there.
import type { RoomConfig } from './room.config.ts';
export const LAMP = { share: 0.6, angle: 1.12, penumbra: 0.8 };
export const lampAt = (C: RoomConfig, hw: number): [number, number, number] => [-hw + 0.12, C.tubeLight.y, C.tubeLight.z - 0.03];
export const lampTo = (C: RoomConfig): [number, number, number] => [C.table.x + 0.15, 0.72, C.table.z + 0.05];
/** How strongly the lamp shines in a direction (0 to 1), the same formula that three.js uses. */
export function cone(dx: number, dy: number, dz: number, C: RoomConfig, hw: number): number {
  const a = lampAt(C, hw), b = lampTo(C), ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2], c = (dx * ax + dy * ay + dz * az) / Math.hypot(ax, ay, az), lo = Math.cos(LAMP.angle), hi = Math.cos(LAMP.angle * (1 - LAMP.penumbra)), t = Math.min(1, Math.max(0, (c - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}
/** Changes exactly when the light has to be worked out again. Pictures and small things do not matter. */
export function lightKey(C: RoomConfig): string {
  const text = JSON.stringify([C.size, C.colours, C.study, C.roomDoor, C.window, C.beds, C.wardrobes, C.table, C.tubeLight, C.fairyLights, C.things.filter((t) => t.screen === 'code'), LAMP]);
  let a = 0x811c9dc5, b = 0x1000193; for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b + text.charCodeAt(i), 2654435761) ^ (b >>> 13); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
