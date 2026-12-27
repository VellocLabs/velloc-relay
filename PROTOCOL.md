# Relay protocol, version 1

Two Velloc clients take part: the **sharer**, whose provider credentials are
used, and the **consumer**, who sends requests. Both open WebSocket
connections to the relay. The relay pairs one consumer connection with one
sharer connection and forwards every message between them unchanged.

The relay never parses a forwarded message. The two clients run their own
authenticated, encrypted channel over the paired connections; that channel is
not part of this document.

Words used here:

- **room**: everything that belongs to one sharer. One sharer, one room.
- **control connection**: the sharer's standing connection for a room.
- **leg**: the sharer's half of one consumer's connection.
- **knock value**: a secret a consumer shows to be let into a room. The sharer
  gives each invite and each person their own.

All relay messages are JSON objects sent as WebSocket **text** messages, with
a string field `t` naming the message. Binary data inside them is base64url
without padding. An object with an unknown `t`, a missing or wrongly typed
field, or any field not listed here is a protocol error (close `1002`).

## 1. Routes

All three are WebSocket upgrades. Anything else, and any path that does not
match exactly, is answered `404` with an empty body.

```
/r/<room>/host/control        the sharer's control connection
/r/<room>/host/leg/<legId>    the sharer's half of one consumer
/r/<room>/rt                  a consumer
```

`<room>` is 64 lowercase hexadecimal characters: the SHA-256 of the room's
**host token**, 32 random bytes that only the sharer holds. `<legId>` is 32
lowercase hexadecimal characters minted by the relay.

No secret is ever placed in a URL. Tokens and knock values travel in the
first message of a connection.

## 2. Control connection

1. The sharer connects to `/r/<room>/host/control`.
2. Within 5 seconds it sends `{"t":"auth","token":"<host token>"}`.
3. The relay checks that `SHA-256(token)` equals `<room>`. If not, or if no
   message arrives in time, it closes with `4401`.
4. The relay answers `{"t":"ready"}`.

A new authenticated control connection replaces the previous one for the room
(the old one is closed `1001`). Legs already paired are not affected.

After `ready` the sharer may send, at any time:

```
{"t":"knocks","set":["<hash>", ...]}
```

`set` replaces the whole list of admitted knock values. Each entry is the
SHA-256 of a knock value. At most 64 entries; more is a protocol error. The
relay never sees a knock value before a consumer shows one.

The relay sends on the control connection:

```
{"t":"open","leg":"<legId>","knock":"<hash>"}    a consumer was admitted
{"t":"closed","leg":"<legId>"}                   a leg ended
```

When the control connection closes, the relay keeps paired legs running and
admits no new consumer until a control connection is back. It keeps no list of
knock values across that gap: the sharer sends `knocks` again after `ready`.

## 3. Consumer connection

1. The consumer connects to `/r/<room>/rt`.
2. Within 5 seconds it sends `{"t":"knock","value":"<knock value>"}`.
3. The relay hashes the value and checks, in this order:
   - the room has an authenticated control connection, else close `4001`;
   - the hash is in the room's list, else close `4403`;
   - fewer than 2 legs are open for this hash, else close `4004`;
   - the room has fewer than 12 legs, else close `4004`.
4. The relay mints a `legId`, sends `open` on the control connection, and
   waits up to 10 seconds for the sharer to claim the leg (section 4). If it
   does not, the consumer is closed `4002`.
5. The relay sends the consumer `{"t":"paired"}`. From here on every message
   in either direction is forwarded unchanged.

Messages a consumer sends after `knock` and before `paired` are a protocol
error. The consumer waits for `paired`.

## 4. Leg

1. On `open`, the sharer connects to `/r/<room>/host/leg/<legId>`.
2. Within 5 seconds it sends `{"t":"auth","token":"<host token>"}`.
3. The relay checks the token as in section 2 and that `<legId>` is waiting.
   A wrong token closes `4401`; an unknown or already claimed leg closes
   `4404`.
4. The relay answers `{"t":"paired"}` and pairs the leg with its consumer.

## 5. Forwarding

After `paired`, the relay forwards each message to the other side as it
arrived: text stays text, binary stays binary, nothing is parsed, reordered,
merged or split.

When either side of a pair closes, the relay closes the other side with the
same code (a `1006` is passed on as `1000`) and sends `closed` on the control
connection.

## 6. Heartbeat

One text message is reserved on every connection, before and after pairing:

```
ping
```

The relay answers `pong` on the same connection and does not forward it. A
client must not send the text message `ping` or `pong` as data; the clients'
own channel only sends binary messages after `paired`.

This lets a hosted relay answer heartbeats without waking the code that holds
the room.

## 7. Limits

An implementation enforces these and makes each one a setting.

| Limit | Default |
| --- | --- |
| Control connections per room | 1 |
| Legs per room | 12 |
| Legs per knock value | 2 |
| Knock values per room | 64 |
| Time to send the first message | 5 s |
| Time for the sharer to claim a leg | 10 s |
| Size of one forwarded message | 32 MiB |
| Size of one relay message (section 2 to 4) | 16 KiB |

A message over the size limit closes the connection it arrived on with `1009`.

## 8. Close codes

| Code | Meaning | A client should |
| --- | --- | --- |
| `1000`, `1001`, `1006` | normal or abnormal disconnect | retry |
| `1002` | protocol error | not retry the same way |
| `1009` | message too large | not retry the same message |
| `4001` | no sharer behind this room right now | retry slowly |
| `4002` | the sharer did not claim the leg in time | retry |
| `4004` | too many connections for this room or knock value | retry slowly |
| `4401` | wrong or missing host token | not retry |
| `4403` | knock value not admitted | not retry |
| `4404` | unknown leg | not retry |

A consumer cannot tell a room that does not exist from a room whose sharer is
offline: both close `4001`.

## 9. What the relay keeps

Nothing on disk. In memory, per room and only while connections exist: the
connections, their roles, their leg ids, and the list of knock value hashes.
A relay that restarts forgets every room; clients reconnect.

Logs hold no message content, no token and no knock value: at most the first 8
characters of a room, connection counts and byte counts.

## 10. Conformance

`protocol-tests/` holds the cases for this document. They speak to a relay
only through its WebSocket address, so the same cases run against every
implementation.
