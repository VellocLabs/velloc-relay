# Task C: the end-to-end channel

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
