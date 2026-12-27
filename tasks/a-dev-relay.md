# Task A: development relay and protocol cases

Repository: https://github.com/VellocLabs/velloc-relay (public). Work on a branch and open a pull request.

Read first, in full: README.md and PROTOCOL.md at the tip of main. PROTOCOL.md is the specification; build exactly
what it says. If it is ambiguous, contradictory or cannot be implemented, do not guess silently: fix the text of
PROTOCOL.md in the same pull request and say so in its description.

Build two things.

1. protocol-tests/ — the conformance cases for PROTOCOL.md.
   - They talk to a relay only through a WebSocket address given by an environment variable (RELAY_URL), using
     scripted clients. They import nothing from any relay implementation, so the same cases later run against a
     second implementation unchanged.
   - Cover every numbered step and every row of the limits and close-code tables: control auth (right token, wrong
     token, no first message in time), control replacement, knocks set and replaced, the room counting as having no sharer until the first `knocks`, consumer admitted,
     each refusal of section 3 and that all of them give the same close code, the admission rate per knock value,
     the limit on connections that have not sent a first message, canonical base64url and exact lengths, the leg claimed in time and not in time, wrong token on a leg, unknown and
     already-claimed leg, forwarding of text and binary unchanged and in order in both directions, a message at and
     over the size limit, which close codes are passed to the other side and which become 1000, `closed` sent at most once for a leg
     (paired leg ended, leg never claimed, consumer left before the claim), the code the other side gets when the
     relay itself closes one side, a replaced control connection closed with its own code, a waiting leg still claimable
     after the control connection is replaced, `paired` sent to both sides before anything is forwarded, the reserved `ping` answered `pong` and not forwarded before and after pairing, `ping` not counting as a first message, a
     consumer sending data before `paired`, an unknown `t`, an extra field, a relay message over 16 KiB, legs
     surviving the loss of the control connection, no new consumer admitted until `knocks` is sent again, the
     per-knock and per-room leg limits, any other path answered 404.
   - The cases never start a relay. protocol-tests/profile.json holds one fixed set of short limits; a launcher that
     belongs to each implementation (not to the cases) starts that relay with the profile and sets RELAY_URL, and the
     cases read the same file to know what to expect.
   - Time limits are lower bounds (section 7): a relay may close late, on the room's next event. Every timing case
     therefore waits past the limit, then causes a room event (a new consumer connection; not `ping`, which a hosted
     relay answers without waking), and asserts "not closed before the limit, closed after that event".

2. dev-relay/ — a relay for one machine, in Node, that passes every case.
   - Plain Node (current LTS), ES modules, the `ws` package as the only runtime dependency. No framework.
   - Exposes a function that creates the relay on a given port with given limits (the tests use it) and a small
     command-line entry: `node dev-relay/main.mjs --port 8787`.
   - Keeps nothing on disk. Logs at most the first 8 characters of a room, connection counts and byte counts; never a
     token, a knock value or message content.

Also: the root package.json with `npm test` running the cases against the dev relay, and
.github/workflows/relay.yml running `npm test` on every push and pull request. You own those two files; another task
works in share-page/ at the same time with its own package.json and workflow. Do not edit the README's table.
Workflows you add: `permissions: contents: read`, no secrets, no `pull_request_target`, no deploy step. Dependencies
only under permissive licences (MIT, Apache-2.0, BSD, ISC).

Out of scope: the Cloudflare Worker (worker/), the invite page (share-page/), and the channel and invite link
specifications in the docs folder.

Rules for this repository: it is public. Code comments say what the code does and its contract, not history or
plans. Do not mention any other product or company. No secrets, tokens or personal data anywhere, including test
fixtures: generate random values in the tests. Commit messages are short and in English.

Done when: `npm test` passes locally and in the workflow; every statement in PROTOCOL.md sections 0 to 8 has at
least one case (list any you could not cover in the pull request description); the dev relay starts from the command
line and two hand-run clients can be paired through it.
