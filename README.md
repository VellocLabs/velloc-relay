# velloc-relay

The relay for model sharing in [Velloc](https://github.com/VellocLabs/velloc-runtime).

Model sharing lets a person share spare model quota with people they know.
Their provider credentials never leave their computer: a request from the
other person travels to the sharer's Velloc, which sends it to the provider
and streams the reply back. The two Velloc clients are rarely able to reach
each other directly, so both dial out to this relay and it passes frames
between them.

The relay is deliberately small, and public so that what it can and cannot
see can be checked:

- It has no accounts. Once the connections of a room are gone it keeps nothing
  about it but the hashes of the secrets the sharer has paused, for at most 7
  days after the sharer was last connected, and for at most 10 minutes that a
  sharer which kept reconnecting has to wait.
- It holds no provider credentials and no keys of either client.
- Everything it forwards is encrypted end to end between the two clients. It
  cannot read a request or a reply, and it cannot answer in a client's place.
- It tells a client its own IP address and country if that client asks, and
  never those of the other one.
- It does see both IP addresses, which room a connection belongs to, the
  secrets that let a client into a room, the sharer's public key, a stable
  identifier for each device that connects, and the time and size of every
  frame.

## Contents

| Path | What |
| --- | --- |
| [PROTOCOL.md](PROTOCOL.md) | The relay protocol: routes, messages, limits, close codes. |
| [docs/channel.md](docs/channel.md) | The end-to-end encrypted channel the two clients run over a paired connection. |
| [docs/invite-link.md](docs/invite-link.md) | The invite link, the invite code inside it, and the invite page. |
| [tasks/](tasks/README.md) | The briefs the pieces were built from. |
| `protocol-tests/` | One set of protocol cases that every relay implementation passes. |
| `dev-relay/` | A relay for one machine, in Node. Used for development and tests. |
| `worker/` | The same protocol as a Cloudflare Worker with one Durable Object per room. |
| `share-page/` | The static page an invite link opens. |

## Status

Not released. The protocol may change until the first Velloc version that
uses it ships.

## Licence

Apache-2.0, see [LICENSE](LICENSE).
