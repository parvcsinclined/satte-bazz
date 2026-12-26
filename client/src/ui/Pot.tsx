import type { HandView } from '../../../shared/protocol.ts';
import { fmt, short } from '../store.ts';

/** What is in the middle. In the gold of the raise button, so nobody has to look for it. */
export const Pot = ({ h, small }: { h: HandView; small: boolean }) => <span className="pot-pill"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" strokeWidth="3.4" strokeDasharray="4.82 4.82" /><circle cx="12" cy="12" r="5.6" fill="currentColor" /></svg><i>Pot</i><b>{(h.total < (small ? 100_000 : 10_000_000) ? fmt : short)(h.total)}</b></span>;
