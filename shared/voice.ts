// Voices in small packets: 16 000 samples a second, 4 bits each (IMA ADPCM), 40 ms at a time. That is about 80 kbit/s, clear
// enough for talking, and it runs in every browser. Each packet can be understood on its own.
export const VOICE_RATE = 16_000, VOICE_BLOCK = 640, VOICE_MAX = 5 + VOICE_BLOCK / 2;

const STEP = Int16Array.from({ length: 89 }, (_, i) => [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767][i]);
const TURN = [-1, -1, -1, -1, 2, 4, 6, 8];
const range = (n: number, a: number, b: number) => (n < a ? a : n > b ? b : n);

/** What the other side will hear after this code. Both sides have to calculate exactly the same. */
function follow(s: { at: number; i: number }, code: number): void {
  const step = STEP[s.i]; let d = step >> 3;
  if (code & 4) d += step; if (code & 2) d += step >> 1; if (code & 1) d += step >> 2;
  s.at = range(s.at + (code & 8 ? -d : d), -32768, 32767); s.i = range(s.i + TURN[code & 7], 0, 88);
}
/** Keeps its place between packets, so there is no click where one ends and the next begins. */
export class VoiceCoder {
  private readonly s = { at: 0, i: 0 };
  private no = 0;
  /** `x`: VOICE_BLOCK samples from -1 to 1. `last`: the end of what was said. */
  encode(x: Float32Array, last: boolean): Uint8Array {
    const out = new Uint8Array(VOICE_MAX), s = this.s;
    out[0] = this.no = (this.no + 1) & 255; out[1] = last ? 1 : 0; out[2] = s.at & 255; out[3] = (s.at >> 8) & 255; out[4] = s.i;
    for (let k = 0; k < VOICE_BLOCK; k++) {
      const step = STEP[s.i]; let d = range(Math.round(x[k] * 32767), -32768, 32767) - s.at, code = 0;
      if (d < 0) { code = 8; d = -d; }
      if (d >= step) { code |= 4; d -= step; } if (d >= step >> 1) { code |= 2; d -= step >> 1; } if (d >= step >> 2) code |= 1;
      follow(s, code); out[5 + (k >> 1)] |= k & 1 ? code << 4 : code;
    }
    return out;
  }
}
export interface VoicePacket { no: number; last: boolean; x: Float32Array }
export function decodeVoice(b: Uint8Array): VoicePacket | null {
  if (b.length !== VOICE_MAX || b[4] > 88) return null;
  const s = { at: ((b[2] | (b[3] << 8)) << 16) >> 16, i: b[4] }, x = new Float32Array(VOICE_BLOCK);
  for (let k = 0; k < VOICE_BLOCK; k++) { follow(s, (b[5 + (k >> 1)] >> (k & 1 ? 4 : 0)) & 15); x[k] = s.at / 32768; }
  return { no: b[0], last: (b[1] & 1) === 1, x };
}
