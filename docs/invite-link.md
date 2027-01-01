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

**Receiving a link only shows the invite.** Any web page can make a browser
offer to open a `velloc://share/` link with a code of its own choosing. So a
Velloc that receives one does nothing but display it: it makes no key, opens
no connection and redeems nothing. Redeeming always needs an explicit action
in Velloc, on a screen that shows the snapshot as what the invite says about
itself and states that the person sharing can read what is sent through them.

An invite names no relay. The relay's address is fixed in the client, and an
invite works only on the relay its Velloc was built for.

## 2. The code

```
<code> = base64url( body || check ) "0"
```

- `body` is a UTF-8 JSON object (section 3) in one exact form: no byte order
  mark, no whitespace outside strings, keys in the order of the tables in
  section 3 and each once, integers as decimal digits only (no sign, no
  fraction, no exponent, no leading zero), strings with only the escapes JSON
  requires.
- `check` is the first 4 bytes of `SHA-256(body)`.
- base64url is RFC 4648 section 5 without padding.
- The final character `0` is fixed. It makes every code end in a digit, so a
  chat program that drops trailing punctuation cannot shorten one unnoticed.

Reading a code:

1. Find the prefix: the first match of `vshare([0-9]+)\.`, case-sensitive. The
   version is 1 only when the digits are exactly `1`; `01`, `0` and `10` are
   other versions. The
   code is the longest run of `A-Z a-z 0-9 - _` that follows it. Text before
   the prefix and after the run is ignored, so a whole chat message can be
   pasted.
2. If the run does not end in `0`, drop any trailing `-` and `_` (a link
   wrapped in underscores or followed by a dash). It must now end in `0`;
   remove that. Decode the rest as base64url in canonical form (unused
   trailing bits zero).
3. Split off the last 4 bytes and compare them with the hash of the rest.
4. Parse the rest as JSON and check it against section 3. Then write the
   parsed value back out in the exact form above: if the bytes differ from
   `body`, the code is `invalid`. Two readers therefore never disagree about
   what a code says.

When a text holds several prefixes, the first one that reads `ok` is used;
if none does, the result is that of the first.

Results, exactly one of:

| Result | When |
| --- | --- |
| `ok` | all four steps pass |
| `notAnInvite` | no `vshare` prefix in the text |
| `newerVersion` | the prefix is `vshare` with a number other than `1` |
| `incomplete` | step 2 or 3 fails: missing final `0`, bad base64url, too short, check differs |
| `invalid` | step 4 fails: not JSON, a field missing, mistyped, out of range, or unknown, or not in the exact form |

A run longer than 4096 characters, measured as found and before anything is
dropped from its end, is `invalid` without being decoded. Reading takes the
current time in Unix seconds.

## 3. The body

Every field is required. An object with any other field is `invalid`. Binary
values are base64url without padding, in canonical form, of exactly the
length given (16 bytes is 22 characters, 32 bytes is 43).

| Field | Type | Meaning |
| --- | --- | --- |
| `r` | string, 32 bytes | the room: SHA-256 of the sharer's host token (written as 64 lowercase hexadecimal characters in a relay route) |
| `i` | string, 16 bytes | invite id |
| `k` | string, 16 bytes | the invite's knock value for the relay |
| `f` | string, 32 bytes | SHA-256 of the sharer's public key (P-256, uncompressed, 65 bytes) |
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
| `a` | integer, 0 to 100000000 | daily allowance per person, or with `b` a budget for each, in hundredths of a US cent |
| `u` | integer, 1 to 2^40 | the invite must be used by this time, Unix seconds |
| `e` | integer, `0` or `u` to 2^40 | when sharing ends, Unix seconds; `0` means no end date |
| `p` | integer, 1 to 8 | places: how many people can use this invite |
| `ap` | boolean | whether the sharer approves each person after they join |
| `w` | array of 1 to 4 strings, optional | what the sharer asks each person for: some of `system`, `device`, `country`, `ip`, in this order and once each. Left out when they ask for nothing |
| `b` | `true`, optional | `a` is a budget: it does not start again each day, and lasts until it is used up. Left out for a daily allowance |

Strings are plain text and a reader never treats them as markup. Lengths
count Unicode code points; no normalisation is applied. A string is rejected
if it contains an unpaired surrogate, a control character (U+0000 to U+001F,
U+007F to U+009F), a line or paragraph separator (U+2028, U+2029), or a
character that changes text direction (U+061C, U+200E, U+200F, U+202A to
U+202E, U+2066 to U+2069): a name must not be able to rearrange the line it is
shown in. It is also rejected unless at least one of its characters is neither
white space nor invisible (the Unicode properties `White_Space` and
`Default_Ignorable_Code_Point`, and U+2800, the blank Braille pattern): a name must not look like no name. A reader shows each name in its own direction-isolated element.

An invite is **expired** when the reader's clock is past `u`, or `e` is not
`0` and the clock is past `e`. That is decided offline and is not a parse
result: the code is `ok`, and the reader says it can no longer be used.

## 4. The page

One static page, served at the link's path. No server logic.

### What it does

On load, with script:

1. Read the fragment and parse the code (section 2).
2. Remove the fragment from the address bar (`history.replaceState`), keeping
   the code in memory for the buttons and in the state of this history entry.
   A page that is loaded without a fragment reads it from there, so a reload,
   or coming back, shows the invite again. The address in the browser's
   history holds no code; a browser that restores its tabs may keep the state
   on disk as long as the tab.
3. Show the page for the state (below). Everything is shown at once: a web
   page cannot know whether Velloc is installed, so there is no "installed"
   branch and no "opening…" screen. The states are tried in this order: no
   code, the result of reading, expired, phone.
4. If the code is `ok`, not expired, and the device is not a phone: try once
   to open `velloc://share/#vshare1.<code>`, after the page is shown, so a
   browser's question never covers an empty page. The attempt is a top-level
   navigation (`location.assign`) inside `try`/`catch`; the page says nothing
   about a failure, though a browser may show a message of its own. Once per
   arrival of a link, not again when the page is reloaded, restored or navigated
   back to: there the button opens it. In a
   tab that is not visible the attempt waits until it is.

`<code>` in the opened link is the code as section 2 reads it, without what
was dropped from its end or stands around it.

A link pasted into the address bar of a tab that already shows the page
changes only the fragment, and the browser does not load the page. The page
then loads itself again, so the new link is handled from step 1.

A device counts as a **phone** when `navigator.userAgentData.mobile` is true,
or the user agent matches `Android|iPhone|iPad|iPod|Mobile`, or the platform
is a Mac with more than one touch point, or Linux on an ARM processor with a
touch screen (tablets that present themselves as a desktop). When in doubt it is a phone: no open attempt.

### States

Every state begins with the mark and the name of the product.

| State | Shown |
| --- | --- |
| normal | Who is sharing and what the invite is for; in a box, the models, the daily allowance (with `b`, the budget), the day to accept by, and what the sharer asks each person for if `w` is there. Then two ways side by side. For those who have Velloc: an **Open in Velloc Code** button; a click says that the browser was asked. For those who are new: what Velloc is, one download for the system of this computer, two steps, and a link to the download page. Below, folded, **Invite didn't appear in Velloc Code?**: choose **Open in Velloc Code** after installing, open the link in a regular browser, update Velloc, or use the **Copy invite** button there and start Velloc again. (The page's address no longer holds the code, so "open this page in a browser" would open it without one.) |
| incomplete | The link is not a complete invite; ask the sender for the whole link. What Velloc is and where to get it. No open attempt, no buttons that act on a code. This covers `notAnInvite`, `incomplete`, `invalid`, and a page that was loaded without a fragment and whose history entry holds none (the bare address). |
| newer version | This invite was made by a newer Velloc; update Velloc. **Copy invite** stays, because the address no longer holds the code. |
| expired | Who it was from, the day it had to be accepted by, and to ask them for a new one. What Velloc is and where to get it. No open attempt, no buttons that act on a code. |
| phone | Who is sharing and what, as in the normal state. Velloc runs on a computer, so open this link there, with **Copy invite** to send it to oneself. No open attempt, no **Open in Velloc Code**, no download. |

The download is chosen by the user agent: Windows, or Ubuntu for any Linux.
On a Mac or another system the page says instead that Velloc is not available
for it. The number of places is not shown: it is of no use to the reader.

The page cannot know whether the places are used up or the invite was
cancelled, and says nothing about either.

When the scripts do not run, or not to the end, the page says only that it
needs JavaScript and a current browser, and to open the link from the message
again. The hash in section 2 is available to a page only over `https`.

### Rules

- Names from the code are inserted as text nodes only, never as HTML, each in
  its own direction-isolated element.
- Where the page shows what an invite offers, it says that this comes from the
  invite, that the sender typed the name, and to accept invites only from
  people one knows.
- **Copy invite** copies the full `https://` link from memory: the address the
  page was loaded with, unchanged.
- A click on the download copies the same link, and the page then says so:
  Velloc looks for an invite on the clipboard when it starts. When the copy
  fails, the page says that instead. The download starts when the copy is done,
  or after a second without an answer. Nothing is copied without a click.
- The link to the download page opens in a new tab, so the invite stays on
  screen. The installer's address answers with a file, which leaves the page
  where it is.
- No third-party resource of any kind: no analytics, fonts, images, styles or
  scripts from another origin. All script and style are files of the page's
  own origin; no inline script.
- No service worker, no storage (cookies, `localStorage`, IndexedDB), and no
  request that carries the code. The code exists only in the fragment, in the
  page's memory and in the state of the tab's history entry.
- Response headers on every response:
  - `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  - `Referrer-Policy: no-referrer`
  - `X-Content-Type-Options: nosniff`
  - `Cache-Control: no-store, no-transform` for the HTML; a deployment may send
    it with every response. `no-transform` keeps a host from adding to the page
- Whatever the host can add to a page by itself (analytics beacons, script
  rewriting, address obfuscation) is switched off in the host's settings.
- Accessible by keyboard and screen reader: real buttons and links in reading
  order, the result of each action announced in one status region, buttons at
  least 44 CSS pixels high, text contrast at WCAG AA, readable at 320 CSS
  pixels wide, light and dark as the system is set.
- In English or Chinese: the first of the browser's languages that is one of
  them, else English. Dates and amounts follow the same choice.
