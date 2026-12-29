# The invite page

The static page an invite link opens. [docs/invite-link.md](../docs/invite-link.md)
specifies the link, the code in it and, in section 4, this page.

The page reads the invite in the browser. The code is in the fragment of the
link, which a browser sends to no server. The page keeps it in memory and in
the history entry of its tab, so that a reload shows the invite again.

| File | What |
| --- | --- |
| `index.html`, `style.css`, `icon.svg` | The page. The only texts here are the name of the product, the title and what is shown when the scripts do not run. |
| `main.js` | What happens on load: read the fragment, take it out of the address, show a state, try to open Velloc. |
| `invite.js` | The reader for invite codes. No DOM. |
| `view.js` | What each state shows. |
| `strings.js` | Every text the scripts show, in English and Chinese, how dates and amounts are written, and the addresses of the installers and the download page. |
| `open.js`, `copy.js`, `phone.js` | Opening the `velloc://` link, the clipboard, and telling phones and the systems of computers apart. |
| `_headers` | The response headers, in the format of Cloudflare Pages. |
| `vectors/` | Test vectors for the reader. |

## Running and testing

```
npm ci
npx playwright install
npm test
```

`npm start` serves the page at `http://localhost:4173/s`. The files need no
build step, and any static server that has this directory as its root will do;
one that has no rule for `/s` shows the same page at `/`. The browser offers the hash function the reader uses only on `https` addresses
and on `localhost`.

The vectors are written from the specification by `npm run vectors`. The Velloc
runtime tests its reader with the same file, byte for byte: a change here is
copied there.

## The installers

`CHANNEL` in `strings.js` says whose installers the page offers: `beta` or
`stable`. The page asks for no version: each address always gives the newest
installer. `https://velloc.app/downloads.json` lists what there is for each
system.

## Hosting

Nothing here is deployed by this repository, and no account or address is
configured.

- Deploy this directory as it is, from a checkout without `node_modules`, as
  the root of a host name of its own. There is no build command.
- Do not add a `404.html`. Cloudflare Pages then answers every path that has
  no file, `/s` among them, with `index.html`. Another host needs a rule that
  serves `index.html` at `/s`.
- Serve the host name over `https` only: switch on Always Use HTTPS, and HSTS
  where the domain does not already require it. Over `http` the page cannot
  read an invite, and anyone on the way could replace its scripts and read the
  code. A redirect to `https` keeps the fragment.
- A host that does not read `_headers` has to be given the same headers.

### Settings to switch off

Each of these can change the page or its headers, add requests, or put a
script of the host next to the code. They belong to the Pages project or to
the zone of the host name.

| Setting | What it does otherwise |
| --- | --- |
| Web Analytics, in the Pages project and for the host name (automatic setup is on by default) | Adds an analytics script. |
| Rocket Loader | Replaces the script tags and loads a script of its own. |
| Email Address Obfuscation (on by default) | Rewrites what looks like an address and adds a script. |
| Zaraz, or at least its Auto-inject script | Adds a script. |
| Bot Fight Mode | Adds the JavaScript Detections script, which cannot be switched off on its own while this is on. |
| JavaScript Detections in Super Bot Fight Mode or Bot Management | Adds the same script. |
| Under Attack mode, and challenge rules that match the host name | Show a page of the host's instead of this one. |
| AI Labyrinth | Adds hidden links. |
| Speed Brain (on by default on the Free plan) | Adds a header that makes the browser request a file of the host's. |
| Network Error Logging | Adds headers that make the browser report failed requests to the host. |
| Client-side security (Page Shield) | Can add a report-only policy header that makes the browser send reports. |
| Automatic HTTPS Rewrites, Cloudflare Fonts, Replace insecure JavaScript libraries, Markdown for Agents, Always Online | Rewrite HTML or serve another version of it. |
| Snippets, Workers routes, Transform Rules, Cache Rules and Page Rules for the host name | Can change the body, the headers or the caching. |

A Configuration Rule for the host name that sets Response Body Buffering to
None keeps the platform's features from changing the page in one step. Set it
as well: a setting that is switched on later for the whole zone then does not
reach this page.

After a deploy, load a link with the browser's developer tools open: the only
requests are for the files above, and the HTML is the same, byte for byte, as
`index.html` here.
