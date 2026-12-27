// PROTOCOL.md section 7: size limits and the limit on consumer connections
// that have not sent a first message. The limits on legs, admissions and
// knock values are with the sections that define them; the time limits are
// in timing.test.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newKnock, newLegId, newRoom, paths, profile, scene } from '../lib/harness.mjs';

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

  test('7: a consumer connection over the limit of those without a first message is closed 4001 at once', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const idle = await crowd(s, room);
    const extra = await s.connect(paths.consumer(room), 'consumer over the limit');
    const closed = await extra.expectClose(4001);
    assert.ok(closed.at - extra.startedAt < profile.firstMessageMs, 'closed without waiting for a first message');
    for (const consumer of idle) await consumer.expectAlive();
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

    const extra = await s.connect(paths.consumer(room), 'consumer over the limit');
    await extra.expectClose(4001);
  });
});
