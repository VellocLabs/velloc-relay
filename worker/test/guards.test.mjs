// The guards of the Worker against dials that cost too much, and that they
// keep nobody out who does nothing wrong. Everything runs in the local
// runtime; addresses are from the ranges kept for documentation.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newKnock, newLegId, newRoom, paths, request, scene, sleep } from '../../protocol-tests/lib/harness.mjs';
import { startWorker } from '../local.mjs';
import { Allowances, Door, placeOf } from '../src/door.mjs';
import { limitsFrom } from '../src/limits.mjs';

const OFFICE = { 'CF-Connecting-IP': '203.0.113.7' };
const ELSEWHERE = { 'CF-Connecting-IP': '198.51.100.9' };

async function workerFor(t, vars, options) {
  const worker = await startWorker({ vars, ...options });
  process.env.RELAY_URL = worker.url;
  t.after(() => worker.stop());
  return worker;
}

// One dial of a sharer that shows its token: 'ready' or its close event.
async function dialControl(s, room, headers) {
  const control = await s.connect(paths.control(room), 'control', headers);
  await control.sendJson({ t: 'auth', token: room.token });
  const event = await control.next();
  if (event.kind === 'close') return { control, code: event.code, reason: event.reason };
  assert.deepEqual(JSON.parse(event.text), { t: 'ready' });
  return { control, code: null };
}

const upgradeStatus = async (path, headers) => (await request(path, { headers })).status;

describe('a sharer in a loop', () => {
  test('one that is accepted and closed again and again is held back, for about ten minutes, and its guests are not disturbed', async (t) => {
    const lines = [];
    await workerFor(t, {}, { log: (line) => lines.push(line) });
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const pair = await s.pair(control, room, knock);
    control.drop();
    for (let i = 1; i < 20; i += 1) {
      const turn = await dialControl(s, room);
      assert.equal(turn.code, null, `control connection ${i + 1}`);
      turn.control.close(1000);
      await turn.control.expectClose(1000);
    }
    for (let i = 0; i < 3; i += 1) {
      const { code, reason } = await dialControl(s, room);
      assert.equal(code, 4005);
      const seconds = Number(/^retry=(\d+)$/.exec(reason)?.[1]);
      assert.ok(seconds > 540 && seconds <= 600, reason);
    }
    await pair.consumer.send(Buffer.from([1]));
    assert.equal((await pair.leg.next()).kind, 'binary');
    // The room is asleep now; it is held back all the same.
    await s.refuse(room, knock);
    await sleep(100);
    assert.ok(lines.length > 0);
    for (const line of lines) assert.ok(!line.includes(room.id) && !line.includes(room.token) && !line.includes('127.0.0.1'), line);
  });

  // The steps of a client that knows nothing of 4005: from `ready` it starts
  // again at the first one. Its times and the window are a hundredth.
  test('a client that does not know 4005 slows down by its own steps, and is let in once the time is over', async (t) => {
    const windowMs = 6_000;
    await workerFor(t, { CONTROL_WINDOW_MS: windowMs });
    const s = scene(t);
    const room = newRoom();
    const start = performance.now();
    const seen = { ready: 0, held: 0 };
    let failures = 0;
    let last = '';
    while (performance.now() - start < windowMs - 700) {
      const { control, code, reason } = await dialControl(s, room);
      if (code === null) {
        seen.ready += 1;
        failures = 0;
        control.drop();
      } else {
        assert.equal(code, 4005);
        last = reason;
        seen.held += 1;
      }
      failures += 1;
      await sleep(Math.min(10 * 2 ** (failures - 1), 300) * 0.75);
    }
    assert.equal(seen.ready, 20);
    assert.ok(seen.held > 3 && seen.held < 40, `${seen.held} held back`);
    await sleep(Number(last.slice('retry='.length)) * 1000 + 100);
    const { control, code } = await dialControl(s, room);
    assert.equal(code, null);
    await control.expectAlive();
  });
});

describe('a sharer that is held back', () => {
  test('is so for a connection made before, and in a room that has forgotten the count', async (t) => {
    await workerFor(t, { CONTROL_DIALS: 2, CONTROL_WINDOW_MS: 3_000 }, { main: 'test/forgetful.mjs' });
    const s = scene(t);
    const room = newRoom();
    const early = await s.connect(paths.control(room), 'early control');
    const [, second] = [await dialControl(s, room), await dialControl(s, room)];
    assert.equal((await dialControl(s, room)).code, 4005);
    // With the last control connection the room loses its count.
    second.control.close(1000);
    await second.control.expectClose(1000);
    await early.sendJson({ t: 'auth', token: room.token });
    assert.match((await early.expectClose(4005)).reason, /^retry=[123]$/);
    assert.equal((await dialControl(s, room)).code, 4005);
    await sleep(3_100);
    assert.equal((await dialControl(s, room)).code, null);
  });
});

describe('dials of one address', () => {
  test('guests that knock without pause do not use up the leg dials of their sharer', () => {
    const limits = limitsFrom({});
    const door = new Door();
    const dial = (role, now) => door.admits({ role, room: 'a' }, '192.0.2.1', limits, now);
    // Ten knock values, each admitted as often as a room allows, for a day.
    for (let i = 0; i < 24 * 60 * 100; i += 1) assert.ok(dial('host', i * 600), `leg ${i}`);
    assert.ok(dial('control', 24 * 60 * 60_000));
  });

  test('dials to ever new rooms free no other address of its limit', () => {
    const limits = { roomDials: 2, roomDialsPerMinute: 1, addressDials: 3, addressDialsPerMinute: 1 };
    const door = new Door();
    const dial = (address, room) => door.admits({ role: 'consumer', room }, address, limits, 0);
    assert.deepEqual(['a', 'b', 'c', 'd'].map((room) => dial('192.0.2.1', room)), [true, true, true, false]);
    for (let i = 0; i < 25_000; i += 1) dial('192.0.2.2', `room ${i}`);
    assert.equal(dial('192.0.2.1', 'e'), false);
  });

  test('a hundred sharers and their guests behind one address return at once, twice', async (t) => {
    await workerFor(t);
    const s = scene(t);
    const people = Array.from({ length: 100 }, () => ({ room: newRoom(), knock: newKnock() }));
    for (const round of [1, 2]) {
      await Promise.all(
        people.map(async ({ room, knock }) => {
          const { control, code } = await dialControl(s, room, OFFICE);
          assert.equal(code, null, `round ${round}`);
          await s.setKnocks(control, [knock]);
          const consumer = await s.connect(paths.consumer(room), 'guest', OFFICE);
          await consumer.sendJson({ t: 'knock', value: knock.value });
          const { leg: legId } = await control.json(20_000);
          const leg = await s.connect(paths.leg(room, legId), 'leg', OFFICE);
          await leg.sendJson({ t: 'auth', token: room.token });
          await leg.expectJson({ t: 'paired' }, 20_000);
          await consumer.expectJson({ t: 'paired' }, 20_000);
        }),
      );
    }
  });

  test('fifty guests of one sharer behind one address all get in at once', async (t) => {
    await workerFor(t);
    const s = scene(t);
    const room = newRoom();
    const knocks = Array.from({ length: 50 }, newKnock);
    const control = await s.control(room, knocks);
    // All of them are connected before the first one speaks.
    const guests = await Promise.all(knocks.map((_, i) => s.connect(paths.consumer(room), `guest ${i + 1}`, OFFICE)));
    await Promise.all(guests.map((guest, i) => guest.sendJson({ t: 'knock', value: knocks[i].value })));
    const open = [];
    for (const _ of guests) open.push((await control.json()).leg);
    await Promise.all(open.map((legId) => s.claim(room, legId)));
    await Promise.all(guests.map((guest) => guest.expectJson({ t: 'paired' }, 20_000)));
  });

  test('too many to one room are answered 429, for that room, that address and that kind only', async (t) => {
    await workerFor(t, { ROOM_DIALS: 5, ROOM_DIALS_PER_MINUTE: 1 });
    const s = scene(t);
    const { room, knock, control } = await s.room();
    for (let i = 0; i < 5; i += 1) assert.equal(await upgradeStatus(paths.consumer(room), OFFICE), 101);
    assert.deepEqual(await request(paths.consumer(room), { headers: OFFICE }), { status: 429, body: '' });
    assert.equal(await upgradeStatus(paths.consumer(newRoom()), OFFICE), 101);
    assert.equal(await upgradeStatus(paths.consumer(room), ELSEWHERE), 101);
    assert.equal(await upgradeStatus(paths.leg(room, newLegId()), OFFICE), 101);
    // The sharer behind the same address still gets in.
    assert.equal((await dialControl(s, room, OFFICE)).code, null);
    await control.expectClose(4409);
    assert.ok(knock);
  });

  test('wrong host tokens for one room are stopped by address, and the sharer elsewhere gets in', async (t) => {
    await workerFor(t, { ROOM_DIALS: 5, ROOM_DIALS_PER_MINUTE: 1 });
    const s = scene(t);
    const room = newRoom();
    for (let i = 0; i < 5; i += 1) {
      const wrong = await s.connect(paths.control(room), 'wrong control', OFFICE);
      await wrong.sendJson({ t: 'auth', token: newRoom().token });
      await wrong.expectClose(4401);
    }
    assert.equal(await upgradeStatus(paths.control(room), OFFICE), 429);
    assert.equal((await dialControl(s, room, ELSEWHERE)).code, null);
  });

  test('too many to any room are answered 429, and one room past its limit does not use that up', async (t) => {
    await workerFor(t, { ROOM_DIALS: 3, ROOM_DIALS_PER_MINUTE: 1, ADDRESS_DIALS: 6, ADDRESS_DIALS_PER_MINUTE: 1 });
    const room = newRoom();
    const statuses = [];
    for (let i = 0; i < 10; i += 1) statuses.push(await upgradeStatus(paths.consumer(room), OFFICE));
    assert.deepEqual(statuses, [101, 101, 101, 429, 429, 429, 429, 429, 429, 429]);
    for (let i = 0; i < 3; i += 1) assert.equal(await upgradeStatus(paths.consumer(newRoom()), OFFICE), 101);
    assert.equal(await upgradeStatus(paths.consumer(newRoom()), OFFICE), 429);
    assert.equal(await upgradeStatus(paths.consumer(newRoom()), ELSEWHERE), 101);
    assert.equal(await upgradeStatus(paths.control(newRoom()), OFFICE), 101);
  });

  test('an allowance comes back with time, and never beyond its size', () => {
    const allowances = new Allowances();
    const take = (now) => allowances.take('a', 2, 60, now);
    assert.deepEqual([take(0), take(0), take(0), take(500), take(1_000)], [true, true, false, false, true]);
    assert.deepEqual([take(3_600_000), take(3_600_000), take(3_600_000)], [true, true, false]);
    // A clock that goes back gives nothing.
    assert.equal(take(0), false);
  });

  test('a place that has not dialled for an hour is forgotten, and the list has an end', () => {
    const allowances = new Allowances();
    allowances.take('a', 2, 1, 0);
    allowances.take('b', 2, 1, 1_800_000);
    assert.equal(allowances.size, 2);
    allowances.take('b', 2, 1, 3_600_000);
    assert.equal(allowances.size, 1);
    for (let i = 0; i < 25_000; i += 1) allowances.take(`c ${i}`, 2, 1, 3_600_000);
    assert.equal(allowances.size, 20_000);
  });

  test('an IPv6 address stands for its first 64 bits', () => {
    for (const same of ['2001:db8:1:2::1', '2001:db8:1:2:3:4:5:6', '2001:DB8:1:2::', '2001:0db8:0001:0002::9']) {
      assert.equal(placeOf(same), '2001:db8:1:2');
    }
    assert.equal(placeOf('2001:db8::1'), '2001:db8:0:0');
    assert.equal(placeOf('::1'), '0:0:0:0');
    assert.equal(placeOf('2001:db8:1::2:3:4:5'), '2001:db8:1:0');
    assert.equal(placeOf('203.0.113.7'), '203.0.113.7');
    assert.equal(placeOf('::ffff:203.0.113.7'), '203.0.113.7');
  });
});

describe('a computer that vanished', () => {
  test('a sharer that sends no heartbeat any more is let go at the next dial, and can return', async (t) => {
    await workerFor(t, { CONTROL_SILENT_MS: 600 });
    const s = scene(t);
    const { room, knock, control } = await s.room();
    await control.expectAlive();
    await sleep(300);
    await control.expectAlive();
    await sleep(400);
    // Silent for less than the limit.
    await s.admit(control, room, knock);
    await sleep(900);
    const closing = s.refuse(room, knock);
    // The limit is per connection that counts as the sharer; the leg that was
    // waiting is told nothing.
    await closing;
    await control.expectClose(1001);
    await s.pair(await s.control(room, [knock]), room, knock);
  });

  test('its paused list is kept from the last heartbeat, not from when the room noticed', async (t) => {
    await workerFor(t, { CONTROL_SILENT_MS: 300, PAUSED_KEEP_MS: 2_000 });
    const s = scene(t);
    const [room, paused] = [newRoom(), newKnock()];
    const control = await s.control(room, [], 'control', [paused]);
    await sleep(1_400);
    await control.expectAlive();
    const heard = performance.now();
    // The alarm of the list is the first to notice.
    await control.expectClose(1001);
    assert.ok(performance.now() - heard >= 300);
    await s.refusePaused(room, paused);
    await sleep(heard + 2_300 - performance.now());
    await s.refuse(room, paused);
  });

  test('a connection that never sent a heartbeat is not taken for dead', async (t) => {
    await workerFor(t, { CONTROL_SILENT_MS: 200, PAIRED_SILENT_MS: 200 });
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const pair = await s.pair(control, room, knock);
    await sleep(400);
    await s.roomEvent(room);
    for (const one of [control, pair.consumer, pair.leg]) await one.expectAlive();
  });

  test('dead guests do not keep the next connection of the same person out, and what is alive stays', async (t) => {
    await workerFor(t, { PAIRED_SILENT_MS: 600 });
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const dead = [await s.pair(control, room, knock), await s.pair(control, room, knock)];
    for (const { consumer } of dead) await consumer.expectAlive();
    await sleep(800);
    // The one the sharer has just heard from is alive on that side only.
    await dead[0].leg.expectAlive();
    const consumer = await s.knock(room, knock);
    for (const { consumer: gone, leg } of dead) {
      await gone.expectClose(1001);
      await leg.expectClose(1000);
    }
    const seen = [await control.json(), await control.json(), await control.json()];
    assert.deepEqual(seen.map(({ t: what }) => what), ['closed', 'closed', 'open']);
    await s.claim(room, seen[2].leg);
    await consumer.expectJson({ t: 'paired' });
  });

  test('a pair that sends messages but no further heartbeat is alive', async (t) => {
    await workerFor(t, { PAIRED_SILENT_MS: 600 });
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg } = await s.pair(control, room, knock);
    await consumer.expectAlive();
    for (let i = 0; i < 4; i += 1) {
      await sleep(250);
      await consumer.send(Buffer.from([i]));
      await leg.next();
    }
    await s.roomEvent(room);
    await consumer.expectAlive();
  });
});
