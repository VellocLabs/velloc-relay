// PROTOCOL.md section 5: forwarding and the close of a pair.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';

import { newKnock, newLegId, paths, profile, scene } from '../lib/harness.mjs';

// Sends `messages` (strings as text, buffers as binary) from one side and
// checks the other side receives the same messages, of the same kind, in the
// same order.
async function expectForwarded(from, to, messages) {
  const sent = Promise.all(messages.map((message) => from.send(message)));
  for (const [index, message] of messages.entries()) {
    const event = await to.next();
    if (typeof message === 'string') {
      assert.equal(event.kind, 'text', `message ${index} arrives as text`);
      assert.equal(event.text, message, `message ${index}`);
    } else {
      assert.equal(event.kind, 'binary', `message ${index} arrives as binary`);
      assert.ok(event.data.equals(message), `message ${index} arrives unchanged`);
    }
  }
  await sent;
}

function mixedMessages() {
  const messages = [
    'plain text',
    Buffer.from('plain bytes'),
    '',
    Buffer.alloc(0),
    'text with \u00e9, \u4e2d\u6587 and \ud83d\ude00',
    randomBytes(1),
    randomBytes(4096),
    Buffer.from([0x00, 0xff, 0xfe, 0x80]),
    // Messages that look like relay messages or the heartbeat are data.
    JSON.stringify({ t: 'auth', token: 'x' }),
    JSON.stringify({ t: 'closed', leg: newLegId() }),
    JSON.stringify({ t: 'paired' }),
    Buffer.from(JSON.stringify({ t: 'knocks', set: [] })),
    Buffer.from('ping'),
    Buffer.from('pong'),
    'ping ',
    'PING',
    '{"t":"unknown"',
  ];
  for (let i = 0; i < 300; i += 1) {
    messages.push(i % 2 === 0 ? `text ${i}` : Buffer.from(`bytes ${i}`));
  }
  return messages;
}

const PASSED_ON = [1000, 4410, 4411, 4455, 4499];
const BECOME_1000 = [1001, 1002, 1008, 1009, 1011, 3000, 3999, 4000, 4001, 4002, 4401, 4404, 4409, 4500, 4999];

describe('5 forwarding', { concurrency: true }, () => {
  test('5: text and binary messages are forwarded unchanged and in order, in both directions', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg } = await s.pair(control, room, knock);
    await Promise.all([expectForwarded(consumer, leg, mixedMessages()), expectForwarded(leg, consumer, mixedMessages())]);
    await control.expectNothing();
  });

  test('3.5: paired reaches the consumer before anything is forwarded to it', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    const leg = await s.connect(paths.leg(room, legId));
    // The sharer does not wait for paired before it sends.
    await Promise.all([leg.sendJson({ t: 'auth', token: room.token }), leg.send(Buffer.from('first')), leg.send('second')]);
    await consumer.expectJson({ t: 'paired' });
    assert.equal((await consumer.next()).data?.toString(), 'first');
    assert.equal(await consumer.text(), 'second');
  });

  test('3.5: paired reaches the sharer before anything is forwarded to it', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    const leg = await s.claim(room, legId);
    await consumer.expectJson({ t: 'paired' });
    await consumer.send(Buffer.from('first'));
    await leg.expectJson({ t: 'paired' });
    assert.equal((await leg.next()).data?.toString(), 'first');
  });

  test('5, 7: a message of exactly the size limit is forwarded', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg } = await s.pair(control, room, knock);
    const binary = randomBytes(profile.forwardedMessageBytes);
    const text = 'x'.repeat(profile.forwardedMessageBytes);
    await expectForwarded(consumer, leg, [binary, text]);
    await expectForwarded(leg, consumer, [text, binary]);
  });

  for (const sender of ['consumer', 'leg']) {
    test(`5, 7: a message over the size limit from the ${sender} closes it 1009 and the other side 1000`, async (t) => {
      const s = scene(t);
      const room = await s.room();
      for (const big of [randomBytes(profile.forwardedMessageBytes + 1), 'x'.repeat(profile.forwardedMessageBytes + 1)]) {
        const pair = await s.pair(room.control, room.room, room.knock);
        const from = pair[sender];
        const to = sender === 'consumer' ? pair.leg : pair.consumer;
        // The relay may close before it has read the whole message.
        from.send(big).catch(() => {});
        await from.expectClose(1009);
        await to.expectClose(1000);
        await room.control.expectJson({ t: 'closed', leg: pair.legId });
      }
    });

    test(`5: when the ${sender} closes, 1000 and 4410 to 4499 are passed on and every other code becomes 1000`, async (t) => {
      const s = scene(t);
      const room = await s.room();
      // Each pair is an admission; pairs are spread over knock values so
      // that the admission limit is not what the case meets.
      const codes = [...PASSED_ON.map((code) => [code, code]), ...BECOME_1000.map((code) => [code, 1000])];
      const knocks = Array.from({ length: Math.ceil(codes.length / profile.admissionsPerKnock) }, newKnock);
      assert.ok(knocks.length <= profile.knocksPerRoom);
      await s.setKnocks(room.control, knocks);
      for (const [index, [code, expected]] of codes.entries()) {
        const pair = await s.pair(room.control, room.room, knocks[Math.floor(index / profile.admissionsPerKnock)]);
        const from = pair[sender];
        const to = sender === 'consumer' ? pair.leg : pair.consumer;
        from.close(code);
        const closed = await to.expectClose(expected);
        assert.equal(closed.reason, '', `close reason given for ${code}`);
        await room.control.expectJson({ t: 'closed', leg: pair.legId });
      }
    });

    test(`5: when the ${sender} closes without a code or is cut off, the other side is closed 1000`, async (t) => {
      const s = scene(t);
      const { room, knock, control } = await s.room();
      for (const leave of [(client) => client.close(), (client) => client.drop()]) {
        const pair = await s.pair(control, room, knock);
        leave(pair[sender]);
        await (sender === 'consumer' ? pair.leg : pair.consumer).expectClose(1000);
        await control.expectJson({ t: 'closed', leg: pair.legId });
      }
    });

    test(`5: the close reason of the ${sender} is not passed on`, async (t) => {
      const s = scene(t);
      const { room, knock, control } = await s.room();
      const pair = await s.pair(control, room, knock);
      pair[sender].close(4410, 'a reason');
      const closed = await (sender === 'consumer' ? pair.leg : pair.consumer).expectClose(4410);
      assert.equal(closed.reason, '');
    });

    test(`5: messages sent by the ${sender} before it closes arrive before the close`, async (t) => {
      const s = scene(t);
      const { room, knock, control } = await s.room();
      const pair = await s.pair(control, room, knock);
      const from = pair[sender];
      const to = sender === 'consumer' ? pair.leg : pair.consumer;
      const messages = Array.from({ length: 50 }, (_, i) => Buffer.from(`last words ${i}`));
      const sent = Promise.all(messages.map((message) => from.send(message)));
      from.close(4420);
      await sent;
      for (const message of messages) assert.ok((await to.next()).data?.equals(message));
      await to.expectClose(4420);
    });
  }
});
