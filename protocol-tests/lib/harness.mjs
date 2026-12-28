// Scripted clients for the protocol cases. Everything here speaks to the
// relay at RELAY_URL through WebSocket connections and nothing else.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { WebSocket } from 'ws';

// The limits the relay under test was started with.
export const profile = Object.freeze(JSON.parse(readFileSync(new URL('../profile.json', import.meta.url), 'utf8')));

// How long a case waits for something the relay must do.
export const WAIT = 5000;
// How long a case watches to conclude that nothing happens.
export const QUIET = 300;
// How far past a time limit a case waits before it causes a room event.
export const PAST = 250;
// How long a client waits for the relay to end the TCP connection once both
// sides have sent their close, before it ends the connection itself. Not
// longer than PAST, so that a relay which leaves the TCP connection to the
// client is seen to close on time.
export const CLOSE_WAIT = 250;

// How long a case leaves a room without events so that a relay which clears
// what it holds in memory about a room after 10 seconds without events has
// done so. A relay may count the passing of a time limit as an event, so the
// longest one is allowed for first.
export const IDLE = Math.max(profile.firstMessageMs, profile.claimMs) + 10_000 + 2_000;

export function relayUrl() {
  const url = process.env.RELAY_URL;
  assert.ok(url, 'RELAY_URL must hold the WebSocket address of the relay under test');
  return url.replace(/\/+$/, '');
}

export function httpUrl() {
  return relayUrl().replace(/^ws/, 'http');
}

// Sends one HTTP request to the relay, as a WebSocket upgrade unless
// `upgrade` is false. `without` names headers of the upgrade to leave out and
// `headers` gives headers to add or replace. Resolves to { status, body } of
// the answer, with status 101 if the relay accepted the upgrade.
export function request(path, { method = 'GET', upgrade = true, without = [], headers: given = {} } = {}) {
  const url = new URL(httpUrl() + path);
  const headers = upgrade
    ? {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      }
    : {};
  for (const name of without) delete headers[name];
  Object.assign(headers, given);
  return new Promise((resolve, reject) => {
    const outgoing = (url.protocol === 'https:' ? https : http).request(
      { protocol: url.protocol, hostname: url.hostname, port: url.port, path, method, headers },
    );
    outgoing.on('error', reject);
    outgoing.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve({ status: response.statusCode, body: '' });
    });
    outgoing.on('response', (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    outgoing.end();
  });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export function base64url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest();
}

// A new room: a random host token and the room it opens.
export function newRoom() {
  const bytes = randomBytes(32);
  return { bytes, token: base64url(bytes), id: sha256(bytes).toString('hex') };
}

// A new knock value and its hash as the relay reports it.
export function newKnock() {
  const bytes = randomBytes(16);
  return { bytes, value: base64url(bytes), hash: base64url(sha256(bytes)) };
}

export function newLegId() {
  return randomBytes(16).toString('hex');
}

export const paths = {
  control: (room) => `/r/${room.id}/host/control`,
  leg: (room, legId) => `/r/${room.id}/host/leg/${legId}`,
  consumer: (room) => `/r/${room.id}/rt`,
};

// Changes the last character of canonical base64url text so that it decodes
// to the same bytes but has unused trailing bits set.
export function nonCanonical(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = alphabet.indexOf(text.at(-1));
  return text.slice(0, -1) + alphabet[last + 1];
}

// Opens the TCP connection of a client. A client reports a close only when
// this connection has ended, and it ends its own side of it once both sides
// have sent their close. From then the relay has CLOSE_WAIT to end the
// connection; after that the client ends it. The close the client reports is
// the one the relay sent either way.
function openSocket(options) {
  const socket = relayUrl().startsWith('wss:')
    ? tls.connect({ ...options, path: undefined, servername: options.servername ?? (net.isIP(options.host) ? '' : options.host) })
    : net.connect({ ...options, path: undefined });
  socket.once('finish', () => {
    setTimeout(() => socket.destroy(), CLOSE_WAIT).unref();
  });
  return socket;
}

// One WebSocket connection to the relay. What arrives is queued as events
// { kind: 'text', text } | { kind: 'binary', data } | { kind: 'close', code,
// reason, at } and read in order with the methods below.
export class Client {
  #events = [];
  #waiter = null;

  constructor(path, name = path, headers = {}) {
    this.name = name;
    // Taken before the connection starts, so that it is earlier than any
    // deadline the relay sets for this connection.
    this.startedAt = performance.now();
    // Set once the relay has accepted the connection, so that it is later
    // than the start of any deadline the relay sets on accepting it.
    this.openedAt = null;
    this.closed = null;
    this.ws = new WebSocket(relayUrl() + path, { perMessageDeflate: false, createConnection: openSocket, headers });
    this.opened = new Promise((resolve, reject) => {
      this.ws.once('open', () => {
        this.openedAt = performance.now();
        resolve();
      });
      this.ws.once('error', reject);
      this.ws.once('unexpected-response', (request, response) => {
        response.resume();
        reject(new Error(`${this.name}: upgrade answered ${response.statusCode}`));
      });
    });
    this.opened.catch(() => {});
    this.ws.on('error', () => {});
    this.ws.on('message', (data, isBinary) => {
      this.#push(isBinary ? { kind: 'binary', data } : { kind: 'text', text: data.toString('utf8') });
    });
    this.ws.on('close', (code, reason) => {
      this.closed = { kind: 'close', code, reason: reason.toString('utf8'), at: performance.now() };
      this.#push(this.closed);
    });
  }

  #push(event) {
    if (this.#waiter) {
      const waiter = this.#waiter;
      this.#waiter = null;
      waiter(event);
    } else {
      this.#events.push(event);
    }
  }

  // The next event, or null if none arrives within `timeout`.
  #take(timeout) {
    if (this.#events.length > 0) return Promise.resolve(this.#events.shift());
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#waiter = null;
        resolve(null);
      }, timeout);
      this.#waiter = (event) => {
        clearTimeout(timer);
        resolve(event);
      };
    });
  }

  // The next event. Fails if none arrives within `timeout`.
  async next(timeout = WAIT) {
    const event = await this.#take(timeout);
    assert.ok(event, `${this.name}: nothing arrived within ${timeout} ms`);
    return event;
  }

  // Sends one message and resolves once it has been handed to the network.
  send(data) {
    return new Promise((resolve, reject) => {
      this.ws.send(data, (error) => (error ? reject(error) : resolve()));
    });
  }

  sendJson(message) {
    return this.send(JSON.stringify(message));
  }

  // The next event, which must be a text message; returns its text.
  async text(timeout = WAIT) {
    const event = await this.next(timeout);
    assert.equal(event.kind, 'text', `${this.name}: expected a text message, got ${describe(event)}`);
    return event.text;
  }

  // The next event, which must be a relay message; returns the parsed object.
  async json(timeout = WAIT) {
    return JSON.parse(await this.text(timeout));
  }

  // The next event, which must be exactly this relay message.
  async expectJson(expected, timeout = WAIT) {
    assert.deepEqual(await this.json(timeout), expected, `${this.name}: unexpected relay message`);
  }

  // The next event, which must be the close of the connection with `code`.
  async expectClose(code, timeout = WAIT) {
    const event = await this.next(timeout);
    assert.equal(event.kind, 'close', `${this.name}: expected close ${code}, got ${describe(event)}`);
    assert.equal(event.code, code, `${this.name}: closed with ${event.code}, expected ${code}`);
    return event;
  }

  // Fails if anything arrives, a close included, within `ms`.
  async expectNothing(ms = QUIET) {
    const event = await this.#take(ms);
    assert.equal(event, null, `${this.name}: expected nothing, got ${event && describe(event)}`);
  }

  // Sends the heartbeat and expects its answer as the next event, which
  // shows the connection is open and has nothing else queued.
  async expectAlive() {
    await this.send('ping');
    assert.equal(await this.text(), 'pong', `${this.name}: heartbeat not answered`);
  }

  close(code, reason) {
    this.ws.close(code, reason);
  }

  // Drops the connection without a closing handshake.
  drop() {
    this.ws.terminate();
  }
}

function describe(event) {
  if (event.kind === 'close') return `close ${event.code}`;
  if (event.kind === 'text') return `text ${JSON.stringify(event.text.slice(0, 80))}`;
  return `binary of ${event.data.length} bytes`;
}

// The clients of one case. Every connection made through it is dropped when
// the case ends.
export function scene(t) {
  const clients = [];
  t.after(() => {
    for (const client of clients) client.drop();
  });

  const self = {
    // Opens a connection and waits until the relay has accepted it.
    async connect(path, name, headers) {
      const client = new Client(path, name, headers);
      clients.push(client);
      await client.opened;
      return client;
    },

    // Opens a connection without waiting for the upgrade to finish.
    start(path, name) {
      const client = new Client(path, name);
      clients.push(client);
      return client;
    },

    // An authenticated control connection. With `knocks` it also sends that
    // list of knock values, and `paused` if given, after which the room has a
    // sharer.
    async control(room, knocks, name = 'control', paused = undefined) {
      const control = await self.connect(paths.control(room), name);
      await control.sendJson({ t: 'auth', token: room.token });
      await control.expectJson({ t: 'ready' });
      if (knocks) await self.setKnocks(control, knocks, paused);
      return control;
    },

    // Sends `knocks`, without its field `paused` unless a list is given.
    setKnocks(control, knocks, paused) {
      const hashes = (list) => list.map((knock) => knock.hash);
      return control.sendJson({ t: 'knocks', set: hashes(knocks), ...(paused && { paused: hashes(paused) }) });
    },

    // A consumer connection that has sent its knock value.
    async knock(room, knock, name = 'consumer') {
      const consumer = await self.connect(paths.consumer(room), name);
      await consumer.sendJson({ t: 'knock', value: knock.value });
      return consumer;
    },

    // A consumer the relay admits: returns it with the leg id from `open` and
    // a time by which the relay had admitted it.
    async admit(control, room, knock, name = 'consumer') {
      const consumer = await self.knock(room, knock, name);
      const open = await control.json();
      assert.deepEqual(Object.keys(open).sort(), ['knock', 'leg', 't'], 'fields of open');
      assert.equal(open.t, 'open');
      assert.match(open.leg, /^[0-9a-f]{32}$/, 'leg id in open');
      assert.equal(open.knock, knock.hash, 'hash of the knock value in open');
      return { consumer, legId: open.leg, admittedAt: performance.now() };
    },

    // A consumer the relay refuses: returns its close event.
    async refuse(room, knock, name = 'refused consumer') {
      const consumer = await self.knock(room, knock, name);
      return consumer.expectClose(4001);
    },

    // A consumer the relay tells that its knock value is paused.
    async refusePaused(room, knock, name = 'paused consumer') {
      const consumer = await self.knock(room, knock, name);
      return consumer.expectClose(4003);
    },

    // The sharer's half of a leg, authenticated.
    async claim(room, legId, name = 'leg') {
      const leg = await self.connect(paths.leg(room, legId), name);
      await leg.sendJson({ t: 'auth', token: room.token });
      return leg;
    },

    // An admitted consumer paired with its leg; both have read `paired`.
    async pair(control, room, knock) {
      const { consumer, legId } = await self.admit(control, room, knock);
      const leg = await self.claim(room, legId);
      await leg.expectJson({ t: 'paired' });
      await consumer.expectJson({ t: 'paired' });
      return { consumer, leg, legId };
    },

    // A room with a sharer that admits one knock value.
    async room() {
      const room = newRoom();
      const knock = newKnock();
      const control = await self.control(room, [knock]);
      return { room, knock, control };
    },

    // Causes an event for the room that is not a heartbeat: a consumer
    // connects and leaves without sending anything.
    async roomEvent(room) {
      const visitor = await self.connect(paths.consumer(room), 'visitor');
      visitor.close(1000);
    },

    // Asserts that the relay closes `client` with `code` because a time limit
    // of `limitMs` ran out: not before the limit, and at the latest on the
    // room's next event after it. `armedAt` is a time by which the relay had
    // started to count; the lower bound is taken from before the connection
    // existed, so neither depends on how fast the relay is reached.
    async expectTimeout(room, client, code, limitMs, armedAt = client.openedAt) {
      await sleep(armedAt + limitMs + PAST - performance.now());
      await self.roomEvent(room);
      const closed = await client.expectClose(code);
      const after = closed.at - client.startedAt;
      assert.ok(after >= limitMs, `${client.name}: closed after ${after.toFixed(0)} ms, before the limit of ${limitMs} ms`);
      return closed;
    },
  };
  return self;
}
