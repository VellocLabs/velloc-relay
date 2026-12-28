// PROTOCOL.md section 0: encoding of relay messages and of the binary
// values inside them.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';

import { base64url, newKnock, newLegId, newRoom, nonCanonical, paths, scene, sha256 } from '../lib/harness.mjs';

// Sends `first` as the first message of a new connection to `path` and
// expects the relay to call it a protocol error.
async function expectProtocolError(s, path, first, name) {
  const client = await s.connect(path, name);
  await client.send(first);
  await client.expectClose(1002);
}

// A room whose host token, written with the standard base64 alphabet,
// differs from its base64url form.
function roomWithUrlCharacters() {
  for (;;) {
    const room = newRoom();
    if (/[-_]/.test(room.token)) return room;
  }
}

describe('0 encoding', { concurrency: true }, () => {
  test('0: a first message that is not a JSON object with a string t is a protocol error', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const firsts = {
      'not JSON': 'hello',
      'a JSON string': '"auth"',
      'a JSON array': '[]',
      'a JSON number': '1',
      'JSON null': 'null',
      'an object without t': JSON.stringify({ token: room.token }),
      'a t that is not a string': JSON.stringify({ t: 1, token: room.token }),
      'an empty text message': '',
    };
    for (const [what, first] of Object.entries(firsts)) {
      await expectProtocolError(s, paths.control(room), first, `control sending ${what}`);
      await expectProtocolError(s, paths.leg(room, newLegId()), first, `leg sending ${what}`);
      await expectProtocolError(s, paths.consumer(room), first, `consumer sending ${what}`);
    }
  });

  test('0: a relay message sent as a binary message is a protocol error', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const auth = Buffer.from(JSON.stringify({ t: 'auth', token: room.token }));
    const knock = Buffer.from(JSON.stringify({ t: 'knock', value: newKnock().value }));
    await expectProtocolError(s, paths.control(room), auth, 'control');
    await expectProtocolError(s, paths.leg(room, newLegId()), auth, 'leg');
    await expectProtocolError(s, paths.consumer(room), knock, 'consumer');

    const control = await s.control(room);
    await control.send(Buffer.from(JSON.stringify({ t: 'knocks', set: [] })));
    await control.expectClose(1002);
  });

  test('0: an unknown t is a protocol error', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const first = JSON.stringify({ t: 'hello' });
    await expectProtocolError(s, paths.control(room), first, 'control');
    await expectProtocolError(s, paths.leg(room, newLegId()), first, 'leg');
    await expectProtocolError(s, paths.consumer(room), first, 'consumer');

    const control = await s.control(room);
    await control.sendJson({ t: 'hello' });
    await control.expectClose(1002);
  });

  test('0: a missing or wrongly typed field is a protocol error', async (t) => {
    const s = scene(t);
    const room = newRoom();
    for (const message of [{ t: 'auth' }, { t: 'auth', token: 1 }, { t: 'auth', token: null }, { t: 'auth', token: [room.token] }]) {
      await expectProtocolError(s, paths.control(room), JSON.stringify(message), 'control');
      await expectProtocolError(s, paths.leg(room, newLegId()), JSON.stringify(message), 'leg');
    }
    for (const message of [{ t: 'knock' }, { t: 'knock', value: 1 }, { t: 'knock', value: null }]) {
      await expectProtocolError(s, paths.consumer(room), JSON.stringify(message), 'consumer');
    }
    const hash = newKnock().hash;
    for (const message of [{ t: 'knocks' }, { t: 'knocks', set: hash }, { t: 'knocks', set: { 0: hash } }, { t: 'knocks', set: [1] }, { t: 'knocks', set: [hash, null] }, { t: 'knocks', paused: [hash] }, { t: 'knocks', set: [], paused: null }, { t: 'knocks', set: [], paused: hash }, { t: 'knocks', set: [], paused: { 0: hash } }, { t: 'knocks', set: [], paused: [hash, 1] }]) {
      const control = await s.control(room);
      await control.sendJson(message);
      await control.expectClose(1002);
    }
  });

  test('0: a field that is not listed is a protocol error', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const auth = JSON.stringify({ t: 'auth', token: room.token, extra: 1 });
    await expectProtocolError(s, paths.control(room), auth, 'control');
    await expectProtocolError(s, paths.leg(room, newLegId()), auth, 'leg');
    await expectProtocolError(s, paths.consumer(room), JSON.stringify({ t: 'knock', value: newKnock().value, extra: 1 }), 'consumer');

    const control = await s.control(room);
    await control.sendJson({ t: 'knocks', set: [], extra: 1 });
    await control.expectClose(1002);
    const pausing = await s.control(room);
    await pausing.sendJson({ t: 'knocks', set: [], paused: [], extra: 1 });
    await pausing.expectClose(1002);
  });

  test('0: a message that is not the one the connection expects is a protocol error', async (t) => {
    const s = scene(t);
    const room = newRoom();
    // The first message of a control or leg connection is `auth`, of a
    // consumer `knock`.
    await expectProtocolError(s, paths.control(room), JSON.stringify({ t: 'knocks', set: [] }), 'control');
    await expectProtocolError(s, paths.control(room), JSON.stringify({ t: 'knock', value: newKnock().value }), 'control');
    await expectProtocolError(s, paths.leg(room, newLegId()), JSON.stringify({ t: 'knock', value: newKnock().value }), 'leg');
    await expectProtocolError(s, paths.consumer(room), JSON.stringify({ t: 'auth', token: room.token }), 'consumer');

    // After `ready` a sharer sends only `knocks`.
    for (const message of [{ t: 'auth', token: room.token }, { t: 'ready' }, { t: 'open', leg: newLegId(), knock: newKnock().hash }, { t: 'closed', leg: newLegId() }]) {
      const control = await s.control(room);
      await control.sendJson(message);
      await control.expectClose(1002);
    }
  });

  test('0: a host token must be 43 characters of canonical unpadded base64url', async (t) => {
    const s = scene(t);
    const room = roomWithUrlCharacters();
    const standard = room.bytes.toString('base64').replace(/=+$/, '');
    assert.notEqual(standard, room.token);
    const tokens = {
      'one character short': room.token.slice(0, -1),
      'of 31 bytes': base64url(room.bytes.subarray(0, 31)),
      'of 33 bytes': base64url(Buffer.concat([room.bytes, Buffer.alloc(1)])),
      padded: `${room.token}=`,
      'in the standard alphabet': standard,
      'with unused trailing bits set': nonCanonical(room.token),
      'with a space': `${room.token.slice(0, -1)} `,
      empty: '',
    };
    for (const [what, token] of Object.entries(tokens)) {
      const first = JSON.stringify({ t: 'auth', token });
      await expectProtocolError(s, paths.control(room), first, `control with a token ${what}`);
      await expectProtocolError(s, paths.leg(room, newLegId()), first, `leg with a token ${what}`);
    }
  });

  test('0: a knock value must be 22 characters of canonical unpadded base64url', async (t) => {
    const s = scene(t);
    // The room admits the value, so a relay that decoded leniently would
    // admit the consumer.
    const { room, knock } = await s.room();
    const values = {
      'one character short': knock.value.slice(0, -1),
      'of 15 bytes': base64url(knock.bytes.subarray(0, 15)),
      'of 17 bytes': base64url(Buffer.concat([knock.bytes, Buffer.alloc(1)])),
      padded: `${knock.value}==`,
      'with unused trailing bits set': nonCanonical(knock.value),
      'with a character outside the alphabet': `${knock.value.slice(0, -1)}+`,
      empty: '',
    };
    for (const [what, value] of Object.entries(values)) {
      await expectProtocolError(s, paths.consumer(room), JSON.stringify({ t: 'knock', value }), `consumer with a value ${what}`);
    }
  });

  test('0: a hash in knocks must be 43 characters of canonical unpadded base64url', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const good = newKnock().hash;
    const hashes = {
      'one character short': good.slice(0, -1),
      'of 31 bytes': base64url(randomBytes(31)),
      'of 33 bytes': base64url(randomBytes(33)),
      padded: `${good}=`,
      'with unused trailing bits set': nonCanonical(good),
      'with a character outside the alphabet': `${good.slice(0, -1)}/`,
      'in hexadecimal': randomBytes(32).toString('hex'),
      empty: '',
    };
    for (const [what, hash] of Object.entries(hashes)) {
      for (const lists of [{ set: [good, hash] }, { set: [good], paused: [hash] }]) {
        const control = await s.control(room, undefined, `control with a hash ${what}`);
        await control.sendJson({ t: 'knocks', ...lists });
        await control.expectClose(1002);
      }
    }
  });

  test('0: hashes are taken over the decoded bytes, not over the text', async (t) => {
    const s = scene(t);
    // A room named by the hash of the token's text is not opened by it.
    const token = newRoom();
    const textRoom = { id: sha256(Buffer.from(token.token)).toString('hex'), token: token.token };
    const control = await s.connect(paths.control(textRoom));
    await control.sendJson({ t: 'auth', token: textRoom.token });
    await control.expectClose(4401);

    // A knock value is not admitted by the hash of its text.
    const room = newRoom();
    const knock = newKnock();
    await s.control(room, [{ hash: base64url(sha256(Buffer.from(knock.value))) }]);
    await s.refuse(room, knock);
  });
});
