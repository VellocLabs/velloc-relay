# End-to-end channel, version 2

Once the relay has paired a consumer with a sharer ([PROTOCOL.md](../PROTOCOL.md)),
the two clients run this channel over the paired connection. It gives both
sides proof of who the other is and keeps everything they exchange from the
relay and from anyone on the path. The relay takes no part in it and cannot
turn it off: there is no unencrypted mode.

It uses only what WebCrypto provides: ECDH and ECDSA on P-256, SHA-256,
HMAC-SHA-256, HKDF-SHA-256 and AES-256-GCM.

Every message of this channel is a WebSocket **binary** message whose first
byte is its type. The relay's own text messages never reach the channel: the
code that dials the relay consumes `paired` before the channel starts, and the
channel ignores the heartbeat's answer, the text `pong`, at any time. Every
other text message is an error as stated below. Integers are big-endian. Public keys are uncompressed P-256
points, 65 bytes. Signatures are ECDSA with SHA-256 in the fixed-length form
`r || s`, 64 bytes.

## 1. Keys each side holds

- **Each computer** has one ECDSA signing key, whatever it does here: it proves
  a sharer with it as well as a consumer. The key's SHA-256 is the
  **fingerprint**; that of the sharer is in every invite (`f` in
  [invite-link.md](invite-link.md)). A consumer's public key is given to the
  sharers whose invites it redeems, and to nobody else.
- **Redeem code**: 16 random bytes in the invite (`c`). It shows that the
  consumer holds the invite, during the one connection that redeems it.

Since one key proves a computer in both parts and in other places, a signature
says what it is for. What a computer signs is

```
purpose || 0x0A || hash
```

where `purpose` is the ASCII text `velloc-share-sharer-v2` for the sharer's
signature and `velloc-share-consumer-v2` for the consumer's, and `hash` the 32
bytes named below. A key of a computer signs nothing for this channel that does
not begin like that.

## 2. Handshake

Three messages. Any other first message, a text message, a message of the
wrong length, or a failed check closes the connection with `4410`. The whole
handshake must finish within 10 seconds of the relay's `paired`; both sides
enforce that. A ClientHello whose version the sharer does not speak closes
`4413`.

Which computers take part is not readable on the path: the sharer's key, both
signatures and the consumer's key at a redeem are sealed with keys that come
from the two ephemeral keys and the sharer's fingerprint.

### ClientHello, consumer to sharer

| Bytes | Field |
| --- | --- |
| 1 | type `0x01` |
| 1 | version `0x02` |
| 1 | mode: `0x00` credential, `0x01` redeem |
| 1 | length of `id`, 1 to 32 |
| n | `id`: the credential id (mode 0) or the invite id (mode 1) |
| 65 | the consumer's ephemeral ECDH public key |
| 32 | the consumer's random nonce |

### ServerHello, sharer to consumer

| Bytes | Field |
| --- | --- |
| 1 | type `0x02` |
| 65 | the sharer's ephemeral ECDH public key |
| 32 | the sharer's random nonce |
| 145 | sealed with `K_hs_s2c`: the sharer's public key (65), then its signature over `T1` (64) |

```
label = the 23 ASCII bytes "velloc-share-channel-v2"
open  = the first 98 bytes of ServerHello, which are not sealed
T0    = SHA-256( label || ClientHello || open )
T1    = SHA-256( label || ClientHello || open || the sharer's public key )
```

The consumer opens the sealed part, checks that SHA-256 of the public key
equals the fingerprint it holds for this sharer, then verifies the signature.
It accepts nothing from a sharer that fails any of these, and sends it nothing
more.

### ClientFinish, consumer to sharer

| Bytes | Field |
| --- | --- |
| 1 | type `0x03` |
| 80 or 177 | sealed with `K_hs_c2s`: the proof, 64 bytes in mode 0 and 161 in mode 1 |

```
T2 = SHA-256( label || ClientHello || open || the sharer's public key || the sharer's signature )
T3 = SHA-256( label || T2 || the consumer's public key )
```

- Mode 0: the proof is a signature over `T3` by the consumer's key. The sharer
  takes the public key stored for that credential id, for `T3` and to verify.
- Mode 1: the proof is the consumer's public key (65), then
  `HMAC-SHA-256(key = redeem code, data = T3)` (32), then a signature over `T3`
  by that key (64). The sharer checks **both**, the HMAC with the redeem code
  of that invite id. The first shows that the consumer holds the invite, the
  second that the key it names is its own. A place is given to this key and to
  no other; nothing is said about the invite, its places or anyone in it to a
  consumer that fails either check.

The sharer always answers ServerHello. For an `id` it does not know it then
waits for ClientFinish, or for the handshake limit, and closes `4410`, exactly
as it does for a wrong proof: an unknown id and a wrong proof cannot be told
apart from outside.

Mode 1 is accepted only while the invite is not cancelled and its use-by time
has not passed. Otherwise its `id` is treated as unknown.

The sharer identifies the other side only by the `id` and the key proven here.
Anything the relay says about a connection, such as the knock value in `open`,
is a hint; the sharer applies its own limits to the proven `id`.

### Keys

```
Z        = ECDH( own ephemeral private key, other side's ephemeral public key ), 32 bytes
K_hs_s2c = HKDF-SHA-256( ikm = Z, salt = T0, info = "hs s2c" || fingerprint, 32 bytes )
K_hs_c2s = HKDF-SHA-256( ikm = Z, salt = T0, info = "hs c2s" || fingerprint, 32 bytes )
K_c2s    = HKDF-SHA-256( ikm = Z, salt = T2, info = "c2s", 32 bytes )
K_s2c    = HKDF-SHA-256( ikm = Z, salt = T2, info = "s2c", 32 bytes )
```

`fingerprint` is the sharer's, 32 bytes. Each is an AES-256-GCM key for one
direction. The two `hs` keys seal one message each, with a nonce of 12 zero
bytes and `label` as additional data. The ephemeral private keys are discarded
once the keys are derived.

The fingerprint is in the first two so that someone who dials a sharer's room
without an invite, the relay included, does not learn whose room it is: they
have an ephemeral key of their own and so `Z`, and still cannot open the sealed
part. Who already knows a public key can test whether it is the one.

## 3. Records

After the handshake every message is a record:

| Bytes | Field |
| --- | --- |
| 1 | type `0x10` |
| n | AES-256-GCM ciphertext with its 16-byte tag |

- The nonce is 12 bytes: 4 zero bytes, then the record's sequence number as 8
  bytes. Each direction counts its own records from 0.
- The additional data is `label`.
- A record that does not decrypt closes the connection with `4411`. There is
  no sequence number on the wire: a missing, repeated or reordered record
  fails to decrypt.

The plaintext is one flags byte followed by the data:

| Bit | Meaning |
| --- | --- |
| `0x01` | the data is compressed (raw DEFLATE) |
| `0x02` | the data is binary; otherwise it is UTF-8 text |
| `0x04` | final record: the sender will send nothing more |
| others | must be 0, else close `4411` |

The consumer may send its first record right after ClientFinish. The sharer
sends none before it has verified ClientFinish.

- A record's plaintext is at most 16 MiB. A sender splits larger data across
  records at a higher layer; a larger record closes `4411`.
- After the handshake, a text message or a binary message of another type
  closes `4411`.
- The final record carries the closing side's reason as its data (it may be
  empty). A connection that ends without one was **cut off**, whatever close
  code arrives, and the channel reports it to its caller as cut off: the relay
  can drop the last records of a stream and close cleanly, and only the final
  record shows that the stream was complete.

## 4. Compression

- A sender compresses the data of a record when it is longer than a threshold
  (default 1024 bytes) and the compressed form is shorter. Handshake messages
  are never compressed.
- A receiver inflates with a limit on the output it will accept, given by its
  caller for that direction. It counts while inflating and stops as soon as
  the limit is passed, closing with `4412`. Data that fails to inflate closes
  `4411`.
- Compressing is asynchronous. A record's sequence number is assigned only
  when its bytes are ready to encrypt, and records leave in the order their
  sends were called: a small record never overtakes a large one still being
  compressed.

## 5. Sending and closing

- Sends are queued and processed one at a time. Bytes that are queued count
  toward the amount the channel reports as buffered.
- Closing waits for records already queued to be sent, sends a final record,
  then closes the connection underneath with the caller's code. The relay
  passes on only `1000` and `4410` to `4499`; any other code reaches the other
  client as `1000`.
- After any close no further record is sent or delivered.

## 6. Close codes

| Code | Meaning |
| --- | --- |
| `4410` | handshake failed |
| `4411` | a record could not be decrypted or decoded |
| `4412` | inflated data passed the receiver's limit |
| `4413` | the sharer does not speak the ClientHello's version |

These reach the other client through the relay, which neither side trusts. A
code tells a client how to word a failure and when to retry. It is never
proof: a client does not conclude from a code that its access was removed,
and deletes nothing because of one.

## 7. What the relay and the path can still see

- Both IP addresses, the room, the host token and the knock value.
- Of the handshake: the version, the mode, the ephemeral keys and nonces, and
  the credential or invite id. The id is the same on every connection of one
  place, so the relay can tell that place's connections apart from others' and
  link them over time. It does not see either computer's key, a signature, or
  that two places belong to one computer.
- The time and length of every record. A record is as long as its plaintext
  after compression plus 17 bytes.

It cannot read a record, change one unnoticed, or complete a handshake as
either side.

What the other side can see: a sharer knows the public key of everyone who
joined, and that key is the same at every sharer. Two sharers who compare can
tell that it is one computer. An invite holds the fingerprint of the sharer's key,
which is also the key that computer joins others with: whoever has the link and
shares with that person too can match the two.
