# Task A: development relay and protocol cases

```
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
```

## Task B — the relay as a Cloudflare Worker

```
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
```

## Task C — the end-to-end channel

```
Repository: https://github.com/VellocLabs/velloc-runtime (public), TypeScript. Work on a branch and open a pull
request.

The specification is channel.md, in the docs folder of https://github.com/VellocLabs/velloc-relay (public): clone it and read that
file in full at the tip of main. Build exactly what it says. If it is ambiguous, contradictory or cannot be
implemented with WebCrypto, stop and write down the problem and your proposed wording in the pull request
description; do not silently do something else, because a second team builds from the same text.

Build a new module, src/browser/modelShare/channel/, that wraps one socket in the encrypted channel.

Shape:
- Input: a socket with the surface `SocketSurface` exported by src/browser/runtimeTransport/webSocketTransport.ts
  (read that file; the wrapped channel must be usable wherever that surface is accepted, so that the existing
  transport can run on top of it unchanged). The socket is already open and already paired: the caller has consumed
  the relay's text `paired`. The handshake time limit starts when the channel is created.
- The wrapped object reports `readyState` CONNECTING until the handshake is done and then fires `open`. Its `close`
  event has `wasClean` true only when a final record was received, with that record's data as `reason`.
- The text `pong` arriving on the socket is ignored at any time (the caller sends heartbeats on the raw socket).
- Two entry points, one per role: the consumer side (given the mode, the id, the sharer's fingerprint, and either
  the device signing key or the redeem code) and the sharer side (given its long-term key pair and a lookup that
  returns, for a mode and id, the device public key or the redeem code, or nothing).
- Output: an object with the same socket surface whose messages are the decrypted data (text or binary, as the
  flags byte says), plus a promise or event for "handshake done" that carries what the sharer side learned (mode and
  id). `bufferedAmount` includes bytes still queued inside the channel.
- Settings: the compression threshold and the inflate limit for received data, per instance.
- Keys are WebCrypto `CryptoKey` objects passed in; this module never stores, exports or logs a key.

Behaviour to get right, each with a test:
- A handshake between the two entry points over an in-memory socket pair, in both modes.
- Test vectors: a JSON file under src/browser/modelShare/channel/vectors/ with fixed keys, nonces and ephemeral keys
  and a recorded handshake in each mode, both derived keys, and several records (short, compressed, text, binary).
  The module accepts injected randomness and ephemeral keys. ECDSA signatures and deflate output differ between
  runs and implementations, so a test checks the vectors in the receiving direction: it accepts the recorded
  messages, verifies the signatures, derives the same keys, and decrypts and inflates the records. Only ClientHello,
  the HMAC ClientFinish, the derived keys and uncompressed records are also checked byte for byte when generated. A
  second implementation will be checked against this file.
- An attacker in the middle (a test double that sits between the two sockets): answers ClientHello itself; swaps
  either public key; changes any byte of any handshake message; drops, repeats, reorders or truncates records;
  replays a recorded handshake; forwards the handshake and then sends plaintext; flips the compressed flag. Every
  case ends with the documented close code and delivers nothing.
- The consumer rejects a sharer whose long-term key does not match the fingerprint, even with a valid signature.
- Ordering: many sends issued together, mixing large compressible data and small data, arrive in call order.
- Closing right after a send still delivers that send.
- Inflating stops as soon as the limit is passed: a small record that inflates to far more than the limit closes with
  the documented code without the full output ever being held in memory (assert on the amount read, not only the
  close). Damaged and cut-short compressed data closes with the decode code.
- The handshake timeout.
- Nothing is delivered or sent after a close.
- The final record: a normal close sends one and the other side reports a complete end; a connection that ends
  without one is reported as cut off whatever the close code, including when the attacker drops the last records
  and closes with 1000.
- A ClientHello with another version closes with the version code; a record over the size limit, a text message
  after the handshake, and an unknown message type close with the decode code.
- An unknown id gets a ServerHello and is closed only after ClientFinish or the time limit, with the same code and
  the same timing as a wrong proof (assert on the messages seen by the other side).

Use only what the platform provides: `crypto.subtle` and `CompressionStream` / `DecompressionStream`. No new
dependency. The code runs in a SharedWorker in the product and in Node under the tests, so use nothing that exists
only in a window.

Tests are vitest files under src/__tests__/modelShare/channel/ (vitest.config.mjs includes `src/__tests__/**/*.test.ts`).
Helpers such as base64url stay inside your own directory; another task adds a sibling directory at the same time.
Pull requests do not run the suite here: push your branch as `ci/<name>` to get typecheck and the tests on GitHub.
A check on pull requests rejects commits whose author, committer or co-author is a `noreply@…` mailbox or a
`[bot]` account, and messages that link a session: commit under the repository owner's configured identity and add
no such trailer. Never run `npm run deploy` or `npm run deploy:stage`.

Out of scope: dialling the relay, the relay protocol, invites, the application messages that travel inside the
channel, any UI, and wiring this module into the product. Nothing outside the new directory and its tests changes,
and nothing imports the new module yet.

Rules for this repository: comments state contracts and security notes (inputs, outputs, errors, what is validated),
not history, plans or alternatives; no references to documents by path. Use this project's own names and structure;
do not copy another product's code or mention any other product. No user-visible text is added by this task. Keep
files small; split by responsibility (handshake, records, compression, queue).

Done when: typecheck and the new tests pass; the vectors file exists and is checked by a test; the pull request
description lists every place the specification had to be clarified.
```

## Task D — reading and writing invite codes

```
Repository: https://github.com/VellocLabs/velloc-runtime (public), TypeScript. Work on a branch and open a pull
request.

The specification is invite-link.md, sections 1 to 3, in the docs folder of https://github.com/VellocLabs/velloc-relay (public):
clone it and read that file in full at the tip of main. Build exactly what it says. If it is ambiguous or
contradictory, write the problem and your proposed wording in the pull request description; a second implementation
(a web page) is built from the same text and must agree with yours on every input.

Build a new module, src/browser/modelShare/invite/, with pure functions and no I/O:

- `readInvite(text, now)` (`now` in Unix seconds): takes any text a person might paste or a link might deliver (the whole https link, a chat
  message that contains it, the bare code, the `velloc://share/#…` form) and returns exactly one of the results the
  specification lists; for `ok` it returns the validated fields with binary values as bytes, and whether the invite
  is expired at `now`. It never throws on any input.
- `writeInvite(fields)`: produces the code, the https link and the `velloc://` link for given fields; it validates
  its input with the same rules and throws on a programming error (a field out of range).
- The link's origin and path are parameters with the documented default, not constants scattered in the code.

Tests (property tests may use `fast-check`, already a development dependency):
- Round trip for the smallest and the largest allowed invite.
- Every result in the table, reached by every route the specification names: no prefix; another version number;
  missing final character; a code cut at each of several lengths; a changed character; bad base64url; valid check
  over a body that is not JSON; each required field missing, of the wrong type, out of range, of the wrong byte
  length; an unknown field at the top level and in the snapshot; duplicate keys; keys in another order; whitespace;
  a number written as `1.0`, `1e3`, `-0` or with a leading zero; non-canonical base64url; each kind of rejected
  character in a name (controls, separators, direction marks, an unpaired surrogate); a code over the length limit.
- Surrounding text: the link inside a sentence, followed by punctuation, by a line break, wrapped in angle brackets
  or quotes or underscores, followed by a dash, followed immediately by more letters; two invites in one text and
  an unreadable one before a readable one (the specification says which is read).
- Property test: random bytes and random mutations of valid codes never throw and never return `ok` unless the
  check matches.
- Names with characters outside ASCII, right-to-left text, emoji and combining marks: lengths counted as the
  specification says; state in a comment which unit is counted.
- Expiry at the boundary second, for the use-by time and for the end of sharing, and with no end of sharing.

Test vectors: a JSON file under src/browser/modelShare/invite/vectors/ listing input text, the reading time, the
expected result and, for `ok`, the expected fields. Include every case above that has a fixed input. The web page
will be checked against a copy of this file, so it must not depend on anything in this repository.

Tests are vitest files under src/__tests__/modelShare/invite/ (vitest.config.mjs includes `src/__tests__/**/*.test.ts`).
Helpers such as base64url stay inside your own directory; another task adds a sibling directory at the same time.
Pull requests do not run the suite here: push your branch as `ci/<name>` to get typecheck and the tests on GitHub.
A check on pull requests rejects commits whose author, committer or co-author is a `noreply@…` mailbox or a
`[bot]` account, and messages that link a session: commit under the repository owner's configured identity and add
no such trailer. Never run `npm run deploy` or `npm run deploy:stage`.

No new dependency: `crypto.subtle` for the hash is asynchronous, which is acceptable (then the two functions return
promises), or use a small synchronous SHA-256 that already exists in the repository if there is one; do not add a
package.

Out of scope: redeeming an invite, any network access, any UI, storing anything, and wiring this module into the
product. Nothing outside the new directory and its tests changes, and nothing imports the new module yet.

Rules for this repository: comments state contracts and validation, not history or plans; no references to
documents by path. Use this project's own names and structure; do not copy another product's code or mention any
other product. This task adds no user-visible text: the functions return result codes, not messages.

Done when: typecheck and the new tests pass; the vectors file exists and a test runs every vector; the pull request
description lists every place the specification had to be clarified.
```

## Task E — the invite page

Repository: https://github.com/VellocLabs/velloc-relay (public). Work on a branch and open a pull request.

Read first, in full: README.md and invite-link.md (docs folder) at the tip of main. Section 4 of invite-link.md is the
specification of the page; sections 1 to 3 are the format it reads. Build exactly what they say. If something in
section 4 is ambiguous or cannot be done in a browser, fix its text in the same pull request and say so. Do not edit
sections 1 to 3: another implementation reads the same format, so only describe the problem in the pull request.

Build share-page/ — one static page.

- Plain HTML, CSS and JavaScript modules. No framework, no bundler requirement, no runtime dependency, no build step
  needed to serve it: the directory is deployable as it is. Development dependencies for tests are fine.
- share-page/index.html is the page; the host serves it at the link's path. Dependencies and scripts go in
  share-page/package.json and the workflow is .github/workflows/share-page.yml: another task owns the root
  package.json and its own workflow at the same time. Do not edit the README's table.
- share-page/open.js: the only module that navigates to the `velloc://` link, exporting one function. Tests replace
  this file by intercepting its request, because a navigation to a custom scheme cannot be observed otherwise.
- A small test server in share-page/test/ that serves the directory and applies the `_headers` file; the header
  test runs against it.
- share-page/invite.js: the reader for the invite code, written from sections 1 to 3. It is a separate file with no
  DOM access so it can be tested alone.
- share-page/vectors/: test vectors for the reader. If the Velloc runtime already publishes a vectors file for
  invite codes (src/browser/modelShare/invite/vectors/ in https://github.com/VellocLabs/velloc-runtime), copy it
  unchanged and note the commit it came from. If it does not exist yet, write vectors from the specification in the
  same JSON shape you would expect (input text, reading time, expected result, expected fields) and say in the pull
  request that they are provisional.
- Every state in the specification, each reachable in a test by loading the page with or without a fragment.
- All text in one place (a single module of strings), English only.
- A `_headers` file (or the equivalent for static hosting on Cloudflare Pages) that sets the response headers the
  specification lists, and a short share-page/README.md naming every host setting that must be switched off so
  that the host injects nothing into the page.
- "Get Velloc" points at a single constant; use https://github.com/VellocLabs/velloc-bootstrap/releases as a
  placeholder and mark it as one.

Tests, run in a real browser engine (Playwright) in the GitHub Actions workflow:
- Every vector through the reader.
- Each state renders what the specification lists and nothing else that acts on a code.
- A sharer name and model names containing `<script>`, an `<img onerror>`, and markup-looking text appear as literal
  text and run nothing.
- The page makes no network request other than for its own files (assert on the list of requests), sets no cookie,
  writes no storage, and registers no service worker.
- After load the address bar holds no fragment, and Copy link still copies the full link.
- The open attempt happens once per load and only after the page has rendered, uses the documented `velloc://` form
  with the code after `#`, fails silently when the browser throws, and does not happen in the unreadable, no-code,
  newer-version, expired and phone states (including a tablet that presents itself as a desktop). 
- The response headers are present on every response when the directory is served the way the workflow serves it.
- Keyboard order, accessible names for the buttons, the copy result announced in a status region, and no horizontal
  scrolling at 320 CSS pixels wide.

Do not deploy anything and do not add account ids, tokens or domains.
Workflows you add: `permissions: contents: read`, no secrets, no `pull_request_target`, no deploy step. Dependencies
only under permissive licences (MIT, Apache-2.0, BSD, ISC).

Rules for this repository: it is public. Comments say what the code does and its contract, not history or plans. Do
not mention any other product or company beyond the hosting platform's own setting names. No personal data: the
names in tests and screenshots are invented.

Done when: the tests pass in the workflow; the directory can be served by any static server and behaves the same;
the pull request description lists every place the specification had to be clarified and whether the vectors are
provisional.
