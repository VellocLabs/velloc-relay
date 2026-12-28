// PROTOCOL.md section 3: the consumer connection.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PAST, newKnock, newRoom, paths, profile, scene, sleep } from '../lib/harness.mjs';

// Admits consumers until `count` legs wait in the room, spread over as few
// knock values as the per-knock limit allows. Returns what was admitted.
async function fillRoom(s, control, room, knocks, count) {
  const admitted = [];
  for (let i = 0; i < count; i += 1) {
    const knock = knocks[Math.floor(i / profile.legsPerKnock)];
    admitted.push({ knock, ...(await s.admit(control, room, knock, `consumer ${i + 1}`)) });
  }
  return admitted;
}

describe('3 consumer connection', { concurrency: true }, () => {
  test('3.1-3.5: an admitted consumer is announced with open and hears paired once the leg is claimed', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    await consumer.expectNothing();
    const leg = await s.claim(room, legId);
    await consumer.expectJson({ t: 'paired' });
    await leg.expectJson({ t: 'paired' });
    await control.expectNothing();
  });

  test('3.2, 3.5: a consumer that asks is told where it connects from; the sharer is not', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const consumer = await s.connect(paths.consumer(room), 'consumer that asks');
    await consumer.sendJson({ t: 'knock', value: knock.value, where: true });
    const open = await control.json();
    assert.deepEqual(Object.keys(open).sort(), ['knock', 'leg', 't'], 'fields of open');
    const leg = await s.claim(room, open.leg);
    const { t: type, where, ...rest } = await consumer.json();
    assert.equal(type, 'paired');
    assert.deepEqual(rest, {});
    assert.equal(typeof where, 'object');
    for (const [key, value] of Object.entries(where)) {
      assert.ok(['ip', 'country'].includes(key), key);
      assert.equal(typeof value, 'string');
    }
    await leg.expectJson({ t: 'paired' });
  });

  for (const where of [false, null, 'yes', {}]) {
    test(`3.2: a knock with where ${JSON.stringify(where)} is closed 1002`, async (t) => {
      const s = scene(t);
      const { room, knock } = await s.room();
      const consumer = await s.connect(paths.consumer(room), 'consumer');
      await consumer.sendJson({ t: 'knock', value: knock.value, where });
      await consumer.expectClose(1002);
    });
  }

  test('3.3: a room that does not exist refuses with 4001', async (t) => {
    const s = scene(t);
    await s.refuse(newRoom(), newKnock());
  });

  test('3.3: a knock value that is not in the list is refused with 4001', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    await s.refuse(room, newKnock());
    await control.expectNothing();
    await s.admit(control, room, knock);
  });

  test('3.3, 7: a knock value has at most the limit of legs, paired or waiting', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [knock, other] = [newKnock(), newKnock()];
    const control = await s.control(room, [knock, other]);
    assert.ok(profile.legsPerKnock >= 2);
    const paired = await s.pair(control, room, knock);
    for (let i = 1; i < profile.legsPerKnock; i += 1) await s.admit(control, room, knock, `waiting consumer ${i}`);

    await s.refuse(room, knock);
    // The limit is per knock value.
    await s.admit(control, room, other);

    // A leg that is over no longer counts.
    paired.consumer.close(1000);
    await control.expectJson({ t: 'closed', leg: paired.legId });
    await s.admit(control, room, knock);
  });

  test('3.3, 7: a room has at most the limit of legs, paired or waiting', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const knocks = Array.from({ length: Math.floor(profile.legsPerRoom / profile.legsPerKnock) + 1 }, newKnock);
    // The cases need the room limit to be reached while the last knock
    // value still has room for a leg of its own.
    assert.ok(profile.legsPerRoom % profile.legsPerKnock !== 0);
    const control = await s.control(room, knocks);
    const legs = await fillRoom(s, control, room, knocks, profile.legsPerRoom - 1);
    const last = await s.pair(control, room, knocks.at(-1));

    await s.refuse(room, knocks.at(-1));

    last.leg.close(1000);
    await control.expectJson({ t: 'closed', leg: last.legId });
    await s.admit(control, room, knocks.at(-1));
    await s.refuse(room, knocks.at(-1));

    legs[0].consumer.close(1000);
    await control.expectJson({ t: 'closed', leg: legs[0].legId });
    await s.admit(control, room, knocks.at(-1));
  });

  test('3.3, 7: a knock value is admitted at most the limit of times inside the window', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [knock, other] = [newKnock(), newKnock()];
    const control = await s.control(room, [knock, other]);
    let lastAdmission;
    for (let i = 0; i < profile.admissionsPerKnock; i += 1) {
      const { consumer, legId, admittedAt } = await s.admit(control, room, knock, `consumer ${i + 1}`);
      lastAdmission = admittedAt;
      consumer.close(1000);
      await control.expectJson({ t: 'closed', leg: legId });
    }
    await s.refuse(room, knock);
    // The count is per knock value.
    const another = await s.admit(control, room, other);
    another.consumer.close(1000);
    await control.expectJson({ t: 'closed', leg: another.legId });
    await s.refuse(room, knock);

    // Refusals are not admissions: once the window has passed since the
    // last admission the value is admitted again.
    await sleep(lastAdmission + profile.admissionWindowMs + PAST - performance.now());
    await s.admit(control, room, knock);
  });

  test('3.3: every refusal looks the same to the consumer', async (t) => {
    const s = scene(t);
    const refusals = {};

    refusals['no room'] = await s.refuse(newRoom(), newKnock());

    const noKnocks = newRoom();
    await s.control(noKnocks);
    refusals['a control connection that has not sent knocks'] = await s.refuse(noKnocks, newKnock());

    const closed = await s.room();
    closed.control.close(1000);
    await closed.control.expectClose(1000);
    refusals['a control connection that closed'] = await s.refuse(closed.room, closed.knock);

    const listed = await s.room();
    refusals['a knock value that is not in the list'] = await s.refuse(listed.room, newKnock());

    const perKnock = await s.room();
    await fillRoom(s, perKnock.control, perKnock.room, [perKnock.knock], profile.legsPerKnock);
    refusals['a knock value at its limit of legs'] = await s.refuse(perKnock.room, perKnock.knock);

    const full = newRoom();
    const knocks = Array.from({ length: Math.floor(profile.legsPerRoom / profile.legsPerKnock) + 1 }, newKnock);
    const fullControl = await s.control(full, knocks);
    await fillRoom(s, fullControl, full, knocks, profile.legsPerRoom);
    refusals['a room at its limit of legs'] = await s.refuse(full, knocks.at(-1));

    const rate = await s.room();
    for (let i = 0; i < profile.admissionsPerKnock; i += 1) {
      const { consumer, legId } = await s.admit(rate.control, rate.room, rate.knock);
      consumer.close(1000);
      await rate.control.expectJson({ t: 'closed', leg: legId });
    }
    refusals['a knock value at its limit of admissions'] = await s.refuse(rate.room, rate.knock);

    const crowded = newRoom();
    for (let i = 0; i < profile.pendingConsumersPerRoom; i += 1) await s.connect(paths.consumer(crowded), `idle consumer ${i + 1}`);
    const extra = await s.connect(paths.consumer(crowded), 'consumer over the limit');
    refusals['a room at its limit of consumers without a first message'] = await extra.expectClose(4001);

    const [reference] = Object.values(refusals);
    for (const [what, refusal] of Object.entries(refusals)) {
      assert.equal(refusal.code, 4001, what);
      assert.equal(refusal.reason, reference.reason, `close reason for ${what}`);
    }
  });

  test('3: a consumer that sends data before paired is closed 1002 and its leg is over', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    for (const early of [Buffer.from('early'), 'early', JSON.stringify({ t: 'knock', value: knock.value })]) {
      const { consumer, legId } = await s.admit(control, room, knock);
      await consumer.send(early);
      await consumer.expectClose(1002);
      await control.expectJson({ t: 'closed', leg: legId });
      const leg = await s.claim(room, legId);
      await leg.expectClose(4404);
    }
  });

  test('3.4: every admission gets a leg id of its own', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const ids = new Set();
    for (let i = 0; i < profile.admissionsPerKnock; i += 1) {
      const { consumer, legId } = await s.admit(control, room, knock);
      ids.add(legId);
      consumer.close(1000);
      await control.expectJson({ t: 'closed', leg: legId });
    }
    assert.equal(ids.size, profile.admissionsPerKnock);
  });
});
