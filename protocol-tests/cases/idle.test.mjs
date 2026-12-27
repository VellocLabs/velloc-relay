// PROTOCOL.md sections 7 and 9: a relay may clear what it holds in memory
// about a room between events. Each case leaves a room without events for
// long enough for a relay to have done so, and checks that nothing a client
// can see has changed. Heartbeats go on meanwhile: they are not room events.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { IDLE, newKnock, newRoom, profile, scene, sleep } from '../lib/harness.mjs';

// Leaves the room of `clients` without events for IDLE, with a heartbeat on
// every connection part of the way through.
async function idle(clients) {
  await sleep(IDLE / 2);
  for (const client of clients) await client.expectAlive();
  await sleep(IDLE / 2);
}

async function expectForwarding({ consumer, leg }) {
  await consumer.send(Buffer.from('to the sharer'));
  assert.equal((await leg.next()).data?.toString(), 'to the sharer');
  await leg.send('to the consumer');
  assert.equal(await consumer.text(), 'to the consumer');
}

describe('9 an idle room', { concurrency: true }, () => {
  test('9: a room that was idle still has its sharer, its list of knock values and its legs', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [knock, other] = [newKnock(), newKnock()];
    const control = await s.control(room, [knock, other]);
    const first = await s.pair(control, room, knock);

    await idle([control, first.consumer, first.leg]);

    await expectForwarding(first);
    // The legs that existed before still count toward the limit per knock
    // value, and the list of knock values is the one that was sent.
    for (let i = 1; i < profile.legsPerKnock; i += 1) await s.pair(control, room, knock);
    await s.refuse(room, knock);
    await s.refuse(room, newKnock());
    const second = await s.pair(control, room, other);
    await expectForwarding(second);

    first.consumer.close(4420);
    await first.leg.expectClose(4420);
    await control.expectJson({ t: 'closed', leg: first.legId });
    await control.expectNothing();
  });

  test('9: a control connection that was idle is still the one a new control connection replaces', async (t) => {
    const s = scene(t);
    const { room, knock, control: first } = await s.room();

    await idle([first]);

    const second = await s.control(room, undefined, 'second control');
    await first.expectClose(4409);
    // The new control connection starts with an empty list.
    await s.refuse(room, knock);
    await s.setKnocks(second, [knock]);
    await s.admit(second, room, knock);
  });

  test('9: a pair that was idle without a control connection still ends as a pair', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const pair = await s.pair(control, room, knock);
    control.close(1000);
    await control.expectClose(1000);

    await idle([pair.consumer, pair.leg]);

    await expectForwarding(pair);
    // No sharer: nobody is admitted, and a new control connection hears of
    // the end of the leg that was paired before it came.
    await s.refuse(room, knock);
    const next = await s.control(room, [knock], 'next control');
    pair.leg.close(1000);
    await pair.consumer.expectClose(1000);
    await next.expectJson({ t: 'closed', leg: pair.legId });
  });
});
