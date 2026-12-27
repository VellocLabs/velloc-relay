// Writes invite codes for the tests, valid or broken on purpose.

import { createHash } from 'node:crypto';

const binary = (length, start) => Buffer.from(Array.from({ length }, (_, i) => (start + i * 7) % 256)).toString('base64url');

/** A valid snapshot with invented names; `changes` replaces fields. */
export function snapshot(changes = {}) {
  return {
    n: 'Mira',
    m: ['Alder Large', 'Alder Small'],
    mc: 2,
    a: 50_000,
    u: 1_800_000_000,
    e: 0,
    p: 3,
    ap: false,
    ...changes,
  };
}

/** A valid body around a snapshot; `changes` replaces fields. */
export function body(s = snapshot(), changes = {}) {
  return { r: binary(32, 1), i: binary(16, 50), k: binary(16, 90), f: binary(32, 130), c: binary(16, 200), s, ...changes };
}

/** The part after `vshare1.` for a body given as an object, text or bytes. */
export function codeFor(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
  const check = createHash('sha256').update(bytes).digest().subarray(0, 4);
  return `${Buffer.concat([bytes, check]).toString('base64url')}0`;
}
