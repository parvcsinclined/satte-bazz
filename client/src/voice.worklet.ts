// The part of the voices that runs on the browser's own audio thread, so a busy screen never makes them stutter.
import { VOICE_BLOCK, VOICE_RATE } from '../../shared/voice.ts';

declare const sampleRate: number;
declare function registerProcessor(name: string, c: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort }

/** Takes away what is too high for the lower sample rate, otherwise it comes back as a hiss. */
class LowPass {
  private readonly c: number[]; private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(freq: number, q: number) { const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate, a = Math.sin(w) / (2 * q), k = Math.cos(w), n = 1 + a; this.c = [(1 - k) / 2 / n, (1 - k) / n, (1 - k) / 2 / n, (-2 * k) / n, (1 - a) / n]; }
  run(x: number): number { const [b0, b1, b2, a1, a2] = this.c, y = b0 * x + b1 * this.x1 + b2 * this.x2 - a1 * this.y1 - a2 * this.y2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y; }
}

/** Microphone: turns whatever the device delivers into blocks of 16 kHz. */
class Mic extends AudioWorkletProcessor {
  private readonly low = [new LowPass(7000, 0.541), new LowPass(7000, 1.307)];
  private block = new Float32Array(VOICE_BLOCK); private n = 0; private at = 0; private before = 0;
  process(inputs: Float32Array[][]): boolean {
    const x = inputs[0]?.[0], step = sampleRate / VOICE_RATE;
    if (x) for (let i = 0; i < x.length; i++) {
      const y = this.low[1].run(this.low[0].run(x[i]));
      for (; this.at < 1; this.at += step) {
        this.block[this.n++] = this.before + (y - this.before) * this.at;
        if (this.n === VOICE_BLOCK) { this.port.postMessage(this.block, [this.block.buffer]); this.block = new Float32Array(VOICE_BLOCK); this.n = 0; }
      }
      this.at -= 1; this.before = y;
    }
    return true;
  }
}

/** One speaker: keeps a little in store against an uneven connection, as little as possible. */
class Ear extends AudioWorkletProcessor {
  private readonly q = new Float32Array(1 << 15); private readonly low = new LowPass(7200, 0.707);
  private put = 0; private get = 0; private on = false; private ending = false; private gone = false; private loud = 0;
  /** how much has to be in store before it starts, in samples. Grows when it was not enough, and slowly shrinks again */
  private want = 0.08 * VOICE_RATE;
  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<{ x: Float32Array; last: boolean } | null>) => {
      if (!data) { this.gone = true; return; }
      const { x, last } = data, m = this.q.length - 1;
      // Too far behind: a jump is better than an answer that comes late.
      if (this.put - this.get > 0.5 * VOICE_RATE) this.get = this.put - this.want;
      for (let i = 0; i < x.length; i++) this.q[(this.put + i) & m] = x[i];
      this.put += x.length; this.ending = last;
    };
  }
  process(_: unknown, outputs: Float32Array[][]): boolean {
    const out = outputs[0][0], m = this.q.length - 1, step = VOICE_RATE / sampleRate, q = this.q;
    for (let i = 0; i < out.length; i++) {
      const have = this.put - this.get;
      if (!this.on && have > 4 && (have >= this.want || this.ending)) this.on = true;
      if (this.on && have < 4) { this.on = false; this.want = this.ending ? Math.max(0.06 * VOICE_RATE, this.want * 0.92) : Math.min(0.28 * VOICE_RATE, this.want * 1.5); this.ending = false; }
      this.loud += ((this.on ? 1 : 0) - this.loud) * 0.01;
      let y = 0;
      if (this.on) {
        const k = Math.floor(this.get), t = this.get - k, a = q[(k - 1) & m], b = q[k & m], c = q[(k + 1) & m], d = q[(k + 2) & m];
        y = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        // A little faster when more is waiting than needed. Nobody hears four percent.
        this.get += step * (have > this.want * 2 ? 1.04 : 1);
      }
      out[i] = this.low.run(y) * this.loud;
    }
    return !this.gone;
  }
}
registerProcessor('mic', Mic);
registerProcessor('ear', Ear);
