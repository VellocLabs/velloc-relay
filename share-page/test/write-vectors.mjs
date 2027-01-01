// Writes vectors/invite-codes.json from the cases below. Every expected
// result is stated here by hand from docs/invite-link.md; none comes from
// invite.js.

import { writeFile } from 'node:fs/promises';
import { body, codeFor, snapshot } from './codes.mjs';

const NOW = 1_790_000_000;
const MAX_TIME = 2 ** 40;
const LINK = 'https://share.velloc.app/s#';

const vectors = [];

const ok = (name, text, fields, { now = NOW, expired = false } = {}) =>
  vectors.push({ name, text, now, result: 'ok', expired, fields });
const not = (result, name, text) => vectors.push({ name, text, now: NOW, result });

/** A link to a code over a valid body with `s` changed. */
const withSnapshot = (changes) => `vshare1.${codeFor(body(snapshot(changes)))}`;
const okSnapshot = (name, changes, options) => ok(name, withSnapshot(changes), body(snapshot(changes)), options);
const badSnapshot = (name, changes) => not('invalid', name, withSnapshot(changes));
const badBody = (name, value) => not('invalid', name, `vshare1.${codeFor(value)}`);

const plain = body();
const plainText = JSON.stringify(plain);
const other = body(snapshot({ n: 'Tomas' }));

/** The first code of a series of valid ones that satisfies a condition. */
function search(condition) {
  for (let i = 0; ; i++) {
    const fields = body(snapshot({ n: `Mira ${i}` }));
    const code = codeFor(fields);
    if (condition(code)) return { code, fields };
  }
}

const code = codeFor(plain);
const invite = `vshare1.${code}`;

// The text around an invite.
ok('the bare invite', invite, plain);
ok('the https link', `${LINK}${invite}`, plain);
ok('the velloc link', `velloc://share/#${invite}`, plain);
ok('in a sentence', `Here you go: ${LINK}${invite} (valid this week)`, plain);
ok('followed by a full stop', `Use ${LINK}${invite}.`, plain);
ok('followed by a comma', `${LINK}${invite}, thanks`, plain);
ok('followed by a line break', `${LINK}${invite}\nSee you`, plain);
ok('in angle brackets', `<${LINK}${invite}>`, plain);
ok('in double quotes', `"${LINK}${invite}"`, plain);
ok('in brackets', `(${LINK}${invite})`, plain);
ok('in underscores', `_${LINK}${invite}_`, plain);
ok('in double underscores', `__${LINK}${invite}__`, plain);
ok('followed by a dash', `${LINK}${invite}- see above`, plain);
ok('followed by dashes and underscores mixed', `${invite}-_-_`, plain);
ok('preceded by letters', `xx${invite}`, plain);
ok('followed by a letter outside ASCII', `${invite}é`, plain);
not('incomplete', 'followed at once by letters', `${invite}and more`);
not('incomplete', 'followed at once by a digit other than 0', `${invite}1`);

// What the sharer asks for.
okSnapshot('asks for the system', { w: ['system'] });
okSnapshot('asks for everything', { w: ['system', 'device', 'country', 'ip'] });
okSnapshot('asks for some of it', { w: ['device', 'ip'] });
badSnapshot('an empty list of what is asked for', { w: [] });
badSnapshot('asked for in another order', { w: ['device', 'system'] });
badSnapshot('asked for twice', { w: ['system', 'system'] });
badSnapshot('asks for something unknown', { w: ['system', 'photos'] });
badSnapshot('asks with a text', { w: 'system' });
badSnapshot('asks with null', { w: null });

// An allowance that is a budget.
okSnapshot('a budget', { b: true });
okSnapshot('a budget and asks for something', { w: ['system'], b: true });
badSnapshot('a budget that is false', { b: false });
badSnapshot('a budget that is a number', { b: 1 });
badSnapshot('a budget before what is asked for', { b: true, w: ['system'] });

// The prefix.
not('notAnInvite', 'empty text', '');
not('notAnInvite', 'text without a prefix', 'https://share.velloc.app/s');
not('notAnInvite', 'the code without its prefix', code);
not('notAnInvite', 'a prefix without a number', `vshare.${code}`);
not('notAnInvite', 'a prefix without a dot', `vshare1${code}`);
not('notAnInvite', 'a prefix in capitals', `VSHARE1.${code}`);
not('notAnInvite', 'a prefix with one capital', `Vshare1.${code}`);
not('notAnInvite', 'a prefix with a sign', `vshare-1.${code}`);
not('notAnInvite', 'a prefix with a digit outside ASCII', `vshare\u0661.${code}`);
not('newerVersion', 'version 2', `vshare2.${code}`);
not('newerVersion', 'version 2 with nothing after it', 'vshare2.');
not('newerVersion', 'version 0', `vshare0.${code}`);
not('newerVersion', 'version 01', `vshare01.${code}`);
not('newerVersion', 'version 10', `vshare10.${code}`);
not('newerVersion', 'version 11', `vshare11.${code}`);
not('newerVersion', 'a version of 30 digits', `vshare${'9'.repeat(30)}.${code}`);
not('newerVersion', 'version 2 over the length limit', `vshare2.${'A'.repeat(5000)}`);

// Several prefixes in one text.
ok('two invites: the first is read', `${invite} ${`vshare1.${codeFor(other)}`}`, plain);
ok('an incomplete invite before a good one', `vshare1.${code.slice(0, 40)} ${invite}`, plain);
ok('an invalid invite before a good one', `vshare1.${codeFor('{}')} ${invite}`, plain);
ok('a newer invite before a good one', `vshare2.${code} ${invite}`, plain);
ok('a good invite before a newer one', `${invite} vshare2.${code}`, plain);
ok('a prefix directly before a good invite', `vshare1.${invite}`, plain);
ok('an expired invite before one in use', `${withSnapshot({ u: NOW - 1 })} ${invite}`, body(snapshot({ u: NOW - 1 })), { expired: true });
not('incomplete', 'an incomplete invite before a newer one', `vshare1.abc vshare2.${code}`);
not('newerVersion', 'a newer invite before an incomplete one', `vshare2.${code} vshare1.abc`);
not('invalid', 'an invalid invite before an incomplete one', `vshare1.${codeFor('{}')} vshare1.abc`);

// The code: end, length, base64url, check.
not('incomplete', 'nothing after the prefix', 'vshare1.');
not('incomplete', 'only the final 0', 'vshare1.0');
not('incomplete', 'only dashes', 'vshare1.---');
not('incomplete', 'without the final 0', `vshare1.${search((c) => !/0$|[-_]$/.test(c.slice(0, -1))).code.slice(0, -1)}`);
for (const length of [1, 2, 3, 4, 5, 6, 7, 8, 100, 200, code.length - 6, code.length - 2]) {
  not('incomplete', `cut after ${length} characters`, `vshare1.${code.slice(0, length)}`);
  not('incomplete', `cut after ${length} characters and closed with 0`, `vshare1.${code.slice(0, length)}0`);
}
for (const index of [0, 1, 150, code.length - 7, code.length - 4]) {
  const changed = code[index] === 'A' ? 'B' : 'A';
  not('incomplete', `character ${index} changed`, `vshare1.${code.slice(0, index)}${changed}${code.slice(index + 1)}`);
}
not('incomplete', 'a plus sign in the middle', `vshare1.${code.slice(0, 60)}+${code.slice(61)}`);
not('incomplete', 'a slash in the middle', `vshare1.${code.slice(0, 60)}/${code.slice(61)}`);
not('incomplete', 'padded', `vshare1.${code.slice(0, -1)}=0`);
{
  // The last character of these carries unused bits, which are set here.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (const [rest, unused] of [[2, 4], [3, 2]]) {
    const { code: found } = search((c) => (c.length - 1) % 4 === rest);
    const last = alphabet.indexOf(found.at(-2));
    not('incomplete', `${unused} unused bits not zero`, `vshare1.${found.slice(0, -2)}${alphabet[last + 1]}0`);
  }
}
{
  const { code: found, fields } = search((c) => /[-_]0$/.test(c));
  ok('a dash or underscore before the final 0 is kept', `vshare1.${found}`, fields);
}
{
  const { code: found, fields } = search((c) => c.endsWith('00'));
  ok('a code that ends in two zeros', `vshare1.${found}`, fields);
}
not('invalid', 'a run of 4097 characters', `vshare1.${'A'.repeat(4096)}0`);
not('incomplete', 'a run of 4096 characters', `vshare1.${'A'.repeat(4095)}0`);
not('invalid', 'a good code made longer than 4096 characters by dashes', `${invite}${'-'.repeat(4097 - code.length)}`);
ok('a good code made exactly 4096 characters long by dashes', `${invite}${'-'.repeat(4096 - code.length)}`, plain);

// A good check over something that is not a body in the exact form.
badBody('nothing', '');
badBody('not JSON', 'hello');
badBody('cut JSON', plainText.slice(0, -1));
badBody('text after the JSON', `${plainText}x`);
badBody('null', 'null');
badBody('a number', '1');
badBody('a string', '"r"');
badBody('an array', '[]');
badBody('an empty object', '{}');
badBody('a byte order mark', `\uFEFF${plainText}`);
badBody('bytes that are not UTF-8', Buffer.concat([Buffer.from(plainText.replace('Mira', 'Mir')).subarray(0, -1), Buffer.from([0xff, 0x7d])]));
badBody('a name with bytes that are not UTF-8', Buffer.from(plainText.replace('Mira', '\u00ff\u00fe'), 'latin1'));
badBody('a name with a surrogate encoded as UTF-8', Buffer.from(plainText.replace('Mira', '\u00ed\u00a0\u0080'), 'latin1'));
badBody('a space at the start', ` ${plainText}`);
badBody('a line break at the end', `${plainText}\n`);
badBody('a space after a colon', plainText.replace('"n":', '"n": '));
badBody('a space after a comma', plainText.replace(',"p"', ', "p"'));
badBody('an escaped letter in a name', plainText.replace('Mira', '\\u004dira'));
badBody('an escaped letter in a key', plainText.replace('"mc"', '"\\u006dc"'));
badBody('an escaped slash in a name', plainText.replace('Mira', 'Mi\\/ra'));
badBody('a letter outside ASCII written as an escape', plainText.replace('Mira', 'Mir\\u00e1'));
badBody('mc written as 2.0', plainText.replace('"mc":2', '"mc":2.0'));
badBody('a written as 5e4', plainText.replace('"a":50000', '"a":5e4'));
badBody('e written as -0', plainText.replace('"e":0', '"e":-0'));
badBody('p written as 03', plainText.replace('"p":3', '"p":03'));
badBody('p written as +3', plainText.replace('"p":3', '"p":+3'));
badBody('body keys in another order', { i: plain.i, r: plain.r, k: plain.k, f: plain.f, c: plain.c, s: plain.s });
{
  const { n, m, ...rest } = snapshot();
  badBody('snapshot keys in another order', body({ m, n, ...rest }));
}
badBody('a body key twice with the same value', plainText.replace('{"r"', `{"r":"${plain.r}","r"`));
badBody('a snapshot key twice with different values', plainText.replace('"n":', '"n":"Tomas","n":'));

// Fields missing, unknown and mistyped.
const without = (value, key) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const TYPES = { null: null, 'a number': 1, 'a string': 'x', 'an array': [], 'an object': {}, true: true };
const TYPE_OF = {
  r: 'a string', i: 'a string', k: 'a string', f: 'a string', c: 'a string', s: 'an object',
  n: 'a string', m: 'an array', mc: 'a number', a: 'a number', u: 'a number', e: 'a number', p: 'a number', ap: 'true',
};
for (const key of Object.keys(plain)) {
  badBody(`${key} missing`, without(plain, key));
  for (const [type, value] of Object.entries(TYPES)) {
    if (type !== TYPE_OF[key]) badBody(`${key} is ${type}`, { ...plain, [key]: value });
  }
}
for (const key of Object.keys(plain.s)) {
  badBody(`s.${key} missing`, body(without(plain.s, key)));
  for (const [type, value] of Object.entries(TYPES)) {
    if (type !== TYPE_OF[key]) badSnapshot(`s.${key} is ${type}`, { [key]: value });
  }
}
badBody('an unknown field in the body', { ...plain, x: 1 });
badBody('an unknown field in the snapshot', body({ ...plain.s, x: 1 }));
badBody('a field named __proto__ in the body', plainText.replace(/\}$/, ',"__proto__":{}}'));
badSnapshot('m holds a number', { m: [1] });
badSnapshot('m holds null', { m: [null], mc: 1 });
badSnapshot('mc is a string', { mc: '2' });

// Binary fields.
for (const [key, length] of [['r', 32], ['i', 16], ['k', 16], ['f', 32], ['c', 16]]) {
  const bytes = Buffer.from(plain[key], 'base64url');
  badBody(`${key} empty`, { ...plain, [key]: '' });
  badBody(`${key} one byte short`, { ...plain, [key]: bytes.subarray(1).toString('base64url') });
  badBody(`${key} one byte long`, { ...plain, [key]: Buffer.concat([bytes, Buffer.from([1])]).toString('base64url') });
  badBody(`${key} padded`, { ...plain, [key]: bytes.toString('base64url') + (length === 32 ? '=' : '==') });
  badBody(`${key} not canonical`, { ...plain, [key]: `${Buffer.alloc(length).toString('base64url').slice(0, -1)}B` });
  badBody(`${key} with a character of the other alphabet`, { ...plain, [key]: `+${plain[key].slice(1)}` });
}

// Ranges of the snapshot.
const smallest = { n: 'M', m: [], mc: 0, a: 0, u: 1, e: 0, p: 1, ap: false };
okSnapshot('every field at its smallest', smallest, { now: 1 });
{
  const largest = { n: '\u{1F33F}'.repeat(40), m: Array(8).fill('\u{1F33F}'.repeat(80)), mc: 1000, a: 100_000_000, u: MAX_TIME, e: MAX_TIME, p: 8, ap: true };
  okSnapshot('every field at its largest', largest);
}
badSnapshot('n empty', { n: '' });
okSnapshot('n of 40 characters', { n: 'n'.repeat(40) });
badSnapshot('n of 41 characters', { n: 'n'.repeat(41) });
badSnapshot('n of 41 code points outside the first plane', { n: '\u{1F33F}'.repeat(41) });
okSnapshot('n of 40 code points that combine into 20 characters', { n: 'e\u0301'.repeat(20) });
badSnapshot('n of 42 code points that combine into 21 characters', { n: 'e\u0301'.repeat(21) });
okSnapshot('no model names but a count', { m: [], mc: 5 });
okSnapshot('8 model names', { m: Array.from({ length: 8 }, (_, i) => `Model ${i}`), mc: 8 });
badSnapshot('9 model names', { m: Array.from({ length: 9 }, (_, i) => `Model ${i}`), mc: 9 });
badSnapshot('an empty model name', { m: [''], mc: 1 });
okSnapshot('a model name of 80 characters', { m: ['m'.repeat(80)], mc: 1 });
badSnapshot('a model name of 81 characters', { m: ['m'.repeat(81)], mc: 1 });
badSnapshot('mc below the number of names', { mc: 1 });
okSnapshot('mc 1000', { mc: 1000 });
badSnapshot('mc 1001', { mc: 1001 });
badSnapshot('mc -1', { m: [], mc: -1 });
badSnapshot('mc 2.5', { mc: 2.5 });
okSnapshot('a 100000000', { a: 100_000_000 });
badSnapshot('a 100000001', { a: 100_000_001 });
badSnapshot('a -1', { a: -1 });
badSnapshot('u 0', { u: 0 });
badSnapshot('u over 2^40', { u: MAX_TIME + 1 });
okSnapshot('e equal to u', { e: snapshot().u });
badSnapshot('e one second before u', { e: snapshot().u - 1 });
badSnapshot('e 1', { e: 1 });
badSnapshot('e over 2^40', { e: MAX_TIME + 1 });
badSnapshot('p 0', { p: 0 });
okSnapshot('p 8', { p: 8 });
badSnapshot('p 9', { p: 9 });
okSnapshot('ap true', { ap: true });

// Characters in names.
okSnapshot('names outside ASCII', { n: 'Zoë 李雷', m: ['Ольха', 'モデル'], mc: 2 });
okSnapshot('names written from right to left', { n: 'נועה', m: ['شجرة'], mc: 1 });
okSnapshot('names with emoji and combining marks', { n: '\u{1F469}\u200D\u{1F4BB} Ze\u0301', m: ['\u{1F1E8}\u{1F1E6}'], mc: 1 });
okSnapshot('names with quotes, backslashes and slashes', { n: 'Mi"ra\\', m: ['a/b'], mc: 1 });
okSnapshot('names with markup', { n: '<script>alert(1)</script>', m: ['<img src=x onerror=alert(1)>', '&amp;'], mc: 2 });
okSnapshot('a name with the characters next to the rejected ones', { n: ' ~\u00a0\u200d\u2010\u2027\u202f\u2065\u206a' });
for (const [what, text] of [['a space', ' '], ['U+00A0', '\u00a0'], ['U+200B', '\u200b'], ['U+2800', '\u2800'], ['U+3164', '\u3164'], ['spaces and U+200B', ' \u200b ']]) {
  badSnapshot(`n of only ${what}`, { n: text });
  badSnapshot(`a model name of only ${what}`, { m: [text], mc: 1 });
}
okSnapshot('a name with one letter between characters that cannot be seen', { n: ' \u200bM\u3164' });
const REJECTED = [0x00, 0x09, 0x0a, 0x1f, 0x7f, 0x80, 0x9f, 0x061c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
for (const point of REJECTED) {
  const label = `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;
  badSnapshot(`n with ${label}`, { n: `Mi${String.fromCodePoint(point)}ra` });
  badSnapshot(`a model name with ${label}`, { m: [`Al${String.fromCodePoint(point)}der`], mc: 1 });
}
badSnapshot('n with a high surrogate alone', { n: 'Mi\ud83cra' });
badSnapshot('n with a low surrogate alone', { n: 'Mi\udf3fra' });
badSnapshot('n with two surrogates in the wrong order', { n: 'Mi\udf3f\ud83cra' });

// Expiry.
const u = snapshot().u;
okSnapshot('at the use-by time', {}, { now: u });
okSnapshot('one second after the use-by time', {}, { now: u + 1, expired: true });
okSnapshot('one second after the use-by time, sharing going on', { e: u + 100 }, { now: u + 1, expired: true });
okSnapshot('at the end of sharing, which is the use-by time', { e: u }, { now: u });
okSnapshot('one second after the end of sharing', { e: u }, { now: u + 1, expired: true });
okSnapshot('long before the use-by time', {}, { now: 0 });

const names = new Set(vectors.map(({ name }) => name));
if (names.size !== vectors.length) throw new Error('two vectors have the same name');

// Only ASCII in the file, so characters that cannot be seen are visible.
const json = JSON.stringify({ vectors }, null, 1).replace(
  /[\u007f-\uffff]/g,
  (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`,
);
await writeFile(new URL('../vectors/invite-codes.json', import.meta.url), `${json}\n`);
console.log(`${vectors.length} vectors`);
