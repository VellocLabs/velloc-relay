# Invite link, version 1

A sharer invites a person by sending one link. This document fixes the link,
the invite code inside it, and the page the link opens. Velloc and the page
read the code with the same rules and pass the same test vectors
(`share-page/vectors/`, a copy of the ones in the Velloc runtime).

## 1. The link

```
https://share.velloc.app/s#vshare1.<code>
```

- Everything that differs between invites sits after `#`. A browser does not
  send that part to any server, and a program that fetches a link to build a
  preview does not receive it. The path is the same for every invite.
- `vshare1.` is the format version. A reader that finds `vshare` followed by
  another number reports "made by a newer version" and stops.

The page hands the invite to Velloc with the product's own scheme:

```
velloc://share/#vshare1.<code>
```

The code is after `#` here as well. A Velloc that predates invite links opens
the rest of a `velloc:` link as a web address; with the code after `#`,
nothing of it leaves the machine.

## 2. The code

```
<code> = base64url( body || check ) "0"
```

- `body` is a UTF-8 JSON object (section 3), written without insignificant
  whitespace.
- `check` is the first 4 bytes of `SHA-256(body)`.
- base64url is RFC 4648 section 5 without padding.
- The final character `0` is fixed. It makes every code end in a digit, so a
  chat program that drops trailing punctuation cannot shorten one unnoticed.

Reading a code:

1. Find `vshare1.` in the text. The code is the longest run of
   `A-Z a-z 0-9 - _` that follows it. Text before the prefix and after the run
   is ignored, so a whole chat message can be pasted.
2. The run must end in `0`; remove it. Decode the rest as base64url.
3. Split off the last 4 bytes and compare them with the hash of the rest.
4. Parse the rest as JSON and check it against section 3.

Results, exactly one of:

| Result | When |
| --- | --- |
| `ok` | all four steps pass |
| `notAnInvite` | no `vshare` prefix in the text |
| `newerVersion` | the prefix is `vshare` with a number other than `1` |
| `incomplete` | step 2 or 3 fails: missing final `0`, bad base64url, too short, check differs |
| `invalid` | step 4 fails: not JSON, a field missing, mistyped, out of range, or unknown |

A code longer than 4096 characters is `invalid` without being decoded.

## 3. The body

Every field is required. An object with any other field is `invalid`. Binary
values are base64url without padding.

| Field | Type | Meaning |
| --- | --- | --- |
| `r` | string, 32 bytes | the room: SHA-256 of the sharer's host token |
| `i` | string, 16 bytes | invite id |
| `k` | string, 16 bytes | the invite's knock value for the relay |
| `f` | string, 32 bytes | SHA-256 of the sharer's long-term public key (P-256, uncompressed, 65 bytes) |
| `c` | string, 16 bytes | redeem code |
| `s` | object | the preview snapshot, below |

The snapshot is what a reader can show without any network access. It holds
nothing secret and is not trusted: it is what the sharer's Velloc said when it
made the invite, and Velloc checks the real values when the invite is redeemed.

| Field | Type | Meaning |
| --- | --- | --- |
| `n` | string, 1 to 40 characters | the sharer's display name |
| `m` | array of 0 to 8 strings, each 1 to 80 characters | display names of the first shared models |
| `mc` | integer, 0 to 1000, not below the length of `m` | how many models are shared in all |
| `a` | integer, 0 to 100000000 | daily allowance per person, in hundredths of a US cent |
| `e` | integer | when sharing ends, Unix seconds; `0` means no end date |
| `u` | integer | the invite must be used by this time, Unix seconds |
| `p` | integer, 1 to 8 | places: how many people can use this invite |
| `ap` | boolean | whether the sharer approves each person after they join |

Strings are plain text. A reader never treats them as markup, and rejects one
that contains a control character (U+0000 to U+001F, U+007F).

An invite is **expired** when the reader's clock is past `u`. That is decided
offline and is not a parse result: the code is `ok`, and the reader says it
can no longer be used.

## 4. The page

One static page, served at the link's path. No server logic.

### What it does

On load, with script:

1. Read the fragment and parse the code (section 2).
2. Remove the fragment from the address bar (`history.replaceState`), keeping
   the code in memory for the buttons. This lowers the chance of the code
   staying in browser history; it does not guarantee it.
3. If the code is `ok`, not expired, and the device is not a phone or tablet:
   try once to open `velloc://share/#vshare1.<code>`. Once per page load, not
   again when the page is restored or navigated back to.
4. Show the page for the state (below). Everything is shown at once: a web
   page cannot know whether Velloc is installed, so there is no "installed"
   branch and no "opening…" screen.

### States

| State | Shown |
| --- | --- |
| normal | Who is sharing and what (names, model count, allowance, use-by date, places), an **Open in Velloc** button, how to get Velloc and that the beta version is needed, a **Copy link** button with one line on where to paste it in Velloc, and a line for when nothing happens: open this page in a regular browser. |
| unreadable | The link is not a complete invite; ask the sender for it again. No open attempt, no buttons that act on a code. This covers `notAnInvite`, `incomplete` and `invalid`, and a missing fragment. |
| newer version | This invite was made by a newer Velloc; update Velloc. **Copy link** stays. |
| expired | Who it was from, and that it can no longer be used; ask them for a new one. No open attempt, no **Open in Velloc**. |
| phone | The normal content without the open attempt and without **Open in Velloc**: Velloc runs on a computer, so open this link there. **Copy link** stays. |

The page cannot know whether the places are used up or the invite was
cancelled, and says nothing about either.

### Rules

- Names from the code are inserted as text nodes only, never as HTML.
- **Copy link** copies the full `https://` link from memory.
- No third-party resource of any kind: no analytics, fonts, images, styles or
  scripts from another origin. All script and style are files of the page's
  own origin; no inline script.
- No service worker, no storage (cookies, `localStorage`, IndexedDB), and no
  request that carries the code. The code exists only in the fragment and in
  the page's memory.
- Response headers on every response:
  - `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  - `Referrer-Policy: no-referrer`
  - `X-Content-Type-Options: nosniff`
  - `Cache-Control: no-store` for the HTML
- Whatever the host can add to a page by itself (analytics beacons, script
  rewriting, address obfuscation) is switched off in the host's settings.
- Accessible by keyboard and screen reader: real buttons and links in reading
  order, the result of **Copy link** announced in a status region, text
  contrast at WCAG AA, readable at 320 CSS pixels wide.
- English only in version 1.
