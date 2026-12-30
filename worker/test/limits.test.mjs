// The settings of the Worker and the helpers the room relies on.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { DEFAULT_LIMITS } from '../../dev-relay/limits.mjs';
import { stripComments, varsFromProfile } from '../local.mjs';
import { fitsUtf8 } from '../src/encoding.mjs';
import { ATTACHMENT_BYTES, controlAttachmentBytes, limitsFrom, settingName } from '../src/limits.mjs';

// The defaults of the Worker: those of PROTOCOL.md section 7, as the
// development relay has them, and the Worker's own limits.
const DEFAULTS = {
  ...DEFAULT_LIMITS,
  backlogBytes: 32 * 1024 * 1024,
  roomBacklogBytes: 64 * 1024 * 1024,
  connectionsPerRoom: 10_000,
  controlSilentMs: 3 * 60_000,
  pairedSilentMs: 25 * 60_000,
  legDials: 1_000,
  legDialsPerMinute: 120,
  roomDials: 200,
  roomDialsPerMinute: 20,
  addressDials: 1_000,
  addressDialsPerMinute: 30,
};

test('limits default to PROTOCOL.md section 7, as in the development relay', () => {
  assert.deepEqual(limitsFrom({}), DEFAULTS);
});

test('a limit is set by its environment variable, as a number or as decimal text', () => {
  assert.deepEqual(limitsFrom({ CLAIM_MS: 20 }), { ...DEFAULTS, claimMs: 20 });
  assert.deepEqual(limitsFrom({ CLAIM_MS: '20', LEGS_PER_ROOM: '5' }), { ...DEFAULTS, claimMs: 20, legsPerRoom: 5 });
  assert.deepEqual(limitsFrom({ CLAIM_MS: '', UNRELATED: 'x' }), DEFAULTS);
  for (const limit of Object.keys(DEFAULTS)) {
    assert.equal(limitsFrom({ [settingName(limit)]: 7 })[limit], 7, limit);
  }
});

test('a value that is not a positive integer is refused by name', () => {
  for (const value of [0, -1, 1.5, '1.5', '-1', '0', ' 5', '5ms', '0x10', '1e3', null, true, Infinity, {}, []]) {
    assert.throws(() => limitsFrom({ CLAIM_MS: value }), /CLAIM_MS must be a positive integer/, String(value));
  }
});

test('a size over what the platform delivers is refused', () => {
  const most = 32 * 1024 * 1024;
  assert.equal(limitsFrom({ FORWARDED_MESSAGE_BYTES: most }).forwardedMessageBytes, most);
  assert.throws(() => limitsFrom({ FORWARDED_MESSAGE_BYTES: most + 1 }), /FORWARDED_MESSAGE_BYTES must be at most/);
  assert.throws(() => limitsFrom({ RELAY_MESSAGE_BYTES: most + 1 }), /RELAY_MESSAGE_BYTES must be at most/);
});

test('knock values and admissions that would not fit an attachment are refused', () => {
  assert.ok(controlAttachmentBytes(DEFAULT_LIMITS) < ATTACHMENT_BYTES / 2, 'the defaults fit with room to spare');
  const full = { KNOCKS_PER_ROOM: 126, ADMISSIONS_PER_KNOCK: 12 };
  assert.equal(controlAttachmentBytes(limitsFrom(full)), ATTACHMENT_BYTES);
  assert.throws(() => limitsFrom({ ...full, KNOCKS_PER_ROOM: 127 }), /KNOCKS_PER_ROOM and ADMISSIONS_PER_KNOCK are too large together/);
  assert.throws(() => limitsFrom({ ...full, ADMISSIONS_PER_KNOCK: 13 }), /too large together/);
});

test('the limits of a profile become the variables that set them', () => {
  assert.deepEqual(limitsFrom(varsFromProfile({ claimMs: 2000, knocksPerRoom: 8 })), { ...DEFAULTS, claimMs: 2000, knocksPerRoom: 8 });
});

test('fitsUtf8 measures a text message in bytes', () => {
  const texts = ['', 'x', 'abc', '\u00e9', '\u4e2d\u6587', '\ud83d\ude00', 'a\ud83d\ude00b\u00e9c\u4e2d', '\ud83d', '\ude00x', 'x'.repeat(100), '\u4e2d'.repeat(50)];
  for (const text of texts) {
    const bytes = Buffer.byteLength(text);
    for (const limit of [0, 1, bytes - 1, bytes, bytes + 1, bytes * 2, bytes * 3 + 1]) {
      if (limit < 0) continue;
      assert.equal(fitsUtf8(text, limit), bytes <= limit, `${JSON.stringify(text)} within ${limit}`);
    }
  }
});

test('stripComments leaves strings alone', () => {
  const text = '// a\n{ "a": "http://x/*y*/", /* b */ "c": "\\"//" } // d';
  assert.deepEqual(JSON.parse(stripComments(text)), { a: 'http://x/*y*/', c: '"//' });
});

test('wrangler.jsonc sets every limit to its default', async () => {
  const { vars } = JSON.parse(stripComments(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8')));
  assert.deepEqual(Object.keys(vars).sort(), Object.keys(DEFAULTS).map(settingName).sort());
  assert.deepEqual(limitsFrom(vars), DEFAULTS);
});
