# Vectors for invite codes

`invite-codes.json` holds `{ "vectors": [...] }`. Each vector is:

| Field | Meaning |
| --- | --- |
| `name` | what the case is about; unique |
| `text` | the input text |
| `now` | the reading time, Unix seconds |
| `result` | the expected result, one of those in section 2 of [invite-link.md](../../docs/invite-link.md) |
| `expired` | for `ok` only: whether the invite is expired at `now` |
| `fields` | for `ok` only: the body as in section 3, binary values as base64url |

Some texts and names cannot be written as UTF-8 or cannot be seen, so the
file is ASCII with JSON escapes.

The vectors are provisional: they are written from the specification by
`test/write-vectors.mjs`, not copied from the Velloc runtime.
