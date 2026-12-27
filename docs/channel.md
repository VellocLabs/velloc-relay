# End-to-end channel, version 1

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

- **Sharer**: a long-term ECDSA signing key. Its public key's SHA-256 is the
  fingerprint in every invite (`f` in [invite-link.md](invite-link.md)).
- **Consumer**: a device ECDSA signing key, made on that device when it
  redeems an invite. Only the public key is ever given to the sharer.
- **Redeem code**: 16 random bytes in the invite (`c`). It stands in for the
  device key during the one connection that redeems the invite.

## 2. Handshake

Three messages. Any other first message, a text message, a message of the
wrong length, or a failed check closes the connection with `4410`. The whole
handshake must finish within 10 seconds of the relay's `paired`; both sides
enforce that. A ClientHello whose version the sharer does not speak closes
`4413`.

### ClientHello, consumer to sharer

| Bytes | Field |
| --- | --- |
| 1 | type `0x01` |
| 1 | version `0x01` |
| 1 | mode: `0x00` credential, `0x01` redeem |
| 1 | length of `id`, 1 to 32 |
| n | `id`: the credential id (mode 0) or the invite id (mode 1) |
| 65 | the consumer's ephemeral ECDH public key |
| 32 | the consumer's random nonce |
| 2 | length of the attestation, must be `0` in version 1 |

### ServerHello, sharer to consumer

| Bytes | Field |
| --- | --- |
| 1 | type `0x02` |
| 65 | the sharer's long-term public key |
| 65 | the sharer's ephemeral ECDH public key |
| 32 | the sharer's random nonce |
| 64 | signature by the sharer's long-term key over `T1` |

```
label = the 23 ASCII bytes "velloc-share-channel-v1"
T1    = SHA-256( label || ClientHello || ServerHello without its signature )
```

The consumer checks that SHA-256 of the long-term public key equals the
fingerprint it holds for this sharer, then verifies the signature. It accepts
nothing from a sharer that fails either check.

### ClientFinish, consumer to sharer

| Bytes | Field |
| --- | --- |
| 1 | type `0x03` |
| 64 or 32 | proof over `T2` |

```
T2 = SHA-256( label || ClientHello || ServerHello )
```

- Mode 0: the proof is a signature by the consumer's device key, 64 bytes. The
  sharer verifies it with the public key stored for that credential id.
- Mode 1: the proof is `HMAC-SHA-256(key = redeem code, data = T2)`, 32 bytes.
  The sharer verifies it with the redeem code of that invite id.

The sharer always answers ServerHello. For an `id` it does not know it then
waits for ClientFinish, or for the handshake limit, and closes `4410`, exactly
as it does for a wrong proof: an unknown id and a wrong proof cannot be told
apart from outside.

Mode 1 is accepted only while the invite is not cancelled, has a free place
and its use-by time has not passed. Otherwise its `id` is treated as unknown.

The sharer identifies the other side only by the `id` proven here. Anything
the relay says about a connection, such as the knock value in `open`, is a
hint; the sharer applies its own limits to the proven `id`.

### Keys

```
Z     = ECDH( own ephemeral private key, other side's ephemeral public key ), 32 bytes
K_c2s = HKDF-SHA-256( ikm = Z, salt = T2, info = "c2s", 32 bytes )
K_s2c = HKDF-SHA-256( ikm = Z, salt = T2, info = "s2c", 32 bytes )
```

Each is an AES-256-GCM key for one direction. The ephemeral private keys are
discarded once the keys are derived.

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
- The handshake, which is not encrypted: the sharer's long-term public key,
  the mode, and the credential or invite id. The id is the same on every
  connection of one device, so the relay can tell that device's connections
  apart from others' and link them over time.
- The time and length of every record. A record is as long as its plaintext
  after compression plus 17 bytes.

It cannot read a record, change one unnoticed, or complete a handshake as
either side.
