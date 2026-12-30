// The limits of PROTOCOL.md section 7 with their defaults. Times are in
// milliseconds and sizes in bytes.
export const DEFAULT_LIMITS = Object.freeze({
  controlDials: 20,
  controlWindowMs: 10 * 60_000,
  legsPerRoom: 50,
  legsPerKnock: 2,
  admissionsPerKnock: 10,
  admissionWindowMs: 60_000,
  knocksPerRoom: 64,
  pendingConsumersPerRoom: 64,
  pendingHostsPerRoom: 64,
  messagesPerSecond: 200,
  messageBurst: 1_000,
  firstMessageMs: 5_000,
  claimMs: 10_000,
  pausedKeepMs: 7 * 24 * 60 * 60 * 1000,
  forwardedMessageBytes: 32 * 1024 * 1024,
  relayMessageBytes: 16 * 1024,
});

// Returns the defaults overridden by `given`. Throws on a name that is not a
// limit and on a value that is not a positive integer.
export function resolveLimits(given = {}) {
  const limits = { ...DEFAULT_LIMITS };
  for (const [name, value] of Object.entries(given)) {
    if (!Object.hasOwn(DEFAULT_LIMITS, name)) {
      throw new TypeError(`unknown limit: ${name}`);
    }
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(`limit ${name} must be a positive integer`);
    }
    limits[name] = value;
  }
  return Object.freeze(limits);
}
