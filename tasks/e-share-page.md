# Task E: the invite page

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
