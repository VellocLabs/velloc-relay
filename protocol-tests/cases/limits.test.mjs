// PROTOCOL.md section 7: size limits and the limit on consumer connections
// that have not sent a first message. The limits on legs, admissions and
// knock values are with the sections that define them; the time limits are
// in timing.test.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newKnock, newLegId, newRoom, paths, profile, scene, sleep, WAIT } from '../lib/harness.mjs';

// `message` as JSON text padded with spaces to exactly `bytes` bytes.
function padded(message, bytes) {
  const text = JSON.stringify(message);
  assert.ok(text.length <= bytes);
  return text + ' '.repeat(bytes - text.length);
}

// Fills the room's allowance of consumers that have not sent a first
// message. Returns them.
async function crowd(s, room) {
  const idle = [];
  for (let i = 0; i < profile.pendingConsumersPerRoom; i += 1) {
    idle.push(await s.connect(paths.consumer(room), `idle consumer ${i + 1}`));
  }
  return idle;
}

// Sends `message` many times faster than the limit until the connection is
// closed, in small groups: a client that goes on after its close is another
// matter.
async function flood(client, message) {
  const end = performance.now() + WAIT;
  while (client.closed === null && client.ws.readyState === client.ws.OPEN && performance.now() < end) {
    for (let i = 0; i < profile.messagesPerSecond / 2; i += 1) client.send(message).catch(() => {});
    await sleep(20);
  }
}

describe('7 limits', { concurrency: true }, () => {
  test('7: a relay message of exactly the size limit is accepted', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const knock = newKnock();
    const control = await s.connect(paths.control(room));
    await control.send(padded({ t: 'auth', token: room.token }, profile.relayMessageBytes));
    await control.expectJson({ t: 'ready' });
    await control.send(padded({ t: 'knocks', set: [knock.hash] }, profile.relayMessageBytes));

    const consumer = await s.connect(paths.consumer(room));
    await consumer.send(padded({ t: 'knock', value: knock.value }, profile.relayMessageBytes));
    const open = await control.json();
    assert.equal(open.t, 'open');

    const leg = await s.connect(paths.leg(room, open.leg));
    await leg.send(padded({ t: 'auth', token: room.token }, profile.relayMessageBytes));
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
  });

  test('7: a relay message over the size limit closes its connection 1009', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const knock = newKnock();
    const over = profile.relayMessageBytes + 1;

    const unauthenticated = await s.connect(paths.control(room), 'control before auth');
    await unauthenticated.send(padded({ t: 'auth', token: room.token }, over));
    await unauthenticated.expectClose(1009);

    const control = await s.control(room, [knock]);

    const consumer = await s.connect(paths.consumer(room));
    await consumer.send(padded({ t: 'knock', value: knock.value }, over));
    await consumer.expectClose(1009);

    const leg = await s.connect(paths.leg(room, newLegId()));
    await leg.send(padded({ t: 'auth', token: room.token }, over));
    await leg.expectClose(1009);

    await control.send(padded({ t: 'knocks', set: [knock.hash] }, over));
    await control.expectClose(1009);
  });

  test('7: a new consumer closes the oldest of those without a first message when they are at the limit', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [oldest, ...idle] = await crowd(s, room);
    const extra = await s.connect(paths.consumer(room), 'consumer over the limit');
    const closed = await oldest.expectClose(4001);
    assert.ok(closed.at - oldest.startedAt < profile.firstMessageMs, 'closed without waiting for a first message');
    for (const consumer of [...idle, extra]) await consumer.expectAlive();
  });

  test('7: silent consumers do not keep one out that shows its knock value', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    await crowd(s, room);
    await s.pair(control, room, knock);
  });

  test('7: silent control and leg connections do not keep the sharer out', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const silent = [];
    for (let i = 0; i < profile.pendingHostsPerRoom; i += 1) {
      silent.push(await s.connect(i % 2 === 0 ? paths.control(room) : paths.leg(room, newLegId()), `silent ${i + 1}`));
    }
    const knock = newKnock();
    const control = await s.control(room, [knock]);
    await silent[0].expectClose(4001);
    for (const connection of silent.slice(1)) await connection.expectAlive();
    await s.pair(control, room, knock);
  });

  test('7: as many messages at once as the limit allows are forwarded, and more close the sender 4004', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    for (const sender of ['consumer', 'leg']) {
      const pair = await s.pair(control, room, knock);
      const [from, to] = sender === 'consumer' ? [pair.consumer, pair.leg] : [pair.leg, pair.consumer];
      // The first message of the connection was one of them.
      const allowed = profile.messageBurst - 1;
      for (let i = 0; i < allowed; i += 1) from.send(Buffer.from([1])).catch(() => {});
      for (let i = 0; i < allowed; i += 1) assert.equal((await to.next()).kind, 'binary');
      await from.expectAlive();
      await flood(from, Buffer.from([1]));
      await from.expectClose(4004);
      let event;
      do event = await to.next();
      while (event.kind === 'binary');
      assert.deepEqual([event.kind, event.code], ['close', 1000]);
      await control.expectJson({ t: 'closed', leg: pair.legId });
    }
  });

  test('7: a control connection that sends too many messages is closed 4004', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const control = await s.control(room, []);
    await flood(control, JSON.stringify({ t: 'knocks', set: [] }));
    await control.expectClose(4004);
  });

  test('7: the limit on consumers without a first message is per room', async (t) => {
    const s = scene(t);
    const room = newRoom();
    await crowd(s, room);
    const elsewhere = await s.connect(paths.consumer(newRoom()));
    await elsewhere.expectAlive();
  });

  test('7: control and leg connections are not counted among consumers without a first message', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    await crowd(s, room);

    const leg = await s.claim(room, legId);
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });

    const replacement = await s.control(room, [knock], 'replacement control');
    await control.expectClose(4409);
    await replacement.expectAlive();
  });

  test('7: a consumer stops counting once it has sent its first message or left', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const idle = await crowd(s, room);

    await idle[0].sendJson({ t: 'knock', value: knock.value });
    assert.equal((await control.json()).t, 'open');
    const second = await s.connect(paths.consumer(room), 'consumer after a first message');
    await second.expectAlive();

    idle[1].close(1000);
    await idle[1].expectClose(1000);
    const third = await s.connect(paths.consumer(room), 'consumer after a departure');
    await third.expectAlive();

    await s.connect(paths.consumer(room), 'consumer over the limit');
    await idle[2].expectClose(4001);
  });
});
