# Protocol cases

The conformance cases for [PROTOCOL.md](../PROTOCOL.md). They speak to a relay
only through its WebSocket address, with scripted clients, and import nothing
from any relay implementation, so the same cases run unchanged against every
implementation.

## Running them

The cases never start a relay. Each implementation has a launcher of its own
that

1. starts that relay with the limits of [profile.json](profile.json),
2. sets `RELAY_URL` to its WebSocket address (`ws://127.0.0.1:8787`, no path),
3. runs `node protocol-tests/run.mjs` and passes on its exit code.

The launcher of the development relay is `dev-relay/run-cases.mjs`; `npm test`
at the root starts with it. The launcher of the Worker is
`worker/run-cases.mjs`; `npm test` in `worker/` starts with it. Arguments of `run.mjs` go to `node --test`, for example
`--test-name-pattern="4.3"`.

The cases use the `ws` package for their clients and the test runner built
into Node.

## profile.json

One fixed set of short limits, so that the cases reach every limit quickly.
The launcher gives them to the relay; the cases read the same file to know
what to expect.

| Field | Limit of PROTOCOL.md section 7 |
| --- | --- |
| `controlDials`, `controlWindowMs` | Control connections made with the right token, per room, and the time they are counted over |
| `legsPerRoom` | Legs per room, paired or waiting |
| `legsPerKnock` | Legs per knock value, paired or waiting |
| `admissionsPerKnock`, `admissionWindowMs` | Admissions per knock value, and the time they are counted over |
| `knocksPerRoom` | Knock values per room, admitted and paused together |
| `pendingConsumersPerRoom` | Consumer connections that have not sent their first message, per room |
| `firstMessageMs` | Time to send the first message |
| `claimMs` | Time for the sharer to claim a leg |
| `pausedKeepMs` | Time the paused list is kept without a control connection |
| `forwardedMessageBytes` | Size of one forwarded message |
| `relayMessageBytes` | Size of one relay message |

Times are in milliseconds, sizes in bytes. The cases rely on
`legsPerKnock >= 2`, on `legsPerRoom` not being a multiple of `legsPerKnock`,
on `admissionsPerKnock > legsPerKnock`, on `firstMessageMs < claimMs`, on
`controlWindowMs` being long enough to connect `controlDials` clients one after
another, and on
`pausedKeepMs` being long enough to connect a few clients in half of it.

## How the cases are written

- Every case makes its own room from a random host token, so cases do not
  affect each other and run concurrently.
- The name of a case starts with the section, and where there is one the
  step, of PROTOCOL.md it covers.
- A time limit is a lower bound: a relay may close late, on the room's next
  event. A timing case waits past the limit, causes a room event (a consumer
  that connects and leaves; not the heartbeat, which a relay may answer
  without looking at the room), and asserts that the connection was not
  closed before the limit and is closed after that event.
- The cases assume a relay handles a message sent on an open connection
  before the first message of a connection that is opened afterwards.
- A relay may clear what it holds in memory about a room between events.
  The cases in `cases/idle.test.mjs` leave a room without events, heartbeats
  aside, for the longest time limit of the profile and 12 seconds more, and
  check that the room is as it was.
- A relay may leave it to the client to end the TCP connection after the
  closing handshake. Once both sides have sent their close, the scripted
  clients wait a quarter of a second for the relay to end the connection and
  then end it themselves; the close they report is the one the relay sent.

## What the cases cannot show

These statements of sections 0 to 8 are about a client, a deployment or the
inside of a relay and have no case:

- that a leg id comes from 16 random bytes (its form and that ids differ are
  checked), and that no secret is placed in a URL;
- the default value of each limit: the cases run with the profile;
- that a connection which stopped sending heartbeats is taken for dead;
- that a refusal takes the same time whatever its cause (its close code and
  reason are checked);
- that a relay whose memory is cleared between events still enforces the
  deadlines and the count of admissions: the time limits of the profile are
  shorter than the time a room is left idle. The launcher of the Worker shows
  it another way, by running every case with rooms that forget what they hold
  in memory before each event;
- what a client does: not reconnecting after `4409`, not sending `ping` or
  `pong` as data, closing the legs of a removed knock value, and the
  "a client should" column of section 8;
- the limit on connections per source address in front of the room.
