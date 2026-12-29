// Tests of the Worker for what the protocol cases do not reach: its settings,
// its default limits, and what it does without another event in the room.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { test } from 'node:test';

import { IDLE, newKnock, newLegId, newRoom, paths, request, scene, sleep } from '../../protocol-tests/lib/harness.mjs';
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

test('a consumer that asks is told its address and country as Cloudflare says them', async (t) => {
  await workerFor(t);
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const said = { 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': 'NZ' };
  for (const asks of [true, false]) {
    const consumer = await s.connect(paths.consumer(room), 'consumer', said);
    await consumer.sendJson({ t: 'knock', value: knock.value, ...(asks && { where: true }) });
    await s.claim(room, (await control.json()).leg);
    const told = asks ? { where: { ip: '203.0.113.7', country: 'NZ' } } : {};
    assert.deepEqual(await consumer.json(), { t: 'paired', ...told });
  }
});

test('a country that Cloudflare does not know, and Tor, are left out', async (t) => {
  await workerFor(t);
  const s = scene(t);
  const { room, knock, control } = await s.room();
  for (const country of ['XX', 'T1']) {
    const consumer = await s.connect(paths.consumer(room), 'consumer', { 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': country });
    await consumer.sendJson({ t: 'knock', value: knock.value, where: true });
    await s.claim(room, (await control.json()).leg);
    await consumer.expectJson({ t: 'paired', where: { ip: '203.0.113.7' } });
  }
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

test('paused knock values outlast an object that has left memory, with and without a sharer', async (t) => {
  await workerFor(t);
  const s = scene(t);
  const paused = newKnock();
  const [online, offline] = [newRoom(), newRoom()];
  const control = await s.control(online, [], 'control', [paused]);
  const gone = await s.control(offline, [], 'control that leaves', [paused]);
  gone.close(1000);
  await gone.expectClose(1000);

  // With the default limit no alarm wakes the rooms meanwhile.
  await sleep(IDLE);
  await s.refusePaused(online, paused);
  await s.refusePaused(offline, paused);
  await s.refuse(offline, newKnock());
  await control.expectAlive();
});

test('the deadline of a connection and the end of the paused list each keep their alarm', async (t) => {
  const firstMessageMs = 300;
  const pausedKeepMs = 1500;
  await workerFor(t, { FIRST_MESSAGE_MS: firstMessageMs, PAUSED_KEEP_MS: pausedKeepMs });
  const s = scene(t);
  const room = newRoom();
  const paused = newKnock();
  const control = await s.control(room, [], 'control', [paused]);
  control.close(1000);
  await control.expectClose(1000);
  const left = performance.now();

  // The alarm fires for this connection, whose end leaves the room without
  // any, and the paused list is still there.
  const idle = await s.connect(paths.consumer(room), 'idle consumer');
  await idle.expectClose(1002, firstMessageMs + 1000);
  await s.refusePaused(room, paused);
  await sleep(left + pausedKeepMs + 250 - performance.now());
  await s.refuse(room, paused);

  // A room whose storage was cleared starts again like a new one.
  const again = await s.connect(paths.consumer(room), 'idle consumer after');
  await again.expectClose(1002, firstMessageMs + 1000);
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

test('a side that takes nothing ends the pair once more than the backlog limit waits for it', async (t) => {
  await workerFor(t, { BACKLOG_BYTES: 1024 * 1024 });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const pair = await s.pair(control, room, knock);
  // The sharer's half stops reading. The consumer sends far more than the
  // limit and than the two machines' network buffers take.
  pair.leg.ws.pause();
  const chunk = Buffer.alloc(1024 * 1024);
  let sent = 0;
  while (pair.consumer.closed === null && sent < 256) {
    await pair.consumer.send(chunk).catch(() => {});
    sent += 1;
  }
  const closed = await pair.consumer.expectClose(1000);
  assert.equal(closed.reason, '');
  await control.expectJson({ t: 'closed', leg: pair.legId });
  // The room goes on working.
  await s.pair(control, room, knock);
});

// Opens a WebSocket by hand and stays silent. Resolves to the socket and a
// promise of the first frame the relay sends.
function silentClient(worker, path) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(worker.port, '127.0.0.1', () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: relay\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
          `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`,
      );
    });
    socket.on('error', reject);
    socket.once('data', (head) => {
      assert.match(head.toString('latin1'), /^HTTP\/1\.1 101 /);
      const rest = head.subarray(head.indexOf('\r\n\r\n') + 4);
      const frame = rest.length > 0 ? Promise.resolve(rest) : new Promise((next) => socket.once('data', next));
      resolve({ socket, frame });
    });
  });
}

test('a connection that never answers its close counts for nothing and disturbs nothing', async (t) => {
  const pendingConsumersPerRoom = 2;
  const worker = await workerFor(t, { FIRST_MESSAGE_MS: 300, PENDING_CONSUMERS_PER_ROOM: pendingConsumersPerRoom });
  const s = scene(t);
  const { room, knock, control } = await s.room();

  // More silent consumers than may wait: some are closed 4001 at once and
  // the others 1002 when their time is up. None answers.
  const silent = [];
  for (let i = 0; i < pendingConsumersPerRoom + 3; i += 1) silent.push(await silentClient(worker, paths.consumer(room)));
  t.after(() => silent.forEach(({ socket }) => socket.destroy()));
  const codes = [];
  for (const { frame } of silent) {
    const bytes = await frame;
    assert.equal(bytes[0], 0x88, 'a close frame');
    codes.push(bytes.readUInt16BE(2));
  }
  assert.deepEqual(codes.sort(), [1002, 1002, 4001, 4001, 4001]);

  // What such a connection still sends is ignored: a masked text frame.
  for (const { socket } of silent) socket.write(Buffer.from([0x81, 0x81, 0, 0, 0, 0, 0x78]));
  await sleep(100);

  // They take no place among the consumers that have sent no first message,
  // and the room admits and pairs as before.
  const waiting = [];
  for (let i = 0; i < pendingConsumersPerRoom; i += 1) waiting.push(await s.connect(paths.consumer(room), `consumer ${i + 1}`));
  for (const consumer of waiting) await consumer.expectAlive();
  await waiting[0].sendJson({ t: 'knock', value: knock.value });
  const open = await control.json();
  assert.equal(open.t, 'open');
  const leg = await s.claim(room, open.leg);
  await leg.expectJson({ t: 'paired' });
  await waiting[0].expectJson({ t: 'paired' });
});

test('a closed connection that goes on sending is cut off with its room, which then works again', async (t) => {
  const worker = await workerFor(t, { FIRST_MESSAGE_MS: 200, MESSAGE_BURST: 50, MESSAGES_PER_SECOND: 1 });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const { socket, frame } = await silentClient(worker, paths.consumer(room));
  await frame;
  const cut = new Promise((resolve) => socket.once('close', resolve));
  const message = Buffer.from([0x81, 0x81, 0, 0, 0, 0, 0x78]);
  for (let i = 0; i < 40; i += 1) socket.write(message);
  await control.expectAlive();
  for (let i = 0; i < 40; i += 1) socket.write(message);
  await cut;
  await control.expectClose(1006);
  await s.pair(await s.control(room, [knock]), room, knock);
});

test('a room with too many connections that its clients do not let go of is reset, and then works again', async (t) => {
  const connections = 10;
  const worker = await workerFor(t, { FIRST_MESSAGE_MS: 200, CONNECTIONS_PER_ROOM: connections });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const held = [];
  t.after(() => held.forEach(({ socket }) => socket.destroy()));
  while (held.length < connections - 1) held.push(await silentClient(worker, paths.leg(room, newLegId())));
  await Promise.all(held.map(({ frame }) => frame));
  await control.expectAlive();
  assert.deepEqual(await request(paths.consumer(room)), { status: 503, body: '' });
  await control.expectClose(1006);
  await s.pair(await s.control(room, [knock]), room, knock);
});

test('no consumer is admitted while too much waits in the room, also for a connection that is closed', async (t) => {
  const mebibyte = 1024 * 1024;
  await workerFor(t, { BACKLOG_BYTES: 4 * mebibyte, ROOM_BACKLOG_BYTES: 2 * mebibyte });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const pair = await s.pair(control, room, knock);
  pair.leg.ws.pause();
  for (let sent = 0; pair.consumer.closed === null && sent < 256; sent += 1) {
    await pair.consumer.send(Buffer.alloc(mebibyte)).catch(() => {});
  }
  await pair.consumer.expectClose(1000);
  await control.expectJson({ t: 'closed', leg: pair.legId });
  await s.refuse(room, knock);
  pair.leg.drop();
  await sleep(300);
  await s.admit(control, room, knock);
});
