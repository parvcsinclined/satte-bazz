// Hole cards travel sealed: encrypted for one device only, so watching the hostel Wi-Fi shows nothing.
// A player is known by a public key. The private half never leaves the device, so a seat cannot be stolen either.
import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { b64, concat, fromUtf8, randomBytes, unb64, utf8 } from './bytes.ts';

export interface KeyPair { secret: string; pub: string }

export function newKeys(): KeyPair {
  const secret = x25519.utils.randomSecretKey();
  return { secret: b64(secret), pub: b64(x25519.getPublicKey(secret)) };
}
export const playerIdOf = (pub: string): string => b64(sha256(utf8(`player:${pub}`))).replace(/[-_]/g, 'x').slice(0, 12);

export function sharedKey(secret: string, otherPub: string, nonce: string): Uint8Array {
  const dh = x25519.getSharedSecret(unb64(secret), unb64(otherPub));
  return hmac(sha256, utf8(`satte-bazz:${nonce}`), dh);
}
export const proveKey = (key: Uint8Array): string => b64(hmac(sha256, key, utf8('i hold this key')));

export function seal(key: Uint8Array, value: unknown): string {
  const nonce = randomBytes(24);
  return b64(concat(nonce, xchacha20poly1305(key, nonce).encrypt(utf8(JSON.stringify(value)))));
}
export function unseal<T>(key: Uint8Array, box: string): T | null {
  try {
    const raw = unb64(box);
    return JSON.parse(fromUtf8(xchacha20poly1305(key, raw.slice(0, 24)).decrypt(raw.slice(24)))) as T;
  } catch { return null; }
}
/** The same for raw bytes: voices. */
export function sealBytes(key: Uint8Array, data: Uint8Array): Uint8Array { const nonce = randomBytes(24); return concat(nonce, xchacha20poly1305(key, nonce).encrypt(data)); }
export function openBytes(key: Uint8Array, box: Uint8Array): Uint8Array | null { try { return xchacha20poly1305(key, box.subarray(0, 24)).decrypt(box.subarray(24)); } catch { return null; } }
