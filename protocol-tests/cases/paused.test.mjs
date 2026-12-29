// PROTOCOL.md sections 2, 3 and 7: paused knock values.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { IDLE, PAST, newKnock, newRoom, profile, scene, sleep } from '../lib/harness.mjs';

const { pausedKeepMs } = profile;

// A room with a sharer that admits one knock value and has paused another.
async function pausedRoom(s) {
  const room = newRoom();
  const [knock, paused] = [newKnock(), newKnock()];
  const control = await s.control(room, [knock], 'control', [paused]);
  return { room, knock, paused, control };
}

async function leave(control) {
  control.close(1000);
  await control.expectClose(1000);
}

describe('2, 3 paused knock values', { concurrency: true }, () => {
  test('3.3: a paused knock value is closed 4003 without an open, and others are admitted as before', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control } = await pausedRoom(s);
    const closed = await s.refusePaused(room, paused);
    assert.equal(closed.reason, '');
    await control.expectNothing();
    await s.admit(control, room, knock);
    await s.refuse(room, newKnock());
    await control.expectAlive();
  });

  test('2: a knock value put back in set is admitted again, and one in neither list is refused with 4001', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control } = await pausedRoom(s);
    // Refusals of a paused value count as no admission and no leg.
    for (let i = 0; i <= Math.max(profile.admissionsPerKnock, profile.legsPerRoom); i += 1) await s.refusePaused(room, paused);
    await s.setKnocks(control, [paused], [knock]);
    await s.admit(control, room, paused);
    await s.refusePaused(room, knock);

    await s.setKnocks(control, [paused], []);
    await s.refuse(room, knock);
  });

  test('2: knocks without paused clears the paused list', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control } = await pausedRoom(s);
    await s.setKnocks(control, [knock]);
    await s.refuse(room, paused);
    await leave(control);
    await s.refuse(room, paused);
  });

  test('2: a hash in both lists is paused', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [knock, both] = [newKnock(), newKnock()];
    const control = await s.control(room, [both, knock], 'control', [both]);
    await s.refusePaused(room, both);
    await s.admit(control, room, knock);
    await control.expectAlive();
  });

  test('2, 7: set and paused together hold at most the limit of entries', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const full = Array.from({ length: profile.knocksPerRoom }, newKnock);
    const control = await s.control(room, full.slice(0, 1), 'control', full.slice(1));
    await s.refusePaused(room, full.at(-1));
    await s.admit(control, room, full[0]);
    await s.setKnocks(control, [], full);
    await s.refusePaused(room, full[0]);

    // An entry in both lists counts twice.
    await s.setKnocks(control, full.slice(0, 1), full);
    await control.expectClose(1002);
  });

  test('2: pausing a knock value does not close legs already paired', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg } = await s.pair(control, room, knock);
    await s.setKnocks(control, [], [knock]);
    await s.refusePaused(room, knock);
    await consumer.send('to the sharer');
    assert.equal(await leg.text(), 'to the sharer');
    await leg.send('to the consumer');
    assert.equal(await consumer.text(), 'to the consumer');
    await control.expectNothing();
  });

  test('3.3: without a sharer a paused knock value is closed 4003 and every other one 4001', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control } = await pausedRoom(s);
    await leave(control);
    await s.refusePaused(room, paused);
    await s.refuse(room, knock);
    await s.refuse(room, newKnock());
    await s.refusePaused(room, paused);
  });

  test('2: the paused list stays when the control connection is replaced, until the first knocks of the new one', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control: first } = await pausedRoom(s);
    const second = await s.control(room, undefined, 'second control');
    await first.expectClose(4409);
    await s.refusePaused(room, paused);
    await s.refuse(room, knock);
    await second.expectNothing();
    await s.setKnocks(second, [knock]);
    await s.refuse(room, paused);
    await s.admit(second, room, knock);
  });

  test('2, 7: the paused list is forgotten once the room has had no control connection for the limit', async (t) => {
    const s = scene(t);
    const { room, paused, control } = await pausedRoom(s);
    // It does not run out while the sharer is connected.
    await sleep(pausedKeepMs * 1.5);
    await s.refusePaused(room, paused);
    await leave(control);
    const left = performance.now();
    await sleep(pausedKeepMs / 2);
    // Being asked for does not extend it.
    await s.refusePaused(room, paused);
    await sleep(left + pausedKeepMs + PAST - performance.now());
    await s.refuse(room, paused);

    // A sharer that comes back does not bring it back.
    const next = await s.control(room, undefined, 'next control');
    await s.refuse(room, paused);
    await next.expectAlive();
  });

  test('2, 7: a control connection that returns in time ends the countdown', async (t) => {
    const s = scene(t);
    const { room, paused, control } = await pausedRoom(s);
    await leave(control);
    await sleep(pausedKeepMs / 2);
    const next = await s.control(room, undefined, 'next control');
    await sleep(pausedKeepMs + PAST);
    await s.refusePaused(room, paused);
    await next.expectAlive();
  });

  test('2, 7: a sharer that came back is still found once the time of a paused list has passed', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    await leave(control);
    const next = await s.control(room, [knock], 'next control');
    await sleep(pausedKeepMs + PAST);
    await s.admit(next, room, knock);
  });

  test('2, 7: the paused list is forgotten while a paired leg keeps the room in use', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control } = await pausedRoom(s);
    const { consumer, leg } = await s.pair(control, room, knock);
    await leave(control);
    await s.refusePaused(room, paused);
    await sleep(pausedKeepMs + PAST);
    await s.refuse(room, paused);
    await consumer.expectAlive();
    await leg.expectAlive();
  });

  test('9: a room that was idle still has its paused list', async (t) => {
    const s = scene(t);
    const { room, knock, paused, control } = await pausedRoom(s);
    await sleep(IDLE);
    await s.refusePaused(room, paused);
    await s.admit(control, room, knock);
  });
});
