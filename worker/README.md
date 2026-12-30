# The relay as a Cloudflare Worker

[PROTOCOL.md](../PROTOCOL.md) as a Cloudflare Worker with one Durable Object
per room, on the WebSocket Hibernation API. The Worker checks the route and
hands the upgrade to the object of the room named in the path
([src/index.mjs](src/index.mjs)); the object is the room
([src/room.mjs](src/room.mjs)).

Nothing here is deployed by this repository, and the configuration names no
account and no real address.

## Deploying

[wrangler.jsonc](wrangler.jsonc) is the whole deployment. The person deploying
fills in or decides the following; everything else stays as it is.

| Setting | Where | What to do |
| --- | --- | --- |
| Account | `CLOUDFLARE_ACCOUNT_ID` in the environment of the deploy | Set it. Do not add `account_id` to the file. |
| Credentials | `CLOUDFLARE_API_TOKEN` in the environment, or `wrangler login` | Never in the file. |
| Address | `routes[0].pattern` | Replace the placeholder `relay.example.com` with the host name the clients are built to dial (PROTOCOL.md section 10). Its zone must be in the account. |
| `workers_dev`, `preview_urls` | file | Leave `false`: the relay then has no address but the one above. |
| Limits | `vars` | The limits of PROTOCOL.md section 7 with their defaults, listed below. |
| `durable_objects`, `exports` | file | Leave. The first deploy creates the class with the SQLite storage backend, which the platform requires for a new class and which the Free plan also offers. |
| `compatibility_date` | file | Leave, or raise it after running the tests on the new date. |
| Logs | `observability` | On, with invocation logs off. See [Logs](#logs) before changing it. |
| `durable_objects.code_update_strategy` | file | `deferred` with `max_delay` 86400, the most the platform allows: a room that is in use keeps the old code until it falls quiet, for up to a day after a deploy, and is reset only then, which drops its connections. A room that hibernates first keeps them. It holds for one deploy and has to be in the configuration of each. A deploy or rollback that must reach every room soon needs its own: `wrangler rollback --durable-objects-code-update-mode "deferred 30s"`. The local runtime does not know the setting and is started without it. |
| Connections per source address | a rule of the zone, outside this file | PROTOCOL.md section 7 asks a deployment for it. The Worker limits only the dials of an address, in each of its copies ([Dials of one address](#dials-of-one-address)), and each one it turns away is still a request. Limit the connections one address may have open at a time, not only how fast it opens them: see [Beyond the protocol](#beyond-the-protocol). |

Deploy from this directory with Wrangler, which is not among the dependencies
here because its own dependencies are not all under the licences this
repository keeps to:

```
npx wrangler deploy
```

The configuration was checked with Wrangler 4.177.0 (`deploy --dry-run`).

### Limits

Each is an environment variable in `vars`. Times are in milliseconds, sizes in
bytes. A variable that is left out keeps its default.

| Variable | Limit of PROTOCOL.md section 7 | Default |
| --- | --- | --- |
| `CONTROL_DIALS`, `CONTROL_WINDOW_MS` | Control connections made with the right token, per room, and the time they are counted over | 20 per 600000 |
| `LEGS_PER_ROOM` | Legs per room, paired or waiting | 50 |
| `LEGS_PER_KNOCK` | Legs per knock value, paired or waiting | 2 |
| `ADMISSIONS_PER_KNOCK`, `ADMISSION_WINDOW_MS` | Admissions per knock value, and the time they are counted over | 10 per 60000 |
| `KNOCKS_PER_ROOM` | Knock values per room, admitted and paused together | 64 |
| `PENDING_CONSUMERS_PER_ROOM` | Consumer connections that have not sent their first message, per room | 64 |
| `PENDING_HOSTS_PER_ROOM` | Control and leg connections that have not sent their first message, per room | 64 |
| `MESSAGES_PER_SECOND`, `MESSAGE_BURST` | Messages one connection sends: the rate, and how many at once | 200, 1000 |
| `FIRST_MESSAGE_MS` | Time to send the first message | 5000 |
| `CLAIM_MS` | Time for the sharer to claim a leg | 10000 |
| `PAUSED_KEEP_MS` | Time the paused list is kept without a control connection | 604800000 |
| `FORWARDED_MESSAGE_BYTES` | Size of one forwarded message | 33554432 |
| `RELAY_MESSAGE_BYTES` | Size of one relay message | 16384 |
| `BACKLOG_BYTES` | Not in PROTOCOL.md: how much may wait to be sent to one side of a pair before a further message for it ends the pair | 33554432 |
| `ROOM_BACKLOG_BYTES` | Not in PROTOCOL.md: how much may wait to be sent in the whole room, to closed connections too, before no further consumer is admitted | 67108864 |
| `CONNECTIONS_PER_ROOM` | Not in PROTOCOL.md: the connections of a room, closed ones the client has not let go of included, at which the room is reset | 10000 |
| `CONTROL_SILENT_MS` | Silence after which a control connection that has sent heartbeats is taken for dead | 180000 |
| `PAIRED_SILENT_MS` | The same for a paired connection | 1500000 |
| `LEG_DIALS`, `LEG_DIALS_PER_MINUTE` | Not in PROTOCOL.md: leg dials from one address, at once and given back per minute | 1000, 120 |
| `ROOM_DIALS`, `ROOM_DIALS_PER_MINUTE` | Not in PROTOCOL.md: control dials, and apart from them consumer dials, from one address to one room, at once and given back per minute | 200, 20 |
| `ADDRESS_DIALS`, `ADDRESS_DIALS_PER_MINUTE` | Not in PROTOCOL.md: the same to all rooms, at once and given back per minute | 1000, 30 |

A value must be a positive integer. The two sizes cannot be over 32 MiB, the
largest message the platform delivers to an object. `KNOCKS_PER_ROOM` and
`ADMISSIONS_PER_KNOCK` together must satisfy
`KNOCKS_PER_ROOM × (32 + 8 × ADMISSIONS_PER_KNOCK) + 256 ≤ 16384`, because the
list of knock values and their admission times are kept in one WebSocket
attachment; the defaults take 7424 of those bytes. With a setting that is not
valid the Worker answers every upgrade `503` and logs which one.

### Logs

The room writes one line when a connection comes or goes: the first 8
characters of the room and the counts of its connections. Nothing is written
for a dial that the Worker turns away, and an address never is. It writes no byte
counts, since keeping them across hibernation would mean rewriting an
attachment for every forwarded message.

Invocation logs are off in the configuration because they record the path of
every request, and the path holds the whole room. For the same reason do not
turn on traces or a log push for this Worker without removing the path from
them. Setting `observability.logs.enabled` to `false` keeps nothing.

## How a room is kept

An object is rebuilt with empty memory each time it wakes, so a room keeps
what it knows with its connections, except the paused knock values, which
outlive them:

| What | Where |
| --- | --- |
| Role of a connection, and the leg id of the two halves of a leg | Tags of the connection |
| Stage of a connection, its deadline, the hash a consumer was admitted with | Attachment of the connection |
| List of admitted knock value hashes, and the admission times of each | Attachment of the control connection; both go when it is replaced or closes |
| Paused knock value hashes, and the time at which they are forgotten | One record in the storage of the object, only while there are any |
| How many control connections the sharer has made, and since when | Attachment of the control connection, and memory for the moment between two of them |
| Until when the sharer is held back | A second record, only while it is |
| The earlier of the ends of the two records | One alarm |

Time limits are deadlines in attachments, checked before every event of the
room and by nothing else. An alarm for them would cost every connection a
request and a row, although nearly all are done in time; a timer would keep the
object from hibernating. A connection past its deadline in a room where nothing
happens costs nothing and keeps nobody out, since whoever comes next is the
event that closes it. The clients have their own limits for an answer. Should
the room fail while it reads a first message, it closes that connection `1011`.

A computer that vanishes without closing leaves connections that look open. At
each dial and each alarm the room compares when the runtime last answered a
heartbeat on a connection with the two silence limits, and closes `1001` what
is past them. One that never sent a heartbeat is left alone.

A room with neither record has nothing stored, so nothing has to be deleted
when its last connection goes.

The record of paused knock values is written when `knocks` changes them, with
an end `PAUSED_KEEP_MS` later. When the control connection leaves, the end is
moved on only if that is worth more than a seventh of the time (a day), so a
sharer that comes and goes writes once a day. When the alarm finds the record
past its end, it moves the end on if the
room has a control connection and deletes the record otherwise. There is no
record without an alarm, so none is left behind when a deploy or a failure
drops the connections without a close event; the time then counts from the last
write, so the list can be forgotten sooner than `PAUSED_KEEP_MS` after the
sharer was last connected, never later. The record is read for a consumer that
is not admitted, not for a forwarded message.

The heartbeat is answered by the runtime (`setWebSocketAutoResponse`) and does
not wake the object.

A deploy does not disconnect the clients of a room that hibernates before the
new code is forced on it, so the next version reads the attachments this one
wrote.

## What is billed

From the platform's documentation as read in December 2026; the pull request
that added this directory links each statement.

- A connection is one request to the Worker and one to the object. It writes
  nothing and sets no alarm.
- A relay message or a forwarded message arriving at the object wakes it and
  counts as one twentieth of a request. Sending is not billed, and neither is
  transfer.
- A heartbeat costs nothing and wakes nothing.
- Duration is billed only while the object handles an event: between events it
  can hibernate, and an object that can is not billed.
- A room with paused knock values writes their record, and an alarm if none is
  early enough, when they change, at most once a day when the sharer
  disconnects, and once per `PAUSED_KEEP_MS` while the sharer stays connected.
- A control connection, and a consumer that is refused, may read the two
  records.

Counted in the local runtime by [test/cost.test.mjs](test/cost.test.mjs), which
fails when one of them changes. Requests to the object include a twentieth for
each message and one for each alarm that runs; rows are the storage calls that
write or delete.

| Step | Worker requests | Object requests | Rows |
| --- | --- | --- | --- |
| Sharer connects, `auth` and `knocks` | 1 | 1.1 | 0 (2 when a share is newly paused) |
| Consumer connects and is paired, the leg included | 2 | 2.1 | 0 |
| Consumer refused, whether or not the sharer is there | 1 | 1.05 | 0 |
| Wrong host token | 1 | 1.05 | 0 |
| Connection that never speaks | 1 | 1 | 0 |
| Standing connections, heartbeats, a connection that closes | 0 | 0 | 0 |
| 20 forwarded messages | 0 | 1 | 0 |
| Control connection that is held back | 1 | 1.05 | 0; for the first one 2, and 1 request and 2 rows when its time is over |
| Dial over the limit of its address | 1 | 0 | 0 |

## Dials of one address

Allowances kept in the memory of a copy of the Worker
([src/door.mjs](src/door.mjs)). Control and consumer dials have two each: 200
at once to one room and 20 more a minute, and 1000 to all rooms and 30 more a
minute. Leg dials have one: 1000 and 120 more a minute. Past any of them the
upgrade is answered `429` and reaches no room. A browser shows that as a failed
connection, after which a client goes on with its own steps; it is never a
final answer.

- The sizes are for many honest people behind one address who all return at
  once: a hundred sharers that are also guests of three others, each trying
  three times, make 900 consumer dials. A full room of 50 legs is 50 leg dials.
- The rates are for what goes on afterwards: a guest without a direct way
  dials about 6 times an hour, so 30 a minute carry 300 of them.
- Every consumer a room admits makes the sharer dial a leg, 10 a minute for one
  knock value. The wider limit for legs keeps guests who knock without pause
  from using it up for the others: that would take more than 12 of them.
- All dials count, not only refused ones: the Worker does not learn how a room
  answers a first message, and asking would cost the request to be saved.
- The kinds are apart so that a consumer cannot use up what a sharer behind the
  same address needs to connect. Within one kind, somebody who dials without
  pause does slow others behind the same address, as with any limit by address.
- There is no such limit for a whole room: strangers who know its name could
  then keep its sharer and its guests out. For the same reason only control
  connections with the right token count toward `CONTROL_DIALS`.
- A sharer that is held back is told so by its room, at the cost of a dial. The
  Worker could answer it from memory, but a Worker cannot be rid of a client
  that ignores a close, and what such a client sends would weigh on every room.
- The first 64 bits of an IPv6 address count as one address.
- The platform runs many copies of the Worker and may end one at any time, so
  the real limits are looser. They bound faulty clients and what one address
  costs in requests to objects. They do not save requests to the Worker, which
  only a rule in front of it can.

## Running and testing it here

```
npm ci            # at the root: the protocol cases and their one dependency
cd worker
npm ci            # the local runtime (workerd) and the bundler it calls
npm test
npm start -- --port 8787 --limits ../protocol-tests/profile.json
```

[local.mjs](local.mjs) starts the Worker in workerd with the settings of
`wrangler.jsonc`, so the tests read the file a deploy reads. `npm test` runs:

1. [run-cases.mjs](run-cases.mjs): the protocol cases with the limits of
   `protocol-tests/profile.json`, against two Workers at the same time. In the
   second one every room forgets
   what it holds in memory before each event
   ([test/forgetful.mjs](test/forgetful.mjs)), which shows that a room rebuilds
   everything it needs from its connections and its storage.
2. [test/](test/): the settings, the default limits, the largest settings an
   attachment allows, deadlines that pass with no other event in the room, the
   guards against dials that cost too much and that they let honest clients in,
   what each step costs, computers that vanish, paused knock values of a room that has left memory, a side of a pair that
   takes nothing, and connections that never answer their close or go on
   sending after it.

## Beyond the protocol

- A failure of the relay itself (a setting that is not valid, an object that
  cannot be reached) is answered `503` with an empty body.
- The runtime reads a whole message of up to 32 MiB before the object sees it,
  so a connection can make the relay read that much before it is closed
  `1009` for passing a smaller limit. Nothing in the Worker can prevent it.
  A few connections that each send such a message at the same time, paired or
  not, can pass the memory the platform gives an object, which resets it and
  drops the room's connections.
- The object forwards a message when it arrives and cannot make a sender
  wait: what the other side has not taken yet waits in the runtime, in the
  object's memory. When a message arrives for a side that already has more
  than `BACKLOG_BYTES` waiting, that side is closed `1000` and the pair ends
  as when the relay closes one side. A transfer to a side much slower than
  its sender therefore fails once that much is waiting. Each side of each leg
  can hold up to `BACKLOG_BYTES` and one more message, so with the default
  sizes a few stalled legs can pass the memory the platform gives an object,
  which resets it and drops the room's connections. Lower
  `FORWARDED_MESSAGE_BYTES` and `BACKLOG_BYTES` make that less likely.
  What waits for a side that was closed stays until its client reads it or
  goes, so no consumer is admitted while more than `ROOM_BACKLOG_BYTES` waits
  in the room.
- A connection the relay has closed stays with the object until the client
  answers the close or disconnects. It counts toward no limit of the protocol
  and what it sends is ignored, but it still takes one of the 32,768
  connections an object may have, and each message it sends still wakes the
  object. The Worker cannot drop one connection, only all of a room, and does
  not do that for what a closed connection sends: one stranger could then end
  every answer of a room with a few kilobytes. It does reset the room when a
  connection arrives over `CONNECTIONS_PER_ROOM`, which is answered `503`,
  because at the platform's limit nobody could get in any more. Clients dial
  again by themselves, but an answer that is running is cut off, and a change
  of the paused knock values from the same moment can be lost until the sharer
  sends it again. A limit per source address keeps one person from getting
  there.
- These limits bound a connection and a room. Anybody can open rooms of their
  own, so they do not bound what one person can make the account pay for or
  use up; that takes a limit per source address in front of the Worker, best
  on the connections open at a time, and a plan whose daily allowance is not
  shared by everybody.
- In the local runtime, a connection the relay closes before the client has
  sent any message completes the closing handshake but is left for the client
  to disconnect. Whether the platform does the same is not known.
- A path followed by an empty query (`/r/<room>/rt?`) does not match when the
  `?` reaches the Worker, as it does in the local runtime. Whether the
  platform passes it on is not known.
