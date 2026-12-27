# Task B: the relay as a Cloudflare Worker

Repository: https://github.com/VellocLabs/velloc-relay (public). Work on a branch and open a pull request.
Start only after protocol-tests/ and dev-relay/ exist on main.

Read first, in full: README.md, PROTOCOL.md, and protocol-tests/. Look up the current Cloudflare documentation for
Durable Objects, the WebSocket Hibernation API, `setWebSocketAutoResponse`, WebSocket attachments and their size
limit, and Workers limits and pricing, before designing; do not rely on memory for limits.

Build worker/ — the same protocol as a Cloudflare Worker with one Durable Object per room.

Requirements beyond PROTOCOL.md:
- One Durable Object per room, addressed by the room in the path. The Worker validates the path and the room's
  format before it reaches an object; anything else is 404 with an empty body.
- WebSocket Hibernation API. An object is rebuilt each time it wakes and its memory is empty: connection roles and
  leg ids live in tags and attachments, and the list of knock value hashes lives in the control connection's
  attachment. Check that 64 hashes fit the attachment limit; if they do not, lower the limit in PROTOCOL.md in the
  same pull request and say so.
- The reserved `ping` is answered with `setWebSocketAutoResponse`, so heartbeats do not wake the object.
- The relay keeps nothing about a room that outlives its connections. PROTOCOL.md section 7 makes time limits lower
  bounds and section 9 allows one stored wake-up time per room. Find out from the documentation whether a pending
  `setTimeout` survives hibernation and whether it keeps the object awake (and billed); choose between a timer,
  deadlines kept in attachments and checked on the next event, and an alarm, and justify the choice with links. Use
  the storage API for nothing else. If the platform requires a storage backend declaration for the object class,
  declare it.
- Admission counts per knock value: say where they are kept across hibernation; section 3 lets them restart when
  the control connection is replaced.
- Limits from PROTOCOL.md section 7 are settings (environment variables in wrangler configuration) with the defaults
  given there.
- No answer to ordinary HTTP requests. `workers.dev` and preview addresses are disabled in the configuration file,
  not only in a dashboard.
- Logs: at most the first 8 characters of a room, connection counts and byte counts.

Tests: the cases in protocol-tests/ run unchanged against the Worker in a local runtime (Miniflare or
`wrangler dev`) through a launcher of its own that uses protocol-tests/profile.json, as one more job in
.github/workflows/relay.yml. Dependencies go in worker/package.json. Do not edit the README's table.
Workflows you add: `permissions: contents: read`, no secrets, no `pull_request_target`, no deploy step. Dependencies
only under permissive licences (MIT, Apache-2.0, BSD, ISC). Add cases only for behaviour that exists because of hibernation
(for example: state survives the object being evicted between messages), and add them to protocol-tests/ so that
the dev relay passes them too.

Do not deploy anything and do not add account ids, API tokens, domains or routes: the configuration file carries
placeholders, and a short worker/README.md says what the person deploying must fill in.

Rules for this repository: it is public. Comments say what the code does and its contract, not history or plans. Do
not mention any other product or company beyond the platform's own API names. No secrets or personal data.

Done when: the shared cases pass against both implementations in the workflow; worker/README.md lists every
deployment setting; the pull request description states the measured or documented cost drivers (what counts as a
billed request, what wakes the object) with links to the documentation you read.
