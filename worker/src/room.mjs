// One room of PROTOCOL.md as a Durable Object that uses the WebSocket
// Hibernation API. The object is rebuilt with empty memory each time it wakes,
// so everything a room knows is kept with its connections, except the paused
// knock values, which outlive them:
//
//   tags         'control', 'consumer' or 'host' (the sharer's half of a
//                leg), and for the two halves of a leg 'leg:<legId>'.
//   attachment   the state of the connection, described below.
//   storage      under 'paused', only while there are any: { hashes, until },
//                the paused knock value hashes as canonical text and the time
//                in milliseconds at which they are forgotten if the room has
//                no control connection then. Under 'held', only while the
//                sharer is held back: the time at which that ends.
//   one alarm    only while something is stored, no later than its end.
//
// State in the attachment of a connection, by role:
//
//   every role   role, room (64 hexadecimal characters), stage, and due: the
//                time in milliseconds from which the next event of the room
//                closes a waiting connection.
//   control      stage 'new' until it has authenticated, then 'ready'. Once
//                ready: knocks, the admitted knock value hashes one after
//                another (null until the first `knocks`, which is when the
//                room has a sharer), and admitted, for each hash the times of
//                its admissions inside the window (0 marks a free place).
//                dials, { count, since }: the control connections since that
//                time, this one included.
//   consumer     leg, the leg id minted when it connected. Stage 'new' until
//                its first message, 'waiting' from its admission until the
//                sharer claims the leg, then 'paired'. From admission on:
//                knock, the hash of its knock value as canonical text.
//                where, what it is told when it asks where it connects from:
//                its address and country. Kept from the connection to the
//                pairing, and dropped at the first message if it does not ask.
//   host         leg, the leg id of its route. Stage 'new' until it has
//                claimed the leg, then 'paired'.
//
// A connection the relay has closed, or that has closed, has stage 'ended'
// and counts for nothing. A leg exists while its consumer is waiting or
// paired.
//
// A deploy does not disconnect the connections of a room that hibernates
// before the new code is forced on it: a version that changes this layout has
// to read attachments written by the one before it.
import { DurableObject } from 'cloudflare:workers';

import { decodeHex, encodeBase64url, encodeHex, fitsUtf8, parseRelayMessage, readAuth, readKnock, readKnocks, sha256 } from './encoding.mjs';
import { limitsFrom } from './limits.mjs';
import { matchRoute } from './routes.mjs';

const HASH_BYTES = 32;

// The storage key of the paused knock values.
const PAUSED = 'paused';

// The storage key of the time until which the sharer is held back.
const HELD = 'held';

// readyState of a WebSocket that has not begun to close.
const OPEN = 1;

// The country of a request that comes from a known one: not XX, which stands
// for an unknown one, nor T1, which stands for Tor.
const COUNTRY = /^(?!XX)[A-Z]{2}$/;

// The code given to the other side of a pair when one side closes with `code`.
function passedOnCode(code) {
  return code === 1000 || (code >= 4410 && code <= 4499) ? code : 1000;
}

// Where the client of `request` connects from, as Cloudflare says it.
function whereOf(request) {
  const ip = request.headers.get('CF-Connecting-IP');
  const country = request.cf?.country ?? request.headers.get('CF-IPCountry');
  return { ...(ip && { ip }), ...(COUNTRY.test(country) && { country }) };
}

// What the object holds in memory between events. All of it can be rebuilt
// from the connections and the storage.
function emptyMemory() {
  return {
    // WebSocket -> state of a connection that has not ended.
    states: new Map(),
    // WebSocket -> state of a connection that has ended. Such a connection
    // stays with the object until the client has answered the close.
    ended: new WeakMap(),
    // WebSocket -> the other side of its pair.
    peers: new Map(),
    // The authenticated control connection; null if there is none, undefined
    // if not looked up yet.
    control: undefined,
    // For that connection: hash as canonical text -> its place in the list.
    places: null,
    // The earliest deadline of any connection; Infinity if there is none,
    // undefined if not worked out yet.
    due: undefined,
    // The time of the stored alarm; null if there is none, undefined if not
    // known.
    alarm: undefined,
    // What is stored: { paused, held }, each null if there is none; undefined
    // if not read yet.
    stored: undefined,
    // The `dials` of the last control connection, once it has ended. Lost
    // when the object sleeps: a client that waits that long is no loop.
    dials: null,
  };
}

export class Room extends DurableObject {
  // A subclass that sets this forgets what the object holds in memory before
  // every event, as if the object woke for each one. No client can tell the
  // difference; the tests use it to run every case that way.
  static forgetful = false;

  #limits;
  #memory = emptyMemory();
  // Settles when the events that have arrived so far are done.
  #tail = Promise.resolve();
  // WebSocket -> { left, at }: the messages a connection may still send at
  // once, as of a time. It needs no other place: with the default limits an
  // object that has been idle long enough to leave memory would find every one
  // full again.
  #allowances = new WeakMap();
  // If an authenticated control connection has ended during the event being
  // handled, the time at which it was last known to be there; otherwise 0.
  #controlLeft = 0;

  constructor(ctx, env) {
    super(ctx, env);
    this.#limits = limitsFrom(env);
    // Section 6: the runtime answers the heartbeat itself, without waking the
    // object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // Accepts the WebSocket upgrade of one of the three routes.
  async fetch(request) {
    const route = matchRoute(request);
    if (!route) return new Response(null, { status: 404 });
    const pair = new WebSocketPair();
    await this.#event((now) => {
      this.#dropSilent(now);
      this.#accept(pair[1], route, now, whereOf(request));
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, message) {
    try {
      await this.#event((now) => this.#message(ws, message, now));
    } catch (error) {
      // Nothing else would tell a client that waits for its first answer: the
      // runtime goes on answering its heartbeat.
      const { stage } = ws.deserializeAttachment() ?? {};
      try {
        if (stage === 'new' || stage === 'waiting') ws.close(1011);
      } catch {
        // The connection is already gone.
      }
      throw error;
    }
  }

  async webSocketClose(ws, code) {
    await this.#event(() => {
      const state = this.#state(ws);
      if (state.stage !== 'ended') {
        this.#leave(ws, state, passedOnCode(code));
        // Completes the closing handshake the client began. A code that
        // cannot be sent back (none was given, or the connection was cut) is
        // left out.
        try {
          ws.close(code);
        } catch {
          try {
            ws.close();
          } catch {
            // The connection is already gone.
          }
        }
      }
      this.#log(state);
    });
  }

  // The runtime reports here a frame it refuses, such as a message over the
  // size the platform delivers, and leaves the connection open.
  async webSocketError(ws, error) {
    await this.#event(() => {
      const state = this.#state(ws);
      this.#close(ws, state, /\b1009\b/.test(String(error)) ? 1009 : 1002);
      this.#log(state);
    });
  }

  // Something stored may be past its end. The paused knock values are kept on
  // for a room that has a control connection, and deleted otherwise.
  async alarm() {
    await this.#event(async (now) => {
      this.#memory.alarm = null;
      this.#dropSilent(now);
      const { paused, held } = await this.#stored();
      if (held && held <= now) await this.#drop('held');
      else if (held) await this.#cover(held);
      if (!paused) return;
      if (paused.until > now) await this.#cover(paused.until);
      else if (this.#control()) await this.#keepPaused(paused.hashes, now);
      // A sharer just found to be gone was there until not long ago.
      else if (this.#controlLeft + this.#limits.pausedKeepMs > now) await this.#keepPaused(paused.hashes, this.#controlLeft);
      else await this.#drop('paused');
    });
  }

  // Runs `handle(now)` as the next event of the room. Events run one after
  // another, each to its end, in the order they arrived. Before each one,
  // every connection whose deadline has passed is closed.
  #event(handle) {
    const run = this.#tail.then(async () => {
      if (this.constructor.forgetful) this.#memory = emptyMemory();
      this.#controlLeft = 0;
      const now = Date.now();
      this.#expire(now);
      try {
        return await handle(now);
      } finally {
        await this.#settle();
      }
    });
    this.#tail = run.catch(() => {});
    return run;
  }

  // Section 7: closes every connection whose deadline has passed. No alarm
  // is set for one: it would cost each connection a request and a row, and
  // until the next event such a connection costs nothing and keeps nobody out.
  #expire(now) {
    if (this.#earliest() > now) return;
    for (const ws of this.ctx.getWebSockets()) {
      const state = this.#state(ws);
      if (state.due === undefined || state.due > now) continue;
      if (state.role !== 'consumer') this.#close(ws, state, 4401);
      else this.#close(ws, state, state.stage === 'new' ? 1002 : 4002);
      this.#log(state);
    }
  }

  // Section 7: closes the connections that have sent heartbeats and then
  // nothing for so long that their computer must be gone; the platform may not
  // notice that by itself. A connection that never sent one is left alone.
  #dropSilent(now) {
    const { controlSilentMs, pairedSilentMs } = this.#limits;
    for (const ws of this.ctx.getWebSockets()) {
      const state = this.#state(ws);
      const most = state.stage === 'ready' ? controlSilentMs : state.stage === 'paired' ? pairedSilentMs : Infinity;
      const beat = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime();
      if (beat === undefined) continue;
      const heard = Math.max(beat, this.#allowances.get(ws)?.at ?? 0);
      if (now - heard < most) continue;
      const isControl = state.stage === 'ready';
      this.#close(ws, state, 1001);
      if (isControl) this.#controlLeft = heard;
      this.#log(state);
    }
  }

  // Starts the time the paused knock values are kept when the room has lost
  // its control connection. The end is moved, and written, only once it is a
  // seventh of that time too early: once a day for a sharer that comes and
  // goes.
  async #settle() {
    const left = this.#controlLeft;
    if (!left || this.#control()) return;
    const { paused } = await this.#stored();
    const keep = this.#limits.pausedKeepMs;
    if (paused && paused.until < left + keep - keep / 7) await this.#keepPaused(paused.hashes, left);
  }

  // Makes sure there is an alarm no later than `time`. An earlier one stays.
  async #cover(time) {
    const memory = this.#memory;
    if (memory.alarm === undefined) memory.alarm = await this.ctx.storage.getAlarm();
    if (memory.alarm !== null && memory.alarm <= time) return;
    await this.ctx.storage.setAlarm(time);
    memory.alarm = time;
  }

  // What is stored for the room: { paused, held }, each null if there is none.
  async #stored() {
    const memory = this.#memory;
    if (!memory.stored) {
      const found = await this.ctx.storage.get([PAUSED, HELD]);
      memory.stored = { paused: found.get(PAUSED) ?? null, held: found.get(HELD) ?? null };
    }
    return memory.stored;
  }

  // Stores `hashes` as the paused knock values, kept for the whole time from
  // `from`. The alarm is set first, so there is no record without one.
  async #keepPaused(hashes, from) {
    const stored = await this.#stored();
    const record = { hashes, until: this.#deadline(from, this.#limits.pausedKeepMs) };
    await this.#cover(record.until);
    await this.ctx.storage.put(PAUSED, record);
    stored.paused = record;
  }

  // Deletes what is stored under `key`, and everything there is for the room
  // if that was the last of it.
  async #drop(key) {
    const stored = await this.#stored();
    stored[key] = null;
    if (stored.paused || stored.held) {
      await this.ctx.storage.delete(key);
      return;
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.#memory.alarm = null;
  }

  // Section 2: counts a control connection that has shown the host token.
  // Returns { count, since } to keep with it.
  #countDial(now) {
    const control = this.#control();
    const was = control ? this.#state(control).dials : this.#memory.dials;
    if (!was || now - was.since >= this.#limits.controlWindowMs) return { count: 1, since: now };
    return { count: was.count + 1, since: was.since };
  }

  // Holds the sharer back until `until`. It is stored, because the object may
  // sleep between two dials.
  async #holdBack(until) {
    const stored = await this.#stored();
    stored.held = until;
    await this.#cover(until);
    await this.ctx.storage.put(HELD, until);
  }

  // Replaces the paused knock values with `hashes`, an array of canonical
  // text. Writes only if they differ from the stored ones.
  async #setPaused(hashes, now) {
    const stored = (await this.#stored()).paused?.hashes ?? [];
    if (hashes.length === stored.length && hashes.every((hash) => stored.includes(hash))) return;
    if (hashes.length > 0) await this.#keepPaused(hashes, now);
    else await this.#drop('paused');
  }

  // Whether the knock value with this hash is paused. A record past its end
  // counts only while the room has a control connection.
  async #isPaused(hash, now) {
    const { paused: record } = await this.#stored();
    return record !== null && record.hashes.includes(hash) && (record.until > now || this.#control() !== null);
  }

  // The state of a connection, from memory or from its attachment.
  #state(ws) {
    const memory = this.#memory;
    let state = memory.states.get(ws) ?? memory.ended.get(ws);
    if (!state) {
      state = ws.deserializeAttachment() ?? { stage: 'ended' };
      (state.stage === 'ended' ? memory.ended : memory.states).set(ws, state);
    }
    return state;
  }

  #save(ws, state) {
    ws.serializeAttachment(state);
  }

  // Sets or, with undefined, removes the deadline of a connection. The
  // caller saves the state.
  #setDue(state, due) {
    const memory = this.#memory;
    const was = state.due;
    if (due === undefined) delete state.due;
    else state.due = due;
    if (memory.due === undefined) return;
    if (due !== undefined && due <= memory.due) memory.due = due;
    else if (was === memory.due) memory.due = undefined;
  }

  // The earliest deadline of any connection, or Infinity.
  #earliest() {
    const memory = this.#memory;
    if (memory.due === undefined) {
      let due = Infinity;
      for (const ws of this.ctx.getWebSockets()) {
        const state = this.#state(ws);
        if (state.due < due) due = state.due;
      }
      memory.due = due;
    }
    return memory.due;
  }

  // A deadline `ms` from `now`. The clock counts whole milliseconds, so one
  // more keeps the limit a lower bound.
  #deadline(now, ms) {
    return now + ms + 1;
  }

  #send(ws, data) {
    try {
      ws.send(data);
    } catch {
      // The connection is gone; its close is handled when it is reported.
    }
  }

  #sendMessage(ws, message) {
    if (ws) this.#send(ws, JSON.stringify(message));
  }

  // The authenticated control connection, or null.
  #control() {
    const memory = this.#memory;
    if (memory.control === undefined) {
      memory.control = null;
      for (const ws of this.ctx.getWebSockets('control')) {
        if (this.#state(ws).stage === 'ready') memory.control = ws;
      }
    }
    return memory.control;
  }

  // For the authenticated control connection with `state`: hash as canonical
  // text -> its place in the list of knock values.
  #places(state) {
    const memory = this.#memory;
    if (!memory.places) {
      memory.places = new Map();
      const count = state.knocks ? state.knocks.length / HASH_BYTES : 0;
      for (let place = 0; place < count; place += 1) {
        memory.places.set(encodeBase64url(state.knocks.subarray(place * HASH_BYTES, (place + 1) * HASH_BYTES)), place);
      }
    }
    return memory.places;
  }

  // Marks a connection as ended: it no longer counts for anything.
  #retire(ws, state) {
    const memory = this.#memory;
    this.#setDue(state, undefined);
    if (state.role === 'control' && state.stage === 'ready') this.#controlLeft = Date.now();
    state.stage = 'ended';
    delete state.knocks;
    delete state.admitted;
    delete state.knock;
    delete state.where;
    if (state.dials) memory.dials = state.dials;
    delete state.dials;
    this.#save(ws, state);
    memory.states.delete(ws);
    memory.ended.set(ws, state);
    memory.peers.delete(ws);
    if (memory.control === ws) {
      memory.control = null;
      memory.places = null;
    }
  }

  // Ends the connection's part in the room. `peerCode` is the code its peer
  // is closed with if it is one side of a pair. Does nothing for a
  // connection that has ended.
  #leave(ws, state, peerCode) {
    const { role, stage } = state;
    if (stage === 'ended') return;
    const peer = stage === 'paired' ? this.#peer(ws, state) : null;
    this.#retire(ws, state);
    if (peer) {
      this.#retire(peer, this.#state(peer));
      try {
        peer.close(peerCode);
      } catch {
        // The peer is already gone.
      }
    }
    // The leg is over: tell the control connection, if there is one.
    if (stage === 'paired' || (role === 'consumer' && stage === 'waiting')) {
      this.#sendMessage(this.#control(), { t: 'closed', leg: state.leg });
    }
  }

  // Closes a connection from the relay's side with `code` and `reason`.
  #close(ws, state, code, reason) {
    this.#leave(ws, state, 1000);
    try {
      ws.close(code, reason);
    } catch {
      // The connection is already gone.
    }
  }

  // The other side of a paired connection, or null.
  #peer(ws, state) {
    const memory = this.#memory;
    let peer = memory.peers.get(ws);
    if (!peer) {
      for (const other of this.ctx.getWebSockets(`leg:${state.leg}`)) {
        const its = this.#state(other);
        if (other !== ws && its.stage === 'paired' && its.role !== state.role) peer = other;
      }
      if (!peer) return null;
      memory.peers.set(ws, peer);
      memory.peers.set(peer, ws);
    }
    return peer;
  }

  // Drops every connection of the room and what the object holds in memory;
  // the stored record stays. It is the only way to be rid of a connection
  // whose client does not answer its close. The clients dial again.
  #reset(state, why) {
    console.log(`room ${String(state.room ?? '').slice(0, 8)}: reset, ${why}`);
    this.ctx.abort(why);
  }

  // Section 7: takes one message from the allowance of a connection. Returns
  // whether there was one left.
  #spend(ws, now) {
    const { messagesPerSecond, messageBurst } = this.#limits;
    const was = this.#allowances.get(ws) ?? { left: messageBurst, at: now };
    const left = Math.min(messageBurst, was.left + ((now - was.at) / 1000) * messagesPerSecond) - 1;
    this.#allowances.set(ws, { left: Math.max(left, 0), at: now });
    return left >= 0;
  }

  // Section 7: makes room for a new connection among those of its kind, the
  // consumers or the sharer's, that have not sent a first message, by closing
  // the oldest.
  #makeRoom(role) {
    const [tags, most] =
      role === 'consumer' ? [['consumer'], this.#limits.pendingConsumersPerRoom] : [['control', 'host'], this.#limits.pendingHostsPerRoom];
    const silent = tags
      .flatMap((tag) => this.ctx.getWebSockets(tag))
      .map((ws) => ({ ws, state: this.#state(ws) }))
      .filter(({ state }) => state.stage === 'new')
      .sort((one, other) => one.state.due - other.state.due);
    for (const { ws, state } of silent.slice(0, Math.max(0, silent.length - most + 1))) this.#close(ws, state, 4001);
  }

  // Section 1: a new connection. It gets its deadline for the first message.
  #accept(ws, { room, role, leg }, now, where) {
    const state = { role, room, stage: 'new' };
    if (this.ctx.getWebSockets().length >= this.#limits.connectionsPerRoom) this.#reset(state, 'too many connections');
    this.#makeRoom(role);
    let tags = ['control'];
    if (role === 'consumer') {
      // The id is minted here so that it can be a tag, which is fixed when
      // the connection is accepted. The leg exists only from the admission.
      state.leg = encodeHex(crypto.getRandomValues(new Uint8Array(16)));
      state.where = where;
      tags = ['consumer', `leg:${state.leg}`];
    } else if (role === 'host') {
      state.leg = leg;
      tags = ['host', `leg:${leg}`];
    }
    this.ctx.acceptWebSocket(ws, tags);
    this.#memory.states.set(ws, state);
    this.#setDue(state, this.#deadline(now, this.#limits.firstMessageMs));
    this.#save(ws, state);
    this.#log(state);
  }

  #message(ws, message, now) {
    const state = this.#state(ws);
    if (state.stage === 'ended') return undefined;
    // The runtime answers the heartbeat before it gets here; one that does
    // get here is answered the same way and goes no further.
    if (message === 'ping') return this.#send(ws, 'pong');
    if (!this.#spend(ws, now)) return this.#close(ws, state, 4004);
    if (state.stage === 'paired') return this.#forward(ws, state, message);
    if (state.role === 'control') return this.#fromControl(ws, state, message, now);
    if (state.role === 'consumer') return this.#fromConsumer(ws, state, message, now);
    return this.#fromHost(ws, state, message);
  }

  // Reads a relay message. Returns the parsed object, or null after closing
  // the connection: 1009 if it is over the size limit, 1002 if it is not a
  // JSON object in a text message.
  #relayMessage(ws, state, message) {
    const limit = this.#limits.relayMessageBytes;
    const isText = typeof message === 'string';
    if (!(isText ? fitsUtf8(message, limit) : message.byteLength <= limit)) {
      this.#close(ws, state, 1009);
      return null;
    }
    const parsed = isText ? parseRelayMessage(message) : null;
    if (!parsed) this.#close(ws, state, 1002);
    return parsed;
  }

  async #tokenOpensRoom(token, room) {
    return crypto.subtle.timingSafeEqual(await sha256(token), decodeHex(room));
  }

  // Section 2: the control connection.
  async #fromControl(ws, state, message, now) {
    const parsed = this.#relayMessage(ws, state, message);
    if (!parsed) return;
    if (state.stage === 'new') {
      const token = readAuth(parsed);
      if (!token) return this.#close(ws, state, 1002);
      if (!(await this.#tokenOpensRoom(token, state.room))) return this.#close(ws, state, 4401);
      const { held } = await this.#stored();
      const dials = this.#countDial(now);
      const isOver = dials.count > this.#limits.controlDials;
      if (held > now || isOver) {
        const until = held > now ? held : dials.since + this.#limits.controlWindowMs;
        this.#close(ws, state, 4005, `retry=${Math.ceil((until - now) / 1000)}`);
        if (held !== until) await this.#holdBack(until);
        return;
      }
      const previous = this.#control();
      if (previous) this.#close(previous, this.#state(previous), 4409);
      // A record that ended while the room had no control connection must not
      // count again now that it has one.
      else if ((await this.#stored()).paused?.until <= now) await this.#drop('paused');
      this.#setDue(state, undefined);
      state.stage = 'ready';
      state.knocks = null;
      state.dials = dials;
      this.#save(ws, state);
      this.#memory.control = ws;
      this.#memory.places = null;
      this.#sendMessage(ws, { t: 'ready' });
      return;
    }
    const knocks = readKnocks(parsed, this.#limits.knocksPerRoom);
    if (!knocks) return this.#close(ws, state, 1002);
    this.#setKnocks(ws, state, knocks.admitted);
    await this.#setPaused([...knocks.paused.keys()], now);
  }

  // Replaces the list of knock values of the control connection with
  // `hashes` (canonical text -> bytes). A hash that stays in the list keeps
  // its admission times.
  #setKnocks(ws, state, hashes) {
    const per = this.#limits.admissionsPerKnock;
    const old = this.#places(state);
    const times = this.#admissionTimes(state);
    const knocks = new Uint8Array(hashes.size * HASH_BYTES);
    const admitted = new Float64Array(hashes.size * per);
    const places = new Map();
    for (const [text, bytes] of hashes) {
      const place = places.size;
      knocks.set(bytes, place * HASH_BYTES);
      const was = old.get(text);
      if (was !== undefined) admitted.set(times.subarray(was * per, (was + 1) * per), place * per);
      places.set(text, place);
    }
    state.knocks = knocks;
    state.admitted = admitted;
    this.#save(ws, state);
    this.#memory.places = places;
  }

  // The admission times of the control connection with `state`, one run of
  // `admissionsPerKnock` places per knock value. Times kept under another
  // setting of that limit are dropped.
  #admissionTimes(state) {
    const length = (state.knocks ? state.knocks.length / HASH_BYTES : 0) * this.#limits.admissionsPerKnock;
    if (!state.admitted || state.admitted.length !== length) state.admitted = new Float64Array(length);
    return state.admitted;
  }

  // Section 3, step 3. Records the admission if every check passes. A control
  // connection that has begun to close no longer counts as the sharer.
  #admit(hash, now) {
    const limits = this.#limits;
    const control = this.#control();
    if (!control || control.readyState !== OPEN) return false;
    const state = this.#state(control);
    if (!state.knocks) return false;
    const place = this.#places(state).get(hash);
    if (place === undefined) return false;
    let legs = 0;
    let legsForHash = 0;
    for (const ws of this.ctx.getWebSockets('consumer')) {
      const its = this.#state(ws);
      if (its.stage !== 'waiting' && its.stage !== 'paired') continue;
      legs += 1;
      if (its.knock === hash) legsForHash += 1;
    }
    if (legs >= limits.legsPerRoom || legsForHash >= limits.legsPerKnock) return false;
    // What waits for a closed connection takes memory until its client reads
    // it or goes.
    let backlog = 0;
    for (const ws of this.ctx.getWebSockets()) backlog += ws.bufferedAmount;
    if (backlog > limits.roomBacklogBytes) return false;
    // A place is free if it was never used or its admission has left the
    // window, so a free place means fewer admissions than the limit.
    const per = limits.admissionsPerKnock;
    const times = this.#admissionTimes(state).subarray(place * per, (place + 1) * per);
    const free = times.findIndex((time) => time === 0 || now - time >= limits.admissionWindowMs);
    if (free < 0) return false;
    times[free] = now;
    this.#save(control, state);
    return true;
  }

  // Section 3: a consumer connection that is not paired.
  async #fromConsumer(ws, state, message, now) {
    const parsed = this.#relayMessage(ws, state, message);
    if (!parsed) return;
    // Between `knock` and `paired` a consumer may send nothing.
    const knock = state.stage === 'new' ? readKnock(parsed) : null;
    if (!knock) return this.#close(ws, state, 1002);
    if (!knock.where) delete state.where;
    const hash = encodeBase64url(await sha256(knock.value));
    if (!this.#admit(hash, now)) return this.#close(ws, state, (await this.#isPaused(hash, now)) ? 4003 : 4001);
    state.stage = 'waiting';
    state.knock = hash;
    this.#setDue(state, this.#deadline(now, this.#limits.claimMs));
    this.#save(ws, state);
    this.#sendMessage(this.#control(), { t: 'open', leg: state.leg, knock: hash });
  }

  // Section 4: the sharer's half of one consumer, before it is paired.
  async #fromHost(ws, state, message) {
    const parsed = this.#relayMessage(ws, state, message);
    if (!parsed) return;
    const token = readAuth(parsed);
    if (!token) return this.#close(ws, state, 1002);
    if (!(await this.#tokenOpensRoom(token, state.room))) return this.#close(ws, state, 4401);
    let consumer = null;
    for (const other of this.ctx.getWebSockets(`leg:${state.leg}`)) {
      const its = this.#state(other);
      if (its.role === 'consumer' && its.stage === 'waiting') consumer = other;
    }
    if (!consumer) return this.#close(ws, state, 4404);
    const its = this.#state(consumer);
    this.#setDue(its, undefined);
    its.stage = 'paired';
    const { where } = its;
    delete its.where;
    this.#save(consumer, its);
    this.#setDue(state, undefined);
    state.stage = 'paired';
    this.#save(ws, state);
    this.#memory.peers.set(ws, consumer);
    this.#memory.peers.set(consumer, ws);
    this.#sendMessage(consumer, { t: 'paired', ...(where && { where }) });
    this.#sendMessage(ws, { t: 'paired' });
  }

  // Section 5: passes one message of a paired connection to the other side.
  // The object cannot make a sender wait, so what the other side is slow to
  // take waits in the runtime. Once more than `backlogBytes` waits for it,
  // that side is closed and the pair ends.
  #forward(ws, state, message) {
    const limits = this.#limits;
    const limit = limits.forwardedMessageBytes;
    const fits = typeof message === 'string' ? fitsUtf8(message, limit) : message.byteLength <= limit;
    if (!fits) return this.#close(ws, state, 1009);
    const peer = this.#peer(ws, state);
    if (!peer) return undefined;
    if (peer.bufferedAmount > limits.backlogBytes) return this.#close(peer, this.#state(peer), 1000);
    return this.#send(peer, message);
  }

  // Logs the connection counts of the room after a connection with `state`
  // came or went. A line holds the first 8 characters of the room and counts.
  #log(state) {
    let control = 0;
    let consumers = 0;
    let pending = 0;
    let paired = 0;
    let waiting = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const { role, stage } = this.#state(ws);
      if (stage === 'ended') continue;
      if (role === 'control' && stage === 'ready') control += 1;
      if (role !== 'consumer') continue;
      consumers += 1;
      if (stage === 'new') pending += 1;
      else if (stage === 'paired') paired += 1;
      else waiting += 1;
    }
    console.log(
      `room ${String(state.room ?? "").slice(0, 8)}: control ${control}, consumers ${consumers} ` +
        `(${pending} before first message), legs ${paired} paired ${waiting} waiting`,
    );
  }
}
