// The time limits of PROTOCOL.md section 7. A time limit is a lower bound:
// the relay closes no earlier than the limit and no later than the room's
// next event after it. Each case therefore waits past the limit, causes a
// room event, and checks that the close did not come before the limit.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PAST, newKnock, newLegId, newRoom, paths, profile, scene, sleep } from '../lib/harness.mjs';

const { firstMessageMs, claimMs } = profile;

describe('7 time limits', { concurrency: true }, () => {
  test('2.3: a control connection without a first message in time is closed 4401', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const control = await s.connect(paths.control(room));
    await s.expectTimeout(room, control, 4401, firstMessageMs);
  });

  test('3.2: a consumer connection without a first message in time is closed 1002', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const consumer = await s.connect(paths.consumer(room));
    await s.expectTimeout(room, consumer, 1002, firstMessageMs);
  });

  test('4.3: a leg connection without a first message in time is closed 4401', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    const leg = await s.connect(paths.leg(room, legId));
    await s.expectTimeout(room, leg, 4401, firstMessageMs);
    // The leg itself is still waiting for a claim.
    const claim = await s.claim(room, legId);
    await claim.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
  });

  test('6: heartbeats do not count as a first message', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const control = await s.connect(paths.control(room), 'control');
    const consumer = await s.connect(paths.consumer(room), 'consumer');
    const leg = await s.connect(paths.leg(room, newLegId()), 'leg');
    const clients = [control, consumer, leg];
    for (let i = 0; i < 3; i += 1) {
      await sleep(firstMessageMs / 5);
      for (const client of clients) await client.expectAlive();
    }
    await Promise.all([
      s.expectTimeout(room, control, 4401, firstMessageMs),
      s.expectTimeout(room, consumer, 1002, firstMessageMs),
      s.expectTimeout(room, leg, 4401, firstMessageMs),
    ]);
  });

  test('7: a first message sent late but inside the limit is accepted', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const knock = newKnock();
    const control = await s.connect(paths.control(room), 'late control');
    await sleep(firstMessageMs / 2);
    await control.sendJson({ t: 'auth', token: room.token });
    await control.expectJson({ t: 'ready' });
    await s.setKnocks(control, [knock]);

    const consumer = await s.connect(paths.consumer(room), 'late consumer');
    await sleep(firstMessageMs / 2);
    await consumer.sendJson({ t: 'knock', value: knock.value });
    const open = await control.json();
    assert.equal(open.t, 'open');

    const leg = await s.connect(paths.leg(room, open.leg), 'late leg');
    await sleep(firstMessageMs / 2);
    await leg.sendJson({ t: 'auth', token: room.token });
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
  });

  test('7: each waiting connection has its own deadline', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const early = await s.connect(paths.consumer(room), 'early consumer');
    await sleep(firstMessageMs / 2 + PAST);
    const later = await s.connect(paths.consumer(room), 'later consumer');
    // The event after the first deadline closes only the connection whose
    // deadline has passed.
    await s.expectTimeout(room, early, 1002, firstMessageMs);
    assert.equal(later.closed, null, 'later consumer closed before its own deadline');
    await later.expectAlive();
    await s.expectTimeout(room, later, 1002, firstMessageMs);
  });

  test('3.4: a leg that is not claimed in time closes the consumer 4002 and is over', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const knocked = performance.now();
    const { consumer, legId } = await s.admit(control, room, knock);
    await s.expectTimeout(room, consumer, 4002, claimMs, knocked);
    await control.expectJson({ t: 'closed', leg: legId });

    const leg = await s.claim(room, legId);
    await leg.expectClose(4404);
    // closed is sent once.
    await control.expectNothing();
  });

  test('3.4: a leg claimed late but inside the limit is paired', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    await sleep(claimMs / 2);
    assert.equal(consumer.closed, null);
    const leg = await s.claim(room, legId);
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
    // A paired leg has no deadline.
    await sleep(claimMs / 2 + PAST);
    await s.roomEvent(room);
    await consumer.expectAlive();
    await leg.expectAlive();
  });

  test('3.4: the time to claim is not extended by a leg connection that has not authenticated', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const knocked = performance.now();
    const { consumer, legId } = await s.admit(control, room, knock);
    await sleep(claimMs - firstMessageMs / 2);
    const leg = await s.connect(paths.leg(room, legId));
    await s.expectTimeout(room, consumer, 4002, claimMs, knocked);
    await control.expectJson({ t: 'closed', leg: legId });
    await leg.sendJson({ t: 'auth', token: room.token });
    await leg.expectClose(4404);
  });

  test('2: closed is not sent again when the deadline of a leg whose consumer left passes', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const knocked = performance.now();
    const { consumer, legId } = await s.admit(control, room, knock);
    consumer.close(1000);
    await control.expectJson({ t: 'closed', leg: legId });
    await sleep(knocked + claimMs + PAST - performance.now());
    await s.roomEvent(room);
    await control.expectNothing();
  });

  test('3.3: a leg that was not claimed in time no longer counts toward the limits', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const knocked = performance.now();
    const waiting = [];
    for (let i = 0; i < profile.legsPerKnock; i += 1) waiting.push(await s.admit(control, room, knock, `consumer ${i + 1}`));
    await s.refuse(room, knock);
    await sleep(knocked + claimMs + PAST - performance.now());
    await s.roomEvent(room);
    for (const { consumer } of waiting) await consumer.expectClose(4002);
    const closed = [];
    for (let i = 0; i < waiting.length; i += 1) closed.push(await control.json());
    assert.deepEqual(
      closed.map((message) => [message.t, message.leg]).sort(),
      waiting.map(({ legId }) => ['closed', legId]).sort(),
    );
    await s.admit(control, room, knock);
  });
});
