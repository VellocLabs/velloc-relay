import { readFile } from 'node:fs/promises';
import { body, codeFor, snapshot } from './codes.mjs';
import { expect, test } from './fixtures.mjs';

const VECTORS = await readFile(new URL('../vectors/invite-codes.json', import.meta.url), 'utf8');

test('every vector reads as expected', async ({ page, load }) => {
  await load();
  // Passed as text: a string with half a surrogate pair does not survive the
  // way into the page.
  const reads = await page.evaluate(async (json) => {
    const { readInvite } = await import('/invite.js');
    const reads = [];
    for (const { name, text, now } of JSON.parse(json).vectors) {
      const { result, expired, fields } = await readInvite(text, now);
      reads.push({ name, result, expired, fields });
    }
    return reads;
  }, VECTORS);

  const { vectors } = JSON.parse(VECTORS);
  expect(vectors.length).toBeGreaterThan(0);
  expect(reads).toEqual(
    vectors.map(({ name, result, expired, fields }) => ({ name, result, expired, fields })),
  );
});

test('the code is returned without what was dropped from its end', async ({ page, load }) => {
  await load();
  const code = codeFor(body());
  const read = await page.evaluate(async (text) => {
    const { readInvite } = await import('/invite.js');
    return readInvite(text, 0);
  }, `see _https://share.velloc.app/s#vshare1.${code}_-, bye`);
  expect(read.code).toBe(code);
});

test('changed codes and random text never read as an invite', async ({ page, load }) => {
  await load();
  const codes = [codeFor(body()), codeFor(body(snapshot({ n: 'Zoë', m: [], mc: 0 })))];
  const wrong = await page.evaluate(async (codes) => {
    const { readInvite } = await import('/invite.js');
    // A fixed series, so a failure can be repeated.
    let seed = 1;
    const random = (below) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    const characters = 'ABCXYZabcxyz0189-_.=+/ é\n';
    const pick = () => characters[random(characters.length)];
    const results = ['notAnInvite', 'newerVersion', 'incomplete', 'invalid'];
    const wrong = [];
    for (let i = 0; i < 3000; i++) {
      const code = codes[i % codes.length];
      const at = random(code.length - 1);
      const length = 1 + random(3);
      const text = [
        () => code.slice(0, at) + pick() + code.slice(at + length),
        () => code.slice(0, at) + code.slice(at + length),
        () => code.slice(0, at) + pick() + code.slice(at),
        () => Array.from({ length: random(300) }, pick).join(''),
      ][random(4)]();
      if (text === code) continue;
      const read = await readInvite(`vshare1.${text}`, 0);
      if (!results.includes(read.result)) wrong.push(text);
    }
    return wrong;
  }, codes);
  expect(wrong).toEqual([]);
});
