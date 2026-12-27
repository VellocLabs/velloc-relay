// The encoding rules of PROTOCOL.md section 0: canonical base64url values of
// fixed length, SHA-256 over decoded bytes, and relay messages with exactly
// the listed fields.
import { createHash } from 'node:crypto';

export const TOKEN_BYTES = 32;
export const KNOCK_BYTES = 16;
export const HASH_BYTES = 32;

const BASE64URL = /^[A-Za-z0-9_-]*$/;

// Decodes unpadded base64url that encodes exactly `byteLength` bytes in
// canonical form. Returns the bytes, or null for anything else.
export function decodeBase64url(text, byteLength) {
  if (typeof text !== 'string') return null;
  if (text.length !== Math.ceil((byteLength * 4) / 3)) return null;
  if (!BASE64URL.test(text)) return null;
  const bytes = Buffer.from(text, 'base64url');
  // Re-encoding differs from the input exactly when unused trailing bits
  // were set.
  if (bytes.length !== byteLength || bytes.toString('base64url') !== text) {
    return null;
  }
  return bytes;
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest();
}

// Parses the text of a relay message. Returns the object if it is a JSON
// object with a string `t`, or null.
export function parseRelayMessage(data) {
  let message;
  try {
    message = JSON.parse(data.toString('utf8'));
  } catch {
    return null;
  }
  if (message === null || typeof message !== 'object' || Array.isArray(message)) {
    return null;
  }
  return typeof message.t === 'string' ? message : null;
}

// True if `message` has type `t` and exactly the fields `t` and `field`.
function isExactly(message, t, field) {
  return message.t === t && Object.keys(message).length === 2 && Object.hasOwn(message, field);
}

// Returns the token bytes of a well-formed `auth` message, or null.
export function readAuth(message) {
  return isExactly(message, 'auth', 'token') ? decodeBase64url(message.token, TOKEN_BYTES) : null;
}

// Returns the knock value bytes of a well-formed `knock` message, or null.
export function readKnock(message) {
  return isExactly(message, 'knock', 'value') ? decodeBase64url(message.value, KNOCK_BYTES) : null;
}

// Returns the hashes of a well-formed `knocks` message with at most
// `maxEntries` entries as a Set of their canonical text, or null. Canonical
// text is unique per value, so comparing it compares the bytes.
export function readKnocks(message, maxEntries) {
  if (!isExactly(message, 'knocks', 'set')) return null;
  const { set } = message;
  if (!Array.isArray(set) || set.length > maxEntries) return null;
  const hashes = new Set();
  for (const entry of set) {
    if (decodeBase64url(entry, HASH_BYTES) === null) return null;
    hashes.add(entry);
  }
  return hashes;
}
