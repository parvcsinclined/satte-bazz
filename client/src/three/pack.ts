// Reads the files of the people: one line of names, then plain numbers (written by tools/models/store.mjs).
export type Numbers = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Float32Array;
const TYPES = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Float32Array };
export interface Pack<T> { info: T; a: Record<string, Numbers> }
export function unpack<T>(buf: ArrayBuffer): Pack<T> {
  const [magic, n] = new Uint32Array(buf, 0, 2); if (magic !== 0x32424153) throw new Error('Damaged character file');
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))) as T & { arrays: Record<string, [keyof typeof TYPES, number, number]> }, a: Record<string, Numbers> = {};
  for (const [k, [t, at, len]] of Object.entries(info.arrays)) a[k] = new TYPES[t](buf, 8 + n + at, len) as Numbers;
  return { info, a };
}
