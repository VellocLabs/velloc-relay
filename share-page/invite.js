// The reader for invite codes: docs/invite-link.md, sections 1 to 3. Uses no
// DOM. `crypto.subtle` exists only on https pages and on localhost.

const PREFIX = /vshare([0-9]+)\./g;
const RUN = /[A-Za-z0-9_-]*/y;
const MAX_RUN = 4096;
const CHECK_BYTES = 4;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const BODY_FIELDS = ['r', 'i', 'k', 'f', 'c', 's'];
const SNAPSHOT_FIELDS = ['n', 'm', 'mc', 'a', 'u', 'e', 'p', 'ap'];
// `w`, what the sharer asks for, is there only when they ask for something, and
// `b` only when the allowance is a budget, which does not start again each day.
const OPTIONAL_FIELDS = { w: isAsks, b: isTrue };
const ASKS = ['system', 'device', 'country', 'ip'];
const MAX_TIME = 2 ** 40;

// Control characters, line and paragraph separators, direction marks, and
// surrogates without their other half.
const REJECTED_IN_NAME = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069\p{Surrogate}]/u;
// A character that can be seen.
const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\u2800]/u;

/**
 * Finds and reads the invite in a text.
 *
 * `code` is the part after `vshare1.` with anything that was dropped from its
 * end removed, `fields` is the body with binary values left as base64url.
 *
 * @param {string} text any text that may contain an invite
 * @param {number} now Unix seconds
 * @returns {Promise<
 *   | { result: 'ok', code: string, expired: boolean, fields: object }
 *   | { result: 'notAnInvite' | 'newerVersion' | 'incomplete' | 'invalid' }
 * >}
 */
export async function readInvite(text, now) {
  let first;
  for (const match of text.matchAll(PREFIX)) {
    const read = match[1] === '1' ? await readRun(runAt(text, match.index + match[0].length), now) : { result: 'newerVersion' };
    if (read.result === 'ok') return read;
    first ??= read;
  }
  return first ?? { result: 'notAnInvite' };
}

function runAt(text, index) {
  RUN.lastIndex = index;
  return RUN.exec(text)[0];
}

async function readRun(run, now) {
  if (run.length > MAX_RUN) return { result: 'invalid' };

  const code = run.endsWith('0') ? run : run.replace(/[-_]+$/, '');
  if (!code.endsWith('0')) return { result: 'incomplete' };
  const bytes = decodeBase64url(code.slice(0, -1));
  if (!bytes || bytes.length < CHECK_BYTES) return { result: 'incomplete' };

  const body = bytes.subarray(0, -CHECK_BYTES);
  const check = bytes.subarray(-CHECK_BYTES);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  if (check.some((byte, i) => byte !== hash[i])) return { result: 'incomplete' };

  const fields = readBody(body);
  if (!fields) return { result: 'invalid' };
  const { u, e } = fields.s;
  return { result: 'ok', code, expired: now > u || (e !== 0 && now > e), fields };
}

/** The bytes of base64url in canonical form without padding, or undefined. */
function decodeBase64url(text) {
  if (text.length % 4 === 1) return undefined;
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let length = 0;
  let held = 0;
  let bits = 0;
  for (const character of text) {
    const value = ALPHABET.indexOf(character);
    if (value === -1) return undefined;
    held = (held << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[length++] = held >> bits;
      held &= (1 << bits) - 1;
    }
  }
  return held === 0 ? bytes : undefined;
}

/** The body as an object if it is valid and in the exact form, or undefined. */
function readBody(bytes) {
  let text;
  let body;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  // The fields are checked to be in order, so writing the value back gives
  // the exact form.
  return isBody(body) && JSON.stringify(body) === text ? body : undefined;
}

function isBody(value) {
  return (
    hasFields(value, BODY_FIELDS) &&
    isBinary(value.r, 32) &&
    isBinary(value.i, 16) &&
    isBinary(value.k, 16) &&
    isBinary(value.f, 32) &&
    isBinary(value.c, 16) &&
    isSnapshot(value.s)
  );
}

function isSnapshot(value) {
  return (
    isObject(value) &&
    hasFields(value, [...SNAPSHOT_FIELDS, ...Object.keys(OPTIONAL_FIELDS).filter((field) => field in value)]) &&
    Object.entries(OPTIONAL_FIELDS).every(([field, isValid]) => !(field in value) || isValid(value[field])) &&
    isName(value.n, 40) &&
    Array.isArray(value.m) &&
    value.m.length <= 8 &&
    value.m.every((name) => isName(name, 80)) &&
    isInteger(value.mc, value.m.length, 1000) &&
    isInteger(value.a, 0, 100_000_000) &&
    isInteger(value.u, 1, MAX_TIME) &&
    (value.e === 0 || isInteger(value.e, value.u, MAX_TIME)) &&
    isInteger(value.p, 1, 8) &&
    typeof value.ap === 'boolean'
  );
}

/** Whether a value lists one or more of the things that can be asked for, once each and in their order. */
function isAsks(value) {
  return Array.isArray(value) && value.length > 0 && JSON.stringify(value) === JSON.stringify(ASKS.filter((ask) => value.includes(ask)));
}

function isTrue(value) {
  return value === true;
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value is an object with exactly these fields in this order. */
function hasFields(value, fields) {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === fields.length && keys.every((key, i) => key === fields[i]);
}

function isBinary(value, length) {
  return typeof value === 'string' && decodeBase64url(value)?.length === length;
}

/** Whether a value is a string of 1 to `max` code points that may be shown. */
function isName(value, max) {
  if (typeof value !== 'string' || REJECTED_IN_NAME.test(value) || !VISIBLE.test(value)) return false;
  const length = [...value].length;
  return length >= 1 && length <= max;
}

function isInteger(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}
