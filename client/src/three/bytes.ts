// Loads the files of the room and counts what has arrived. The 3D button fills up with it, so nobody on a slow
// connection wonders whether anything is happening.
import { state, useStore } from '../store.ts';

/** A file did not arrive. Then the connection is to blame, not the device. */
export class Missing extends Error {}

/** A phone loses its connection for a moment now and then, so every file gets three tries. */
async function tries<T>(url: string, read: (r: Response) => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try { const r = await fetch(url); if (!r.ok) throw new Error(`answer ${r.status}`); return await read(r); }
    catch (e) { if (n === 3) throw new Missing(`${url}: ${(e as Error).message}`); await new Promise((r) => setTimeout(r, n * 900)); }
  }
}
export const json = <T>(url: string): Promise<T> => tries(url, (r) => r.json() as Promise<T>);

let got = 0, sizes = 0;
export const bytes = (url: string): Promise<ArrayBuffer> => tries(url, async (r) => {
  const size = Number(r.headers.get('x-size'));
  if (!size || !r.body || state().ready3d) return r.arrayBuffer();
  const all = new Uint8Array(size), from = r.body.getReader(); let n = 0; sizes += size;
  try {
    for (let p = await from.read(); !p.done; p = await from.read()) {
      if (n + p.value.length > size) throw new Error('more than there should be');
      all.set(p.value, n); n += p.value.length; got += p.value.length;
      // The room, plus everybody at the table. What it really is becomes clear only bit by bit.
      const part = Math.min(0.96, got / Math.max(sizes, 4.9e6 + 1.27e6 * (state().view?.seats.length ?? 4)));
      if (part - state().part3d > 0.015) useStore.setState({ part3d: part });
    }
    if (n !== size) throw new Error('only a part of it');
    return all.buffer;
  } catch (e) { got -= n; sizes -= size; throw e; }
});
/** A picture, decoded beside the main work so nothing stutters. A missing optional one is null. */
export async function picture(url: string): Promise<ImageBitmap> { const b = await bytes(url); return createImageBitmap(new Blob([b]), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
