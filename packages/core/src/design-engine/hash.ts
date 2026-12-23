import { canonicalJson } from './canonical-json.js';
import type { DesignResult } from './spi.js';

const OFFSET_BASIS = 0xcbf29ce484222325n;
const PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;

/** UTF-8 bytes, hand-rolled because the pure core has no TextEncoder in its lib. */
function* utf8(s: string): Generator<number> {
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x80) {
      yield c;
    } else if (c < 0x800) {
      yield 0xc0 | (c >> 6);
      yield 0x80 | (c & 0x3f);
    } else if (c < 0x10000) {
      yield 0xe0 | (c >> 12);
      yield 0x80 | ((c >> 6) & 0x3f);
      yield 0x80 | (c & 0x3f);
    } else {
      yield 0xf0 | (c >> 18);
      yield 0x80 | ((c >> 12) & 0x3f);
      yield 0x80 | ((c >> 6) & 0x3f);
      yield 0x80 | (c & 0x3f);
    }
  }
}

/** FNV-1a 64-bit over the UTF-8 bytes of `s`, as 16 hex chars. */
export function fnv1a64(s: string): string {
  let h = OFFSET_BASIS;
  for (const b of utf8(s)) h = ((h ^ BigInt(b)) * PRIME) & MASK;
  return h.toString(16).padStart(16, '0');
}

/** Same result → same hash, in the browser worker and on the server. */
export function resultHash(r: DesignResult): string {
  return fnv1a64(canonicalJson(r));
}
