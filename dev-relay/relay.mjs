// A relay for one machine that implements PROTOCOL.md. All state is in
// memory; a room exists while it has connections or paused knock values.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';

import { parseRelayMessage, readAuth, readKnock, readKnocks, sha256 } from './encoding.mjs';
import { resolveLimits } from './limits.mjs';

const ROUTE = /^\/r\/([0-9a-f]{64})\/(?:host\/(control)|host\/leg\/([0-9a-f]{32})|(rt))$/;
const NOT_FOUND = 'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';

// A source is paused while more than HIGH_WATER bytes wait to be written to
// its peer, and resumed once no more than LOW_WATER wait.
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;

// Heartbeat answers that may wait to be written on one connection. Further
// heartbeats go unanswered until the client reads.
const MAX_UNSENT_PONGS = 32;

// The longest delay a timer takes.
const MAX_TIMER_MS = 2 ** 31 - 1;

// Calls `fn` once, no earlier than `ms` milliseconds from now. Returns a
// function that cancels the call. Does not keep the process alive.
function atDeadline(ms, fn) {
  const due = performance.now() + ms;
  let timer;
  const wait = (left) => {
    timer = setTimeout(check, Math.min(Math.ceil(left), MAX_TIMER_MS)).unref();
  };
  const check = () => {
    const left = due - performance.now();
    if (left > 0) wait(left);
    else fn();
  };
  wait(ms);
  return () => clearTimeout(timer);
}

// The code given to the other side of a pair when one side closes with `code`.
function passedOnCode(code) {
  return code === 1000 || (code >= 4410 && code <= 4499) ? code : 1000;
}

// Starts a relay and resolves once it listens.
//
//   port    TCP port; 0 picks a free one.
//   host    address to listen on.
//   limits  overrides for the limits of PROTOCOL.md section 7 (see limits.mjs).
//   stallMs how long a side of a pair may take nothing of what is forwarded
//           to it before the relay drops it.
//   country the country every consumer that asks is told it connects from; its
//           address is the one it has here. Null tells no country.
//   log     called with one line of text per event. A line holds at most the
//           first 8 characters of a room, connection counts and byte counts.
//
// Resolves to { port, url, close }: the port in use, the WebSocket address of
// the relay, and a function that drops every connection and stops listening.
export async function createRelay({
  port = 0,
  host = '127.0.0.1',
  limits: given,
  stallMs = 30_000,
  country = null,
  log = () => {},
} = {}) {
  const limits = resolveLimits(given);

  // room (64 hexadecimal characters) -> room state
  const rooms = new Map();

  // room id -> { count, since }: its control connections since that time.
  // Apart from the rooms, which go with their last connection.
  const controlDials = new Map();

  // Section 2: counts a control connection that has shown the host token.
  // Returns 0, or the milliseconds for which the sharer is held back.
  function countControl(id) {
    const now = performance.now();
    for (const [other, { since }] of controlDials) if (now - since >= limits.controlWindowMs) controlDials.delete(other);
    const dials = controlDials.get(id) ?? { count: 0, since: now };
    if (dials.count >= limits.controlDials) return dials.since + limits.controlWindowMs - now;
    controlDials.set(id, { count: dials.count + 1, since: dials.since });
    return 0;
  }

  function roomFor(id) {
    let room = rooms.get(id);
    if (!room) {
      room = {
        id,
        idBytes: Buffer.from(id, 'hex'),
        connections: new Set(),
        // The authenticated control connection, or null.
        control: null,
        // Admitted knock value hashes; null until the control connection has
        // sent its first `knocks`, which is when the room has a sharer.
        knocks: null,
        // Paused knock value hashes. They stay when the control connection
        // goes, until this deadline.
        paused: new Set(),
        cancelPausedDeadline: () => {},
        // Connections that have not sent a first message, oldest first.
        pending: new Set(),
        pendingHosts: new Set(),
        // leg id -> leg, waiting or paired.
        legs: new Map(),
        // knock value hash -> times of its admissions inside the window.
        admissions: new Map(),
      };
      rooms.set(id, room);
    }
    return room;
  }

  // Forgets a room that has nothing left to keep.
  function dropIfEmpty(room) {
    // A deadline may still hold a room that another one has replaced.
    if (room.connections.size === 0 && room.paused.size === 0 && rooms.get(room.id) === room) rooms.delete(room.id);
  }

  function logRoom(room, text) {
    log(`room ${room.id.slice(0, 8)}: ${text}`);
  }

  function logCounts(room) {
    let consumers = 0;
    let paired = 0;
    for (const conn of room.connections) if (conn.role === 'consumer') consumers += 1;
    for (const leg of room.legs.values()) if (leg.host) paired += 1;
    logRoom(
      room,
      `control ${room.control ? 1 : 0}, consumers ${consumers} (${room.pending.size} before first message), ` +
        `legs ${paired} paired ${room.legs.size - paired} waiting`,
    );
  }

  function sendMessage(conn, message) {
    if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(JSON.stringify(message));
  }

  function tokenOpensRoom(token, room) {
    return timingSafeEqual(sha256(token), room.idBytes);
  }

  // Ends the connection's part in the room. `peerCode` is the code its peer
  // is closed with if it is one side of a pair. Safe to call more than once.
  function finish(conn, peerCode) {
    if (conn.ended) return;
    conn.ended = true;
    conn.cancelDeadline();
    conn.cancelStallCheck();
    const { room } = conn;
    room.pending.delete(conn);
    room.pendingHosts.delete(conn);
    if (room.control === conn) {
      room.control = null;
      room.knocks = null;
      if (room.paused.size > 0) {
        room.cancelPausedDeadline = atDeadline(limits.pausedKeepMs, () => {
          room.paused = new Set();
          dropIfEmpty(room);
        });
      }
    }
    if (conn.leg) endLeg(room, conn.leg, conn, peerCode);
  }

  // Closes a connection from the relay's side with `code` and `reason`.
  function closeByRelay(conn, code, reason) {
    finish(conn, 1000);
    if (conn.ws.isPaused) conn.ws.resume();
    conn.ws.close(code, reason);
  }

  // Removes a leg, closes the side other than `from` with `peerCode`, and
  // tells the control connection, if there is one, that the leg is over.
  function endLeg(room, leg, from, peerCode) {
    if (!room.legs.delete(leg.id)) return;
    leg.cancelDeadline();
    const other = from === leg.consumer ? leg.host : leg.consumer;
    if (other && !other.ended) closeByRelay(other, peerCode);
    if (room.control) sendMessage(room.control, { t: 'closed', leg: leg.id });
    logRoom(room, `leg over, ${leg.bytesToSharer} bytes to sharer, ${leg.bytesToConsumer} bytes to consumer`);
  }

  // Reads a relay message. Returns the parsed object, or null after closing
  // the connection: 1009 if it is over the size limit, 1002 if it is not a
  // JSON object in a text message.
  function relayMessage(conn, data, isBinary) {
    if (data.length > limits.relayMessageBytes) {
      closeByRelay(conn, 1009);
      return null;
    }
    const message = isBinary ? null : parseRelayMessage(data);
    if (!message) closeByRelay(conn, 1002);
    return message;
  }

  // Section 7: takes one message from the allowance of a connection. Returns
  // whether there was one left.
  function spend(conn) {
    const now = performance.now();
    const left = Math.min(limits.messageBurst, conn.allowance + ((now - conn.spentAt) / 1000) * limits.messagesPerSecond) - 1;
    conn.allowance = Math.max(left, 0);
    conn.spentAt = now;
    return left >= 0;
  }

  // Section 2: the control connection.
  function onControlMessage(conn, data, isBinary) {
    const message = relayMessage(conn, data, isBinary);
    if (!message) return;
    const { room } = conn;
    room.pendingHosts.delete(conn);
    if (!conn.authenticated) {
      const token = readAuth(message);
      if (!token) return closeByRelay(conn, 1002);
      if (!tokenOpensRoom(token, room)) return closeByRelay(conn, 4401);
      const wait = countControl(room.id);
      if (wait > 0) return closeByRelay(conn, 4005, `retry=${Math.ceil(wait / 1000)}`);
      conn.cancelDeadline();
      conn.authenticated = true;
      const previous = room.control;
      room.control = conn;
      room.knocks = null;
      room.cancelPausedDeadline();
      if (previous) closeByRelay(previous, 4409);
      sendMessage(conn, { t: 'ready' });
      return;
    }
    const knocks = readKnocks(message, limits.knocksPerRoom);
    if (!knocks) return closeByRelay(conn, 1002);
    room.knocks = knocks.admitted;
    room.paused = knocks.paused;
    const now = performance.now();
    for (const [hash, times] of room.admissions) {
      if (times.every((time) => now - time >= limits.admissionWindowMs)) room.admissions.delete(hash);
    }
  }

  // Section 3, step 3. Records the admission if every check passes. A control
  // connection that has begun to close no longer counts as the sharer.
  function admit(room, hash) {
    if (!room.control || room.control.ws.readyState !== WebSocket.OPEN) return false;
    if (!room.knocks || !room.knocks.has(hash)) return false;
    if (room.legs.size >= limits.legsPerRoom) return false;
    let legsForHash = 0;
    for (const leg of room.legs.values()) if (leg.hash === hash) legsForHash += 1;
    if (legsForHash >= limits.legsPerKnock) return false;
    const now = performance.now();
    const recent = (room.admissions.get(hash) ?? []).filter((time) => now - time < limits.admissionWindowMs);
    if (recent.length >= limits.admissionsPerKnock) {
      room.admissions.set(hash, recent);
      return false;
    }
    recent.push(now);
    room.admissions.set(hash, recent);
    return true;
  }

  // Section 3: a consumer connection.
  function onConsumerMessage(conn, data, isBinary) {
    if (conn.peer) return forward(conn, data, isBinary);
    const { room } = conn;
    const first = room.pending.delete(conn);
    if (first) conn.cancelDeadline();
    const message = relayMessage(conn, data, isBinary);
    if (!message) return;
    // Between `knock` and `paired` a consumer may send nothing.
    const knock = first ? readKnock(message) : null;
    if (!knock) return closeByRelay(conn, 1002);
    const hash = sha256(knock.value).toString('base64url');
    if (!admit(room, hash)) return closeByRelay(conn, room.paused.has(hash) ? 4003 : 4001);
    const leg = {
      id: randomBytes(16).toString('hex'),
      hash,
      consumer: conn,
      host: null,
      bytesToSharer: 0,
      bytesToConsumer: 0,
      cancelDeadline: atDeadline(limits.claimMs, () => closeByRelay(conn, 4002)),
    };
    room.legs.set(leg.id, leg);
    conn.leg = leg;
    conn.asksWhere = knock.where;
    if (!knock.where) conn.ip = undefined;
    sendMessage(room.control, { t: 'open', leg: leg.id, knock: hash });
  }

  // Section 4: the sharer's half of one consumer.
  function onLegMessage(conn, data, isBinary) {
    if (conn.peer) return forward(conn, data, isBinary);
    conn.cancelDeadline();
    conn.room.pendingHosts.delete(conn);
    const message = relayMessage(conn, data, isBinary);
    if (!message) return;
    const { room } = conn;
    const token = readAuth(message);
    if (!token) return closeByRelay(conn, 1002);
    if (!tokenOpensRoom(token, room)) return closeByRelay(conn, 4401);
    const leg = room.legs.get(conn.legId);
    if (!leg || leg.host) return closeByRelay(conn, 4404);
    leg.cancelDeadline();
    leg.host = conn;
    conn.leg = leg;
    conn.peer = leg.consumer;
    leg.consumer.peer = conn;
    const where = { ip: leg.consumer.ip, ...(country && { country }) };
    sendMessage(leg.consumer, { t: 'paired', ...(leg.consumer.asksWhere && { where }) });
    leg.consumer.ip = undefined;
    sendMessage(conn, { t: 'paired' });
  }

  // Section 5: passes one message of a paired connection to the other side.
  // While the other side is slow to take what is sent, the source is paused,
  // which also holds back its heartbeats and its close.
  function forward(from, data, isBinary) {
    if (data.length > limits.forwardedMessageBytes) return closeByRelay(from, 1009);
    const to = from.peer;
    if (from.role === 'consumer') from.leg.bytesToSharer += data.length;
    else from.leg.bytesToConsumer += data.length;
    // Messages read before the pause took effect add to what waits.
    if (from.stall) from.stall.waiting += data.length;
    to.ws.send(data, { binary: isBinary }, () => {
      if (from.ws.isPaused && !from.ended && to.ws.bufferedAmount <= LOW_WATER) {
        from.cancelStallCheck();
        from.ws.resume();
      }
    });
    if (!from.ws.isPaused && to.ws.bufferedAmount > HIGH_WATER) {
      from.ws.pause();
      watchForStall(from, to);
    }
  }

  // Drops `to` if a whole period of `stallMs` passes in which it takes
  // nothing of what waits for it. Its end closes `from` as for any pair.
  function watchForStall(from, to) {
    const stall = { waiting: to.ws.bufferedAmount };
    let cancel;
    const check = () => {
      const now = to.ws.bufferedAmount;
      if (now >= stall.waiting) return to.ws.terminate();
      stall.waiting = now;
      cancel = atDeadline(stallMs, check);
    };
    cancel = atDeadline(stallMs, check);
    from.stall = stall;
    from.cancelStallCheck = () => {
      cancel();
      from.stall = null;
    };
  }

  const handlers = { control: onControlMessage, consumer: onConsumerMessage, leg: onLegMessage };

  function accept(ws, roomId, role, legId, ip) {
    const room = roomFor(roomId);
    const conn = {
      ws,
      room,
      role,
      legId,
      ip,
      // Whether this consumer asked where it connects from.
      asksWhere: false,
      authenticated: false,
      ended: false,
      // Cancels the deadline for the first message, once one is set.
      cancelDeadline: () => {},
      // Cancels the check on a peer this connection is paused for.
      cancelStallCheck: () => {},
      // While that check runs: the bytes that waited for the peer at its
      // last look.
      stall: null,
      unsentPongs: 0,
      // The messages it may still send at once, as of a time.
      allowance: limits.messageBurst,
      spentAt: performance.now(),
      leg: null,
      peer: null,
    };
    room.connections.add(conn);

    ws.on('message', (data, isBinary) => {
      if (conn.ended) return;
      // Section 6: the heartbeat is answered here and goes no further.
      if (!isBinary && data.length === 4 && data.toString('latin1') === 'ping') {
        if (conn.unsentPongs < MAX_UNSENT_PONGS) {
          conn.unsentPongs += 1;
          ws.send('pong', () => {
            conn.unsentPongs -= 1;
          });
        }
        return;
      }
      if (!spend(conn)) return closeByRelay(conn, 4004);
      handlers[role](conn, data, isBinary);
    });
    // The socket closes itself after an error (an invalid frame, a message
    // over the size limit), so the relay is the closing side.
    ws.on('error', () => finish(conn, 1000));
    ws.on('close', (code) => {
      finish(conn, passedOnCode(code));
      room.connections.delete(conn);
      logCounts(room);
      dropIfEmpty(room);
    });

    const [silent, most, code] =
      role === 'consumer' ? [room.pending, limits.pendingConsumersPerRoom, 1002] : [room.pendingHosts, limits.pendingHostsPerRoom, 4401];
    // Section 7: the oldest makes room for a new one.
    if (silent.size >= most) closeByRelay(silent.values().next().value, 4001);
    silent.add(conn);
    conn.cancelDeadline = atDeadline(limits.firstMessageMs, () => closeByRelay(conn, code));
    logCounts(room);
  }

  // A control connection only ever carries relay messages; consumers and legs
  // also carry forwarded ones, so before pairing they can make the relay read
  // a message of up to the larger limit before it is refused.
  const controlSockets = new WebSocketServer({ noServer: true, maxPayload: limits.relayMessageBytes });
  const forwardingSockets = new WebSocketServer({
    noServer: true,
    maxPayload: Math.max(limits.forwardedMessageBytes, limits.relayMessageBytes),
  });

  // Answers a request on a raw socket 404 with an empty body and closes it.
  function refuse(socket) {
    socket.on('error', () => {});
    socket.once('finish', () => socket.destroy());
    socket.end(NOT_FOUND);
  }

  const server = createServer((request, response) => {
    response.writeHead(404, { 'Content-Length': '0' });
    response.end();
  });

  server.on('connect', (request, socket) => refuse(socket));

  server.on('upgrade', (request, socket, head) => {
    const isWebSocket = request.method === 'GET' && request.headers.upgrade?.toLowerCase() === 'websocket';
    const route = isWebSocket ? ROUTE.exec(request.url) : null;
    if (!route) return refuse(socket);
    const [, roomId, control, legId, consumer] = route;
    const role = control ? 'control' : consumer ? 'consumer' : 'leg';
    const sockets = control ? controlSockets : forwardingSockets;
    sockets.handleUpgrade(request, socket, head, (ws) => accept(ws, roomId, role, legId, request.socket.remoteAddress));
  });

  // An upgrade request to a route that is not a valid WebSocket handshake.
  for (const sockets of [controlSockets, forwardingSockets]) {
    sockets.on('wsClientError', (error, socket) => refuse(socket));
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const urlHost = address.family === 'IPv6' ? `[${address.address}]` : address.address;

  async function close() {
    for (const room of rooms.values()) {
      room.cancelPausedDeadline();
      for (const conn of room.connections) {
        conn.cancelDeadline();
        conn.cancelStallCheck();
        if (conn.leg) conn.leg.cancelDeadline();
        conn.ended = true;
        conn.ws.terminate();
      }
    }
    controlSockets.close();
    forwardingSockets.close();
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }

  return { port: address.port, url: `ws://${urlHost}:${address.port}`, close };
}
