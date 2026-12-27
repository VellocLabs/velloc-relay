// Tests of the Worker for what the protocol cases do not reach: its settings,
// its default limits, and what it does without another event in the room.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newKnock, newLegId, newRoom, paths, request, scene } from '../../protocol-tests/lib/harness.mjs';
import { startWorker } from '../local.mjs';

// Starts the Worker for one test and points the scripted clients at it.
async function workerFor(t, vars) {
  const worker = await startWorker({ vars });
  process.env.RELAY_URL = worker.url;
  t.after(() => worker.stop());
  return worker;
}

test('with the default limits a full list of knock values and its admissions are kept', async (t) => {
  await workerFor(t);
  const s = scene(t);
  const room = newRoom();
  const full = Array.from({ length: 64 }, newKnock);
  const control = await s.control(room, full);
  // Ten admissions of one knock value inside the minute, and no more.
  const knock = full.at(-1);
  for (let i = 0; i < 10; i += 1) {
    const { consumer, legId } = await s.admit(control, room, knock);
    consumer.close(1000);
    await control.expectJson({ t: 'closed', leg: legId });
  }
  await s.refuse(room, knock);
  await s.admit(control, room, full[0]);

  await s.setKnocks(control, [...full, newKnock()]);
  await control.expectClose(1002);
});

test('the largest list of knock values the settings allow fits the attachment', async (t) => {
  await workerFor(t, { KNOCKS_PER_ROOM: 126, ADMISSIONS_PER_KNOCK: 12, LEGS_PER_KNOCK: 12, LEGS_PER_ROOM: 20 });
  const s = scene(t);
  const room = newRoom();
  const full = Array.from({ length: 126 }, newKnock);
  const control = await s.control(room, full);
  // Every place for an admission time of one knock value gets used.
  for (let i = 0; i < 12; i += 1) await s.admit(control, room, full.at(-1));
  await s.refuse(room, full.at(-1));
  await s.admit(control, room, full[0]);
  await control.expectAlive();
});

test('with a setting that is not valid every route is answered 503 with an empty body', async (t) => {
  for (const vars of [{ LEGS_PER_ROOM: 0 }, { CLAIM_MS: 'soon' }, { KNOCKS_PER_ROOM: 127, ADMISSIONS_PER_KNOCK: 12 }]) {
    const worker = await startWorker({ vars });
    try {
      process.env.RELAY_URL = worker.url;
      const room = newRoom();
      for (const path of [paths.control(room), paths.leg(room, newLegId()), paths.consumer(room)]) {
        assert.deepEqual(await request(path), { status: 503, body: '' }, JSON.stringify(vars));
      }
      assert.deepEqual(await request('/'), { status: 404, body: '' });
      assert.deepEqual(await request(paths.consumer(room), { upgrade: false }), { status: 404, body: '' });
    } finally {
      await worker.stop();
    }
  }
});

test('a deadline closes its connection without another event in the room', async (t) => {
  const firstMessageMs = 300;
  const claimMs = 700;
  await workerFor(t, { FIRST_MESSAGE_MS: firstMessageMs, CLAIM_MS: claimMs });
  const s = scene(t);
  const { room, knock, control } = await s.room();

  const idle = {
    control: await s.connect(paths.control(room), 'idle control'),
    consumer: await s.connect(paths.consumer(room), 'idle consumer'),
    leg: await s.connect(paths.leg(room, newLegId()), 'idle leg'),
  };
  for (const [role, code] of [['control', 4401], ['consumer', 1002], ['leg', 4401]]) {
    const closed = await idle[role].expectClose(code, firstMessageMs + 2000);
    assert.ok(closed.at - idle[role].startedAt >= firstMessageMs, `${role} closed before the limit`);
  }

  const { consumer, legId } = await s.admit(control, room, knock);
  const closed = await consumer.expectClose(4002, claimMs + 2000);
  assert.ok(closed.at - consumer.startedAt >= claimMs, 'consumer closed before the limit');
  await control.expectJson({ t: 'closed', leg: legId });
  await control.expectAlive();
});

test('a message over what the platform delivers closes its connection 1009 and the other side 1000', async (t) => {
  await workerFor(t);
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const most = 32 * 1024 * 1024;

  const pair = await s.pair(control, room, knock);
  await pair.consumer.send(Buffer.alloc(most));
  assert.equal((await pair.leg.next(20_000)).data?.length, most);
  pair.consumer.send(Buffer.alloc(most + 1)).catch(() => {});
  await pair.consumer.expectClose(1009, 20_000);
  await pair.leg.expectClose(1000);
  await control.expectJson({ t: 'closed', leg: pair.legId });
});
