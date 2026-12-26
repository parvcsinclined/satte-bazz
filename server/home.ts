// The fixed address: the pages are on Vercel, the dealer is this laptop. At every start it says there where it can be reached.
export interface HomeAt { url: string; key: string }

export class Home {
  readonly url: string;
  /** Vercel knows the way to this laptop, so the fixed address works right now. */
  live = false;
  onChange: () => void = () => {};
  private readonly key: string;
  private want: string | null = null;
  private turn = 0;
  private timer: NodeJS.Timeout | null = null;
  constructor(at: HomeAt) { this.url = at.url.replace(/\/+$/, ''); this.key = at.key; }

  /** `to`: the link of this laptop, null = closed. Goes on trying until Vercel has it. */
  async tell(to: string | null): Promise<void> {
    if (to === this.want && (this.live || this.timer || !to)) return;
    this.want = to; const turn = ++this.turn;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.set(false);
    const ok = await fetch(`${this.url}/api/where`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: this.key, url: to }), signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
    if (turn !== this.turn) return;
    if (ok) this.set(!!to); else if (to) { this.timer = setTimeout(() => { this.timer = null; void this.tell(to); }, 15_000); this.timer.unref(); }
  }
  private set(live: boolean): void { if (live !== this.live) { this.live = live; this.onChange(); } }
}
