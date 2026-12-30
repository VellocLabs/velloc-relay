# Relay protocol, version 1

Two Velloc clients take part: the **sharer**, whose provider credentials are
used, and the **consumer**, who sends requests. Both open WebSocket
connections to the relay. The relay pairs one consumer connection with one
sharer connection and forwards every message between them unchanged.

The relay never parses a forwarded message. The two clients run their own
authenticated, encrypted channel over the paired connections
([docs/channel.md](docs/channel.md)).

Words used here:

- **room**: everything that belongs to one sharer. One sharer, one room.
- **control connection**: the sharer's standing connection for a room.
- **leg**: the sharer's half of one consumer's connection.
- **knock value**: a secret a consumer shows to be let into a room. The sharer
  gives each invite and each person their own.

The relay is not trusted by either client. What it tells a client (a close
code, the `knock` in `open`) is a hint; the clients decide who the other side
is, and what it may do, only inside their own channel.

## 0. Encoding

- Relay messages are JSON objects sent as WebSocket **text** messages, with a
  string field `t` naming the message. An object with an unknown `t`, a
  missing or wrongly typed field, or any field not listed here is a protocol
  error (close `1002`). The only fields that may be left out are `where` in
  `knock` and `paused` in `knocks`.
- So is a text message that is not a JSON object, a binary message where a
  relay message is expected, and a relay message other than the one its
  connection may send at that point: the first message of a control or leg
  connection is `auth`, the first message of a consumer is `knock`, and after
  `ready` a sharer sends only `knocks`. A malformed first message is a
  protocol error like any other, not a wrong token or a refusal.
- Binary values inside relay messages are base64url (RFC 4648 section 5)
  without padding, in canonical form: a value whose unused trailing bits are
  not zero is a protocol error.
- Lengths are fixed: a host token is 32 bytes (43 characters), a knock value
  16 bytes (22 characters), a hash 32 bytes (43 characters). Any other length
  is a protocol error.
- Every hash is SHA-256 over the decoded bytes, never over the text. Values
  are compared as bytes.
- In a route, a room is written as 64 lowercase hexadecimal characters and a
  leg id as 32.

## 1. Routes

All three are WebSocket upgrades. Anything else, and any path that does not
match exactly, is answered `404` with an empty body. A deployment may answer
`429` to an address that dials too often; a browser shows that as a connection
that failed, and a client goes on with its own steps. A request with a query
string does not match.

```
/r/<room>/host/control        the sharer's control connection
/r/<room>/host/leg/<legId>    the sharer's half of one consumer
/r/<room>/rt                  a consumer
```

`<room>` is the SHA-256 of the room's **host token**, 32 random bytes that
only the sharer holds. `<legId>` is minted by the relay from 16 random bytes.

No secret is ever placed in a URL. Tokens and knock values travel in the
first message of a connection.

## 2. Control connection

1. The sharer connects to `/r/<room>/host/control`.
2. It sends `{"t":"auth","token":"<host token>"}` as its first message.
3. The relay checks that the hash of the token equals `<room>`. If not, or if
   no first message arrives within the limit, it closes with `4401`.
4. The relay answers `{"t":"ready"}`.
5. The sharer sends its list of knock values (below). **The room has a sharer
   only from this point**: until the first `knocks` after `ready` has been
   received, consumers are answered as if no sharer were there.

A new authenticated control connection replaces the previous one for the room
(the old one is closed `4409` and does not reconnect by itself: two copies of
one sharer would otherwise replace each other for ever). It starts with an
empty list of admitted knock values, also when it replaces one; the paused
list (below) belongs to the room and stays. Legs already paired are not affected. A leg that is
waiting to be claimed stays claimable; the new control connection gets no
`open` for it.

A room accepts 20 control connections with the right token in 10 minutes,
counted from the first of them. Until those 10 minutes are over, a further one
is **held back**: its first message is answered with the close `4005` instead
of `ready`, and the reason of that close is `retry=<seconds>`, the whole number
of seconds to wait, from 1 to 600. This stops a sharer whose connection is
accepted and lost again and again. The token is checked first: a wrong one
closes `4401` and counts for nothing, so nobody else can have a sharer held
back, and nobody else is told. A connection that is held back does not count, so trying again does not make the wait longer; the control connection
there is, and all legs, stay. A client dials again after the longer of that time
and its own step, and takes a reason it cannot read as 300 seconds. A relay may
lose the count when it clears its memory.

After `ready` the sharer may send, at any time:

```
{"t":"knocks","set":["<hash>", ...],"paused":["<hash>", ...]}
```

`set` replaces the whole list of admitted knock values and `paused` the whole
list of paused ones; each entry is the hash of a knock value. `paused` may be
left out, which means an empty list. The two together have at most 64 entries;
more is a protocol error. A hash in both is paused. Taking a hash out of `set`,
whether it is paused or removed, stops new admissions for it and does not close
legs already paired: the sharer closes those itself.

A paused knock value is not admitted, and a consumer that shows it is told so
(section 3). The paused list belongs to the room and not to the control
connection. It stays when that connection closes or is replaced, until the next
`knocks`, and is forgotten once the room has had no control connection for 7
days, or up to a day sooner. A relay that restarts, or that loses a control
connection without seeing it close, may forget it sooner.

The relay sends on the control connection:

```
{"t":"open","leg":"<legId>","knock":"<hash>"}    a consumer was admitted
{"t":"closed","leg":"<legId>"}                   that leg is over
```

`closed` is sent at most once for a leg: when a paired leg ends, when the
sharer does not claim the leg in time, and when the consumer leaves, or is
closed by the relay, before the claim. If no control connection exists at that
moment it is not sent. A
control connection that replaced another may get `closed` for a leg whose
`open` it never saw.

When the control connection closes, the relay keeps paired legs running and
admits no new consumer until a control connection has authenticated and sent
`knocks` again. Legs waiting to be claimed stay claimable until their time
runs out.

## 3. Consumer connection

1. The consumer connects to `/r/<room>/rt`.
2. It sends `{"t":"knock","value":"<knock value>"}` as its first message. With
   `"where":true` in it the consumer asks where it connects from, which step 5
   answers; no other value of that field is valid. If
   none arrives within the limit, the relay closes with `1002`.
3. The relay hashes the value and checks:
   - the room has a sharer (section 2, step 5);
   - the hash is in the room's list;
   - fewer than 2 legs exist for this hash;
   - the room has fewer than 50 legs;
   - this hash has been admitted fewer than 10 times in the last minute. The
     count may start again when the control connection is replaced, and for a
     hash when a `knocks` takes it off the list.

   A relay may also refuse everybody for a while when too much waits to be sent
   in the room. Legs waiting to be claimed count. If any check fails the relay closes with
   `4001`, except that a hash in the room's paused list (section 2) is closed
   with `4003`, whether or not the room has a sharer. Neither creates a leg,
   sends `open` or counts as an admission.

   A consumer closed `4001` is not told which check failed: an outsider must
   not learn whether a sharer is online, whether a knock value is valid, or
   whether its other holder is connected. `4003` tells only somebody who holds
   the knock value, and only that it is paused, not whether the sharer is
   online. Why a person can no longer use a room is said by the sharer, inside
   the channel.
4. The relay mints a `legId`, sends `open` on the control connection, and
   waits for the sharer to claim the leg (section 4). If it does not within
   the limit, the consumer is closed `4002`.
5. The relay sends `{"t":"paired"}` to both sides, and only then forwards.
   For a consumer that asked, its own message also has
   `"where":{"ip":"<address>","country":"<two letters>"}`: the address its
   connection comes from and the country of that address, each left out when
   the relay does not know it. The sharer is never told either by the relay;
   what a client does with its own is up to it.

A consumer waits for `paired`. Any message it sends after `knock` and before
`paired`, other than the heartbeat, is a protocol error.

## 4. Leg

1. On `open`, the sharer connects to `/r/<room>/host/leg/<legId>`.
2. It sends `{"t":"auth","token":"<host token>"}` as its first message.
3. The relay checks the token as in section 2 and that `<legId>` is waiting.
   A wrong token, or none within the limit, closes `4401`; an unknown or
   already claimed leg closes `4404`. The token is checked first: a wrong
   token closes `4401` whether or not the leg exists.
4. The relay pairs the leg with its consumer and sends `paired` to both.

## 5. Forwarding

After `paired`, the relay forwards each message to the other side as it
arrived: text stays text, binary stays binary, nothing is parsed, reordered,
merged or split.

When either side of a pair closes, the relay closes the other side and sends
`closed` on the control connection. The code given to the other side is the
closing side's code if it is `1000` or in `4410` to `4499`, and `1000`
otherwise. Codes `4000` to `4409` are only ever originated by the relay, so a
client cannot make its peer believe the relay refused something. A close
reason is never passed on.

When the relay itself closes one side of a pair (a message too large, a
protocol error), the other side is closed `1000`.

## 6. Heartbeat

One text message is reserved on every connection, at any time:

```
ping
```

The relay answers `pong` on the same connection and does not forward it. It
is not a relay message, does not count as a first message, and is never a
protocol error. A client must not send the text `ping` or `pong` as data; the
clients' own channel sends only binary messages after `paired`.

This lets a hosted relay answer heartbeats without waking the code that holds
the room.

A client sends it at least every 60 seconds on a control connection and at
least every 10 minutes on a paired one. A connection that has sent it and then
sends no further one for 3 minutes (control) or 25 minutes (paired) may be taken
for dead and closed `1001`, by the next event of the room after that; a relay
may count other messages too. One that has never sent it is not.

## 7. Limits

An implementation enforces these and makes each one a setting, except the
first: section 2 depends on a room having exactly one control connection.

| Limit | Default |
| --- | --- |
| Control connections per room | 1 |
| Control connections with the right token, per room | 20 per 10 minutes |
| Legs per room, paired or waiting | 50 |
| Legs per knock value, paired or waiting | 2 |
| Admissions per knock value | 10 per minute |
| Knock values per room, admitted and paused together | 64 |
| Consumer connections that have not sent their first message, per room | 64 |
| Control and leg connections that have not sent their first message, per room | 64 |
| Messages one connection sends, heartbeats aside | 200 per second, 1000 at once |
| Time to send the first message | 5 s |
| Time for the sharer to claim a leg | 10 s |
| Time the paused list is kept without a control connection | 7 days |
| Size of one forwarded message | 32 MiB |
| Size of one relay message | 16 KiB |

- A message over a size limit closes the connection it arrived on with `1009`.
- A new connection over a "not yet sent their first message" limit is
  accepted, and the oldest one counted in that limit is closed `4001`.
  To keep others out, somebody has to open that many new connections within the
  time the others need for their first message, and go on doing so. The two limits are counted apart, so silent
  consumers do not touch the sharer's connections.
- A connection may send as many messages at once as the last limit says, and
  gets that allowance back at the rate it gives. A message beyond it is not
  read, and closes the connection it arrived on with `4004`. This bounds what
  one connection costs the relay, not what many of them do together.
- A time limit is a lower bound. The relay closes no earlier than the limit,
  and no later than the next event for the room after it. Each waiting
  connection carries its own deadline, so a relay whose memory is cleared
  between events still enforces it. A paused list past its time is no longer
  used, also if the relay has not deleted it yet. The next event may be long in
  coming, so a client has a time limit of its own for `ready` and for `paired`;
  15 seconds suit both.
- A deployment should also limit connections per source address in front of
  the room.

## 8. Close codes

| Code | From | Meaning | A client should |
| --- | --- | --- | --- |
| `1000`, `1001`, `1006`, `1011` | either | normal or abnormal disconnect | retry |
| `1002` | relay | protocol error, or no first message | not retry the same way |
| `1009` | relay | message too large | not retry the same message |
| `4001` | relay | a consumer cannot be let in right now, or a silent connection made room for a new one | retry slowly |
| `4002` | relay | the sharer did not claim the leg in time | retry |
| `4003` | relay | the sharer paused this knock value | show it, retry slowly |
| `4004` | relay | too many messages | retry slowly |
| `4005` | relay | too many control connections; the reason is `retry=<seconds>` | retry after that time (section 2) |
| `4401` | relay | wrong or missing host token | not retry |
| `4404` | relay | unknown leg | not retry |
| `4409` | relay | replaced by a newer control connection | not retry by itself |
| `4410` to `4499` | the other client | set by the clients' channel, passed on unchanged | see the channel |

A close code arrives over a path neither client trusts. A client uses it to
decide when to retry and what to show meanwhile, and nothing else: never to conclude that access was
removed, and never to delete anything.

A client takes a connection as closed once the close has reached it. A relay
may leave it to the client to end the TCP connection after the closing
handshake.

## 9. What the relay keeps and sees

One lasting thing about a room outlives its connections: the hashes of its paused knock
values, with the time at which they are forgotten, at most 7 days after the
sharer was last connected. A hosted relay may keep them in storage, and beside
them, while a sharer is held back, the time at which that ends. Any other room
leaves nothing behind.

Everything else is kept only while connections exist: the connections, their
roles, their leg ids, their deadlines, the list of admitted knock value hashes
and the admission counts; and the IP address and country of a consumer, until
its first message if that does not ask for them, and until it is paired or
closed if it does. A relay that restarts forgets it; clients reconnect.
A hosted relay may keep one wake-up time per room to delete what it stored;
it keeps no other room data. To limit the dials of one address it may count
them in memory, never in storage or a log, under that address and the room. It
forgets an address that has not dialled for an hour with the next dial it
handles, and all of them when its memory is cleared.

Logs hold no message content, no token and no knock value: at most the first 8
characters of a room, connection counts and byte counts.

The relay does see: both IP addresses; the room; the host token and every
knock value shown to it; when each connection starts and ends; and the time
and size of every forwarded message. It tells an address or a country only to
the consumer they belong to, and only if that consumer asked. What it can read of the clients' channel
is listed in [docs/channel.md](docs/channel.md).

## 10. Where a relay is

The relay's address is fixed in the client. An invite does not name a relay
and works only on the one its Velloc was built for.

## 11. Conformance

`protocol-tests/` holds the cases for this document. They speak to a relay
only through its WebSocket address, so the same cases run against every
implementation.
