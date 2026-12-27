# Task D: reading and writing invite codes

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
