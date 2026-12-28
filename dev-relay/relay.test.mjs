// Tests of the development relay for what the protocol cases do not reach:
// its settings and how it protects itself.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { test } from 'node:test';

import { newKnock, newRoom, paths, scene, sleep } from '../protocol-tests/lib/harness.mjs';
import { DEFAULT_LIMITS, resolveLimits } from './limits.mjs';
import { createRelay } from './relay.mjs';

// Starts a relay for one test and points the scripted clients at it.
async function relayFor(t, options) {
  const relay = await createRelay({ port: 0, ...options });
  process.env.RELAY_URL = relay.url;
  t.after(() => relay.close());
  return relay;
}

// Sends `head` on a new TCP connection to the relay. Resolves to everything
// the relay answered once the relay has closed the connection.
function rawExchange(relay, head) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(relay.port, '127.0.0.1', () => socket.write(head));
    const chunks = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('latin1')));
    socket.on('error', reject);
    // The client never closes first: the test passes only if the relay does.
    socket.setTimeout(3000, () => {
      socket.destroy();
      reject(new Error('the relay left the connection open'));
    });
  });
}

const NOT_FOUND = /^HTTP\/1\.1 404 Not Found\r\n(?:[^\r\n]+\r\n)*\r\n$/;

test('limits default to PROTOCOL.md section 7 and reject what is not a limit', () => {
  assert.deepEqual(resolveLimits(), DEFAULT_LIMITS);
  assert.deepEqual(resolveLimits({ claimMs: 20 }), { ...DEFAULT_LIMITS, claimMs: 20 });
  assert.throws(() => resolveLimits({ claimSeconds: 2 }), /unknown limit/);
  for (const value of [0, -1, 1.5, '5', null, Infinity]) {
    assert.throws(() => resolveLimits({ claimMs: value }), /positive integer/);
  }
});

test('a limit longer than one timer can wait does not end early', async (t) => {
  await relayFor(t, { limits: { pausedKeepMs: 2 ** 32 } });
  const s = scene(t);
  const room = newRoom();
  const paused = newKnock();
  const control = await s.control(room, [], 'control', [paused]);
  control.close(1000);
  await control.expectClose(1000);
  await sleep(100);
  await s.refusePaused(room, paused);
});

test('a forwarded-message limit below the relay-message limit is enforced', async (t) => {
  await relayFor(t, { limits: { forwardedMessageBytes: 1024, relayMessageBytes: 4096 } });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const { consumer, leg } = await s.pair(control, room, knock);
  await consumer.send(Buffer.alloc(1024));
  assert.equal((await leg.next()).data?.length, 1024);
  await consumer.send(Buffer.alloc(1025));
  await consumer.expectClose(1009);
  await leg.expectClose(1000);
});

test('a side that takes nothing of what is forwarded to it is dropped and the pair ends', async (t) => {
  await relayFor(t, { stallMs: 300 });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const { consumer, leg, legId } = await s.pair(control, room, knock);
  consumer.ws.pause();
  const chunk = Buffer.alloc(1024 * 1024);
  for (let i = 0; i < 48; i += 1) leg.send(chunk).catch(() => {});
  await control.expectJson({ t: 'closed', leg: legId });
  await leg.expectClose(1000);
});

test('a side that is slow but takes what is forwarded to it keeps its pair', async (t) => {
  await relayFor(t, { stallMs: 300 });
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const { consumer, leg } = await s.pair(control, room, knock);
  const chunk = Buffer.alloc(1024 * 1024);
  const count = 48;
  consumer.ws.pause();
  const sent = Promise.all(Array.from({ length: count }, () => leg.send(chunk)));
  // The consumer reads in short bursts with pauses shorter than stallMs.
  const reading = setInterval(() => {
    consumer.ws.resume();
    setTimeout(() => consumer.ws.pause(), 20);
  }, 100);
  t.after(() => clearInterval(reading));
  for (let i = 0; i < count; i += 1) assert.equal((await consumer.next(15000)).data?.length, chunk.length);
  await sent;
  clearInterval(reading);
  consumer.ws.resume();
  await leg.expectAlive();
  await control.expectNothing();
});

test('a request that is not a WebSocket upgrade of a route is answered 404 and its connection closed', async (t) => {
  const relay = await relayFor(t);
  const room = 'a'.repeat(64);
  const upgrade = 'Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n';
  const key = 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n';
  const requests = {
    'an upgrade of another path': `GET /x HTTP/1.1\r\nHost: relay\r\n${upgrade}${key}\r\n`,
    'an upgrade without a key': `GET /r/${room}/rt HTTP/1.1\r\nHost: relay\r\n${upgrade}\r\n`,
    'an upgrade of another version': `GET /r/${room}/rt HTTP/1.1\r\nHost: relay\r\n${upgrade.replace('13', '12')}${key}\r\n`,
    'an upgrade to another protocol': `GET /r/${room}/rt HTTP/1.1\r\nHost: relay\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n`,
    'a POST with upgrade headers': `POST /r/${room}/rt HTTP/1.1\r\nHost: relay\r\nContent-Length: 0\r\n${upgrade}${key}\r\n`,
    'a CONNECT': 'CONNECT relay:443 HTTP/1.1\r\nHost: relay:443\r\n\r\n',
    'a plain GET that asks to close': `GET /r/${room}/rt HTTP/1.1\r\nHost: relay\r\nConnection: close\r\n\r\n`,
  };
  for (const [what, head] of Object.entries(requests)) {
    assert.match(await rawExchange(relay, head), NOT_FOUND, what);
  }
});

test('a consumer that asks is told its address and the country the relay was given', async (t) => {
  const relay = await createRelay({ port: 0, country: 'NL' });
  t.after(() => relay.close());
  process.env.RELAY_URL = relay.url;
  const s = scene(t);
  const { room, knock, control } = await s.room();
  const consumer = await s.connect(paths.consumer(room), 'consumer');
  await consumer.sendJson({ t: 'knock', value: knock.value, where: true });
  const leg = await s.claim(room, (await control.json()).leg);
  await consumer.expectJson({ t: 'paired', where: { ip: '127.0.0.1', country: 'NL' } });
  await leg.expectJson({ t: 'paired' });
});

test('close resolves while clients of every kind are still connected', async (t) => {
  const relay = await createRelay({ port: 0 });
  process.env.RELAY_URL = relay.url;
  const s = scene(t);
  const { room, knock, control } = await s.room();
  await s.pair(control, room, knock);
  const idle = net.connect(relay.port, '127.0.0.1');
  idle.on('error', () => {});
  t.after(() => idle.destroy());
  await new Promise((resolve) => idle.once('connect', resolve));
  await relay.close();
  await control.expectClose(1006);
});

test('a relay that still keeps paused knock values lets its process end after close', async () => {
  const script = `
    import { newKnock, newRoom, scene } from './protocol-tests/lib/harness.mjs';
    import { createRelay } from './dev-relay/relay.mjs';
    const relay = await createRelay({ port: 0 });
    process.env.RELAY_URL = relay.url;
    const s = scene({ after() {} });
    const control = await s.control(newRoom(), [], 'control', [newKnock()]);
    control.close(1000);
    await control.expectClose(1000);
    await relay.close();`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: new URL('..', import.meta.url),
    stdio: ['ignore', 'ignore', 'inherit'],
    timeout: 10_000,
  });
  const [code, signal] = await once(child, 'exit');
  assert.deepEqual({ code, signal }, { code: 0, signal: null });
});
