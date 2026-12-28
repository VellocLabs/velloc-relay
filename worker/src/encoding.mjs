// The encoding rules of PROTOCOL.md section 0: canonical base64url values of
// fixed length, SHA-256 over decoded bytes, and relay messages with exactly
// the listed fields.

export const TOKEN_BYTES = 32;
export const KNOCK_BYTES = 16;
export const HASH_BYTES = 32;

const BASE64URL = /^[A-Za-z0-9_-]*$/;

// Unpadded base64url of `bytes`.
export function encodeBase64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

// Decodes unpadded base64url that encodes exactly `byteLength` bytes in
// canonical form. Returns the bytes, or null for anything else.
export function decodeBase64url(text, byteLength) {
  if (typeof text !== 'string') return null;
  if (text.length !== Math.ceil((byteLength * 4) / 3)) return null;
  if (!BASE64URL.test(text)) return null;
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  if (binary.length !== byteLength) return null;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) bytes[i] = binary.charCodeAt(i);
  // Re-encoding differs from the input exactly when unused trailing bits
  // were set.
  return encodeBase64url(bytes) === text ? bytes : null;
}

// The bytes a room is written as in a route: 64 hexadecimal characters.
export function decodeHex(text) {
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function encodeHex(bytes) {
  let text = '';
  for (const byte of bytes) text += byte.toString(16).padStart(2, '0');
  return text;
}

export async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

// True if `text` takes at most `limit` bytes as UTF-8.
export function fitsUtf8(text, limit) {
  // Every UTF-16 code unit becomes one to three bytes.
  if (text.length > limit) return false;
  if (text.length * 3 <= limit) return true;
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit < 0xdc00 && isLowSurrogate(text.charCodeAt(i + 1))) {
      // A surrogate pair is one character of four bytes.
      bytes += 4;
      i += 1;
    } else bytes += 3;
    if (bytes > limit) return false;
  }
  return true;
}

function isLowSurrogate(unit) {
  return unit >= 0xdc00 && unit < 0xe000;
}

// Parses the text of a relay message. Returns the object if it is a JSON
// object with a string `t`, or null.
export function parseRelayMessage(text) {
  let message;
  try {
    message = JSON.parse(text);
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

// Reads a well-formed `knock` message. Returns { value, where }: the bytes of
// the knock value, and whether the client asks where it connects from; or null.
export function readKnock({ where, ...message }) {
  if (where !== undefined && where !== true) return null;
  const value = isExactly(message, 'knock', 'value') ? decodeBase64url(message.value, KNOCK_BYTES) : null;
  return value && { value, where: where === true };
}

// Reads a well-formed `knocks` message with at most `maxEntries` entries in
// its two lists together. Returns { admitted, paused }, each a Map from the
// canonical text of a hash to its bytes, or null. Canonical text is unique per
// value, so comparing it compares the bytes. A hash in both lists is only in
// `paused`.
export function readKnocks(message, maxEntries) {
  const { t, set, paused: held = [], ...rest } = message;
  if (t !== 'knocks' || Object.keys(rest).length > 0) return null;
  if (!Array.isArray(set) || !Array.isArray(held) || set.length + held.length > maxEntries) return null;
  const admitted = readHashes(set);
  const paused = readHashes(held);
  if (!admitted || !paused) return null;
  for (const hash of paused.keys()) admitted.delete(hash);
  return { admitted, paused };
}

function readHashes(entries) {
  const hashes = new Map();
  for (const entry of entries) {
    const bytes = decodeBase64url(entry, HASH_BYTES);
    if (bytes === null) return null;
    hashes.set(entry, bytes);
  }
  return hashes;
}
