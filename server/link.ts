// The link that works everywhere, on any phone and in any network. It is switched on and off inside the game, on the
// laptop the game runs on, and remembers that for the next time.
import type { LinkBy, LinkState } from '../shared/protocol.ts';
import { Later, fetchCloudflared, findCloudflared, viaCloudflare, viaSsh, type Tunnel } from './tunnel.ts';

export type Way = (port: number, down: () => void, tell: (s: Partial<LinkState>) => void) => Promise<Tunnel>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = <T>(url: string, ms: number, headers = {}): Promise<T | null> => fetch(url, { headers, signal: AbortSignal.timeout(ms) }).then((r) => r.json() as Promise<T>).catch(() => null);

const cloudflare: Way = async (port, down, tell) => {
  let bin = await findCloudflared();
  if (!bin) { let last = 0; tell({ step: 'fetch', part: 0 }); bin = await fetchCloudflared((part) => { if (part - last >= 0.01) tell({ part: last = part }); }); }
  tell({ step: 'open' });
  return viaCloudflare(bin, port, down);
};
const ssh: Way = (port, down) => viaSsh(port, down);

/**
 * A name service that is asked for a new name too early says "there is no such page", and keeps saying so for up to a
 * minute. Cloudflare has three public ones, each with a memory of its own, and a new connection mostly reaches yet
 * another memory. So every question goes to the next one, over a connection of its own.
 */
const NAMES = ['cloudflare-dns.com', 'security.cloudflare-dns.com', 'family.cloudflare-dns.com'];
const asked = (host: string) => async (n: number): Promise<boolean | null> => {
  const a = await json<{ Answer?: unknown[] }>(`https://${NAMES[n % NAMES.length]}/dns-query?name=${host}&type=A`, 4000, { accept: 'application/dns-json', connection: 'close' });
  return a && !!a.Answer?.length;
};
/** Waits until two of them know the name, or until it is clear that this network lets nobody ask. */
export async function known(ask: (n: number) => Promise<boolean | null>, go: () => boolean, pace = 1200): Promise<void> {
  for (let n = 0, yes = 0, mute = 0; go(); n++) {
    const a = await ask(n); if (a) yes++; else if (a === null) mute++;
    if (yes === 2 || mute === 3) return;
    await sleep(a ? pace / 4 : pace);
  }
}
/** Longer than a wrong answer can last. Whoever gives up earlier throws away a link that is about to work, and there are only a few in an hour. */
const PATIENCE = 100_000;

/**
 * A new address needs a moment until the whole internet knows it. A phone that asks too early keeps the wrong answer for
 * a while, and in many hostels one name service answers for the whole building. So nobody sees the link before it really
 * leads to this game.
 */
async function works(url: string, run: string, patience: number, go: () => boolean): Promise<boolean> {
  const end = Date.now() + patience, on = () => go() && Date.now() < end;
  if (url.startsWith('https:')) {
    // Asked at once, everybody says no. A few seconds later the first answer is mostly right.
    await sleep(3000); await known(asked(new URL(url).hostname), on);
    // The name service of this Wi-Fi is asked only now, and its first answer has to be the right one.
    await sleep(1000);
  }
  while (on()) {
    if ((await json<{ run?: string }>(`${url}/api/info`, 7000))?.run === run) return true;
    await sleep(900);
  }
  return false;
}

const internet = async (): Promise<boolean> => (await json('https://cloudflare-dns.com/dns-query?name=cloudflare.com&type=A', 5000, { accept: 'application/dns-json' })) !== null;

export interface LinkOptions { ways?: Partial<Record<LinkBy, Way>>; /** milliseconds */ patience?: number; pause?: number; beat?: number; internet?: () => Promise<boolean>; /** called when it is switched on or off */ remember?: (by: LinkBy | null) => void }
/** After so many attempts in a row, or after so long, it says what is wrong. */
const ROUNDS = 4, LONG = 150_000;
const OFF: LinkState = { step: 'off', by: 'cloudflare', url: null, part: 0, why: null, until: null };
export class Link {
  state: LinkState = OFF;
  /** where the game answers, and by what it can be recognised */
  private to = { port: 0, run: '', used: () => false };
  private turn = 0;
  private tunnel: Tunnel | null = null;
  private readonly o: LinkOptions;
  private readonly watchers: ((s: LinkState) => void)[] = [];
  constructor(o: LinkOptions = {}) { this.o = o; }

  /** `used`: is somebody connected through the link right now? */
  attach(port: number, run: string, used: () => boolean = () => false): void { this.to = { port, run, used }; }
  watch(f: (s: LinkState) => void): void { this.watchers.push(f); }
  /** Only ever through the service that was chosen, never quietly through another one. */
  on(by: LinkBy = 'cloudflare'): void {
    if (this.state.step !== 'off' && this.state.step !== 'fail') return;
    // Somebody who only does not want to wait this time gets the usual service again next time.
    if (!this.state.until || by === this.state.by) this.o.remember?.(by);
    void this.connect(by);
  }
  off(): void { this.o.remember?.(null); this.stop(); }
  /** For the end of the program: closes the link, but the next start opens it again. */
  stop(): void { this.turn++; this.tunnel?.stop(); this.tunnel = null; this.tell(OFF); }

  private tell(s: Partial<LinkState>): void { this.state = { ...this.state, ...s }; for (const f of this.watchers) f(this.state); }
  private async connect(by: LinkBy): Promise<void> {
    const turn = ++this.turn, mine = () => this.turn === turn, tell = (s: Partial<LinkState>) => { if (mine()) this.tell(s); }, way = this.o.ways?.[by] ?? { cloudflare, ssh }[by];
    tell({ ...OFF, step: 'open', by });
    for (let round = 1, since = Date.now(); ; round++) {
      let why: string, soon = true, until = 0;
      try {
        // Cut from outside: a new link has to be made, and it gets a new address.
        const t = await way(this.to.port, () => { if (mine()) { this.tunnel = null; void this.connect(by); } }, round > ROUNDS ? () => {} : tell);
        if (!mine()) return t.stop();
        this.tunnel = t;
        if (await works(t.url, this.to.run, this.o.patience ?? PATIENCE, mine)) { tell({ step: 'on', url: t.url, why: null, until: null }); return void this.guard(turn, by, t.url); }
        if (!mine()) return;
        this.tunnel = null; t.stop(); why = `${t.by} gave a link, but it does not lead here`;
      } catch (e) { why = (e as Error).message; if (e instanceof Later) { soon = false; until = e.until; } }
      // Then it says why, and goes on trying quietly. The Wi-Fi may come back, and nobody has to press anything for that.
      if (!soon || Date.now() - since > LONG) round = Math.max(round, ROUNDS);
      if (round >= ROUNDS && (this.state.step !== 'fail' || this.state.why !== why || until)) tell({ step: 'fail', url: null, why, until: until || null });
      if (until) {
        // In short steps, so that a laptop that slept in between wakes up in time.
        for (const end = until + (this.o.pause ?? 3000); mine() && Date.now() < end;) await sleep(Math.min(15_000, end - Date.now()));
        tell({ step: 'open', why: null, until: null }); round = 0; since = Date.now();
        if (mine()) continue; else return;
      }
      await sleep((this.o.pause ?? 3000) * (round < ROUNDS ? round : soon ? 20 : 40));
      if (!mine()) return;
    }
  }
  /** A link can also die quietly, for example while the laptop sleeps with its lid closed. Then a new one is made. */
  private async guard(turn: number, by: LinkBy, url: string): Promise<void> {
    const beat = this.o.beat ?? 30_000;
    for (let bad = 0; bad < 5;) {
      await sleep(bad ? beat / 6 : beat);
      if (this.turn !== turn) return;
      // Somebody plays through it: then it is fine, even if this laptop itself has trouble finding it.
      if (this.to.used() || (await json<{ run?: string }>(`${url}/api/info`, 8000))?.run === this.to.run) bad = 0;
      // Without internet there is nothing to repair. The same link works again as soon as it is back.
      else if (await (this.o.internet ?? internet)()) bad++;
    }
    if (this.turn !== turn) return;
    this.tunnel?.stop(); this.tunnel = null;
    void this.connect(by);
  }
}
