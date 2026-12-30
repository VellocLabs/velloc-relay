// What a copy of the Worker decides without reaching a room: how many dials
// one address may make. It is kept in the memory of that copy only. The
// platform runs many copies, so these limits are looser than their numbers.
//
// Addresses are used as keys in that memory. One that has not dialled for an
// hour is forgotten at the next dial. They are never logged, stored or passed
// on.

// The most entries a list holds. Past it the one used longest ago goes.
const MOST_ENTRIES = 20_000;

// With the default limits an allowance is full again well before this.
const FORGET_MS = 60 * 60_000;

// The part of an address that stands for one place: an IPv4 address whole,
// and the first 64 bits of an IPv6 address, all of which one line is given.
export function placeOf(address) {
  if (!address.includes(':')) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  const [head, tail] = address.toLowerCase().split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(':').length : 0;
    while (groups.length + after < 8) groups.push('0');
  }
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':');
}

// Allowances by key: `most` at once, given back at `perMinute`.
export class Allowances {
  #left = new Map();

  // Takes one from the allowance of `key`. Returns whether there was one.
  take(key, most, perMinute, now) {
    const left = this.#leftOf(key, most, perMinute, now);
    this.#left.delete(key);
    this.#left.set(key, { left: left < 1 ? left : left - 1, at: now });
    // The entries are in the order of their last use.
    for (const [oldest, { at }] of this.#left) {
      if (this.#left.size <= MOST_ENTRIES && now - at < FORGET_MS) break;
      this.#left.delete(oldest);
    }
    return left >= 1;
  }

  // Whether `take` would find one, without taking it.
  has(key, most, perMinute, now) {
    return this.#leftOf(key, most, perMinute, now) >= 1;
  }

  get size() {
    return this.#left.size;
  }

  #leftOf(key, most, perMinute, now) {
    const was = this.#left.get(key);
    return was ? Math.min(most, was.left + (Math.max(0, now - was.at) / 60_000) * perMinute) : most;
  }
}

export class Door {
  // By kind and place, and by kind, place and room. Apart, so that dials to
  // ever new rooms push no address out of the first.
  #addresses = new Allowances();
  #rooms = new Allowances();

  // Whether a dial on `route` from `address` may go on. Control, leg and
  // consumer dials are counted apart, so that consumers cannot use up what a
  // sharer behind the same address needs. Every consumer a room admits has the
  // sharer dial a leg, so legs have a wider limit and none for one room. A
  // request without an address is not counted.
  admits({ room, role }, address, limits, now) {
    if (!address) return true;
    const place = `${role} ${placeOf(address)}`;
    if (role === 'host') return this.#addresses.take(place, limits.legDials, limits.legDialsPerMinute, now);
    const ofAddress = [place, limits.addressDials, limits.addressDialsPerMinute, now];
    // One room's dials past its limit do not count toward the address, so
    // they do not keep others behind it out.
    return (
      this.#addresses.has(...ofAddress) &&
      this.#rooms.take(`${place} ${room}`, limits.roomDials, limits.roomDialsPerMinute, now) &&
      this.#addresses.take(...ofAddress)
    );
  }
}
