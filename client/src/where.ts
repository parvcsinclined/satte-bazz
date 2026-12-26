// Only for the pages on Vercel: finds the laptop that deals the cards. Everywhere else the page comes from that laptop itself.
declare const __HOSTED__: boolean;
const ask = async (): Promise<string | null> => { try { return ((await (await fetch('/api/where')).json()) as { url: string | null }).url; } catch { return null; } };
const answers = async (url: string): Promise<boolean> => { try { return (await fetch(`${url}/api/info`, { cache: 'no-store', signal: AbortSignal.timeout?.(6000) })).ok; } catch { return false; } };
const rest = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function find(): Promise<string> {
  for (;;) {
    const url = await ask();
    if (url && await answers(url)) return url;
    (window as { satteWaits?: boolean }).satteWaits = true;
    const p = document.getElementById('boot'); if (p) p.textContent = 'The game is closed right now. Ask your host to open Satte Bazz on their computer. This page opens by itself then.';
    await rest(5000);
  }
}
export const dealer: string | undefined = __HOSTED__ ? await find() : undefined;

/** The connection is gone. After a restart the laptop has another address, and only a fresh page can go there. */
let looking = false;
export async function lookAgain(gone: () => boolean): Promise<void> {
  if (!dealer || looking) return;
  looking = true;
  while (await rest(6000), gone()) { const url = await ask(); if (url && url !== dealer && await answers(url)) { location.reload(); break; } }
  looking = false;
}
