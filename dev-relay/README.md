# Development relay

A relay for one machine that implements [PROTOCOL.md](../PROTOCOL.md) in plain
Node, for development and tests. It keeps everything in memory and nothing on
disk, so it forgets paused knock values when it stops. Its only runtime dependency is the `ws` package.

## Running it

```
npm ci
node dev-relay/main.mjs --port 8787
```

| Option | Meaning |
| --- | --- |
| `--port <number>` | Port to listen on. Default `8787`; `0` picks a free one. |
| `--host <address>` | Address to listen on. Default `127.0.0.1`. |
| `--limits <file>` | JSON file that overrides limits of PROTOCOL.md section 7, in the form of [protocol-tests/profile.json](../protocol-tests/profile.json). Limits it leaves out keep their defaults. |
| `--quiet` | Do not log. |

It logs one line when a connection of a room opens or closes and one when a
leg is over. A line holds at most the first 8 characters of the room,
connection counts and byte counts.

## Using it from code

```js
import { createRelay } from './dev-relay/relay.mjs';

const relay = await createRelay({ port: 0, limits: { claimMs: 2000 } });
console.log(relay.url); // ws://127.0.0.1:<port>
await relay.close();
```

`createRelay({ port, host, limits, stallMs, log })` resolves to
`{ port, url, close }`. The names and defaults of the limits are in
[limits.mjs](limits.mjs).

## Beyond the protocol

- While one side of a pair is slow to take what is forwarded to it, the relay
  stops reading from the other side, which also delays that side's heartbeats
  and its close. A side that takes nothing for `stallMs` (30 seconds unless
  set) is dropped, and the pair ends as when that side is cut off.
- A client that sends heartbeats without reading the answers stops being
  answered once 32 answers wait for it.
- A closed connection that goes on sending is ignored and not cut off.
- Before pairing, a consumer or leg connection is read with the size limit of
  a forwarded message, so the relay can hold a message of up to that size
  before it closes the connection `1009` for passing the size of a relay
  message.

## Pairing two clients by hand

With the relay running on port 8787, start a sharer in one terminal:

```
node --input-type=module -e '
import { createHash, randomBytes } from "node:crypto";
import { WebSocket } from "ws";
const relay = "ws://127.0.0.1:8787";
const token = randomBytes(32), knock = randomBytes(16);
const room = createHash("sha256").update(token).digest("hex");
const auth = JSON.stringify({ t: "auth", token: token.toString("base64url") });
const control = new WebSocket(`${relay}/r/${room}/host/control`);
control.on("open", () => control.send(auth));
control.on("message", (data) => {
  const message = JSON.parse(data);
  if (message.t === "ready") {
    const hash = createHash("sha256").update(knock).digest("base64url");
    control.send(JSON.stringify({ t: "knocks", set: [hash] }));
    console.log(`room ${room}\nknock ${knock.toString("base64url")}`);
  }
  if (message.t === "open") {
    const leg = new WebSocket(`${relay}/r/${room}/host/leg/${message.leg}`);
    leg.on("open", () => leg.send(auth));
    leg.on("message", (data, isBinary) => {
      console.log("sharer got", data.toString());
      if (isBinary) leg.send(Buffer.from(`echo ${data}`));
    });
  }
});'
```

It prints a room and a knock value. Give both to a consumer in a second
terminal:

```
node --input-type=module -e '
import { WebSocket } from "ws";
const [room, knock] = process.argv.slice(1);
const consumer = new WebSocket(`ws://127.0.0.1:8787/r/${room}/rt`);
consumer.on("open", () => consumer.send(JSON.stringify({ t: "knock", value: knock })));
consumer.on("message", (data, isBinary) => {
  console.log("consumer got", data.toString());
  if (!isBinary) consumer.send(Buffer.from("hello"));
});
consumer.on("close", (code) => console.log("closed", code));' <room> <knock>
```

The consumer prints `{"t":"paired"}` and then `echo hello`, which the sharer
sent back through the relay.

## Tests

`npm test` at the root runs [run-cases.mjs](run-cases.mjs), which starts this
relay with the limits of `protocol-tests/profile.json` on a free port and runs
the protocol cases against it, and then [relay.test.mjs](relay.test.mjs), the
tests of what is particular to this relay.
