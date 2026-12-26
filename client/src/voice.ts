// Talking at the table. The microphone stays off until somebody taps it, and then only what is really said is sent.
import { VoiceCoder, decodeVoice, type VoicePacket } from '../../shared/voice.ts';
import { audio, unlock } from './sound.ts';
import { net, state, toast, useStore } from './store.ts';
import worklet from './voice.worklet.ts?worker&url';

let loaded: Promise<void> | null = null, ready = false;
async function engine(): Promise<AudioContext | null> {
  const c = audio();
  if (!c?.audioWorklet) return null;
  await (loaded ??= c.audioWorklet.addModule(worklet).then(() => { ready = true; }));
  return c;
}

// ---- who is talking right now
const quiet = new Map<string, ReturnType<typeof setTimeout>>();
function talks(id: string, on: boolean): void {
  clearTimeout(quiet.get(id));
  if (on) quiet.set(id, setTimeout(() => talks(id, false), 600)); else quiet.delete(id);
  if (!!state().talking[id] !== on) useStore.setState(({ talking: { [id]: _, ...rest } }) => ({ talking: on ? { ...rest, [id]: true } : rest }));
}

// ---- hearing
interface Ear { node: AudioWorkletNode; pan: StereoPannerNode; idle: ReturnType<typeof setTimeout> }
const ears = new Map<string, Ear>();
let early: [string, VoicePacket][] = [], told = false;
/** The next player is on your left, the one before you on your right. */
const side = (id: string): number => { const v = state().view, s = v?.seats.find((q) => q.id === id); if (!v || !s || v.me.seat < 0) return 0; return -Math.cos((Math.PI * (((s.seat - v.me.seat + 9) % 9) - 0.5)) / 8) * 0.6; };
function away(id: string): void { const e = ears.get(id); if (!e) return; clearTimeout(e.idle); e.node.port.postMessage(null); e.node.disconnect(); e.pan.disconnect(); ears.delete(id); }
function hear(c: AudioContext, id: string, { x, last }: VoicePacket): void {
  let e = ears.get(id);
  if (!e) { e = { node: new AudioWorkletNode(c, 'ear', { numberOfInputs: 0, outputChannelCount: [1] }), pan: c.createStereoPanner(), idle: setTimeout(() => {}, 0) }; e.node.connect(e.pan).connect(c.destination); ears.set(id, e); }
  clearTimeout(e.idle); e.idle = setTimeout(() => away(id), 20_000);
  e.pan.pan.setTargetAtTime(side(id), c.currentTime, 0.05);
  e.node.port.postMessage({ x, last }, [x.buffer]);
}
net.onVoice = (from, data) => {
  const p = decodeVoice(data), c = audio();
  if (!p || !state().prefs.voices || state().talkers[from] === 'off') return;
  if (!state().talkers[from]) useStore.setState(({ talkers }) => ({ talkers: { ...talkers, [from]: 'on' } }));
  talks(from, !p.last);
  if (!c || c.state !== 'running') return;
  if (!c.audioWorklet) { if (!told) { told = true; toast('Somebody is talking. To hear voices, open the game through the link for everyone.'); } return; }
  if (ready) return hear(c, from, p);
  if (early.length < 50) early.push([from, p]);
  if (!loaded) void engine().then(() => { for (const [id, q] of early) hear(c, id, q); early = []; }, () => { loaded = null; early = []; });
};

/** One loud fan next to a microphone: only you stop hearing that person. */
export function silence(id: string, off: boolean): void { useStore.setState(({ talkers }) => ({ talkers: { ...talkers, [id]: off ? 'off' : 'on' } })); if (off) { away(id); talks(id, false); } }

// ---- talking
let stream: MediaStream | null = null, source: MediaStreamAudioSourceNode | null = null, node: AudioWorkletNode | null = null, coder = new VoiceCoder(), rest: ReturnType<typeof setTimeout>;
/** loudness of the room without anybody talking, blocks until the end of a sentence, and the block before, or the first letter would be missing */
let floor = 0.003, more = 0, before: Float32Array | null = null;
function block(x: Float32Array): void {
  if (state().mic !== 'on') return;
  let sum = 0; for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  const loud = Math.sqrt(sum / x.length), speaks = loud > Math.max(0.006, floor * 3.2);
  floor = loud < floor ? floor * 0.7 + loud * 0.3 : Math.min(0.02, floor * 1.004);
  if (speaks) { if (!more && before) net.voice(coder.encode(before, false)); more = 10; }
  if (more) { more--; net.voice(coder.encode(x, !more)); talks(net.id, more > 0); }
  before = more ? null : x;
}
function hush(): void { if (more) { more = 0; net.voice(coder.encode(new Float32Array(640), true)); } before = null; talks(net.id, false); }
/** Gives the microphone back, so the browser stops showing that it is in use. */
function release(): void { source?.disconnect(); node?.disconnect(); for (const t of stream?.getTracks() ?? []) t.stop(); stream = null; source = null; node = null; session('auto'); }
/** Tells an iPhone that talking and hearing happen at the same time. */
const session = (type: string): void => { const s = (navigator as { audioSession?: { type: string } }).audioSession; if (s) try { s.type = type; } catch { /* not known here */ } };

async function open(): Promise<string | null> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return 'Talking needs the secure link. Open the game through the link for everyone.';
  session('play-and-record');
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  catch (e) { session('auto'); return (e as Error).name === 'NotAllowedError' ? 'The microphone is blocked. Allow it next to the address of the page.' : 'No microphone was found.'; }
  unlock();
  const c = await engine().catch(() => null);
  if (!c) { release(); return 'Talking does not work in this browser.'; }
  source = c.createMediaStreamSource(stream); node = new AudioWorkletNode(c, 'mic', { numberOfOutputs: 0 }); node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => block(data); source.connect(node);
  // Unplugged, or taken away by a phone call.
  const mine = stream; mine.getAudioTracks()[0]?.addEventListener('ended', () => { if (stream === mine) { hush(); release(); useStore.setState({ mic: 'mute' }); } });
  return null;
}
let hinted = false;
export async function tapMic(): Promise<void> {
  const { mic } = state(); clearTimeout(rest);
  if (mic === 'ask') return;
  if (mic === 'on') { useStore.setState({ mic: 'mute' }); hush(); rest = setTimeout(release, 60_000); return; }
  if (!stream) { useStore.setState({ mic: 'ask' }); const why = await open(); if (why || !state().view) { release(); useStore.setState({ mic }); if (why) toast(why, true); return; } }
  coder = new VoiceCoder(); more = 0; before = null; floor = 0.003;
  useStore.setState({ mic: 'on' });
  if (!hinted) { hinted = true; toast('The table hears you. In the same room, better leave it off.'); }
}
// Away from the table nobody listens and nobody is heard.
useStore.subscribe((s, old) => { if (old.view && !s.view) { clearTimeout(rest); hush(); release(); for (const id of [...ears.keys()]) away(id); useStore.setState({ mic: 'no', talking: {}, talkers: {} }); } });
