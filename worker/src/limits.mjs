// The settings of the Worker: one environment variable each. They are the
// limits of PROTOCOL.md section 7 with the defaults of that section, and some
// limits of the Worker's own. Times are in milliseconds and sizes in bytes.

// name of the limit -> [environment variable, default]
const SETTINGS = Object.freeze({
  controlDials: ['CONTROL_DIALS', 20],
  controlWindowMs: ['CONTROL_WINDOW_MS', 600_000],
  legsPerRoom: ['LEGS_PER_ROOM', 50],
  legsPerKnock: ['LEGS_PER_KNOCK', 2],
  admissionsPerKnock: ['ADMISSIONS_PER_KNOCK', 10],
  admissionWindowMs: ['ADMISSION_WINDOW_MS', 60_000],
  knocksPerRoom: ['KNOCKS_PER_ROOM', 64],
  pendingConsumersPerRoom: ['PENDING_CONSUMERS_PER_ROOM', 64],
  pendingHostsPerRoom: ['PENDING_HOSTS_PER_ROOM', 64],
  messagesPerSecond: ['MESSAGES_PER_SECOND', 200],
  messageBurst: ['MESSAGE_BURST', 1_000],
  firstMessageMs: ['FIRST_MESSAGE_MS', 5_000],
  claimMs: ['CLAIM_MS', 10_000],
  pausedKeepMs: ['PAUSED_KEEP_MS', 7 * 24 * 60 * 60 * 1000],
  forwardedMessageBytes: ['FORWARDED_MESSAGE_BYTES', 32 * 1024 * 1024],
  relayMessageBytes: ['RELAY_MESSAGE_BYTES', 16 * 1024],
  // Not in PROTOCOL.md: how much may wait to be sent to one side of a pair
  // before a further message for it ends the pair.
  backlogBytes: ['BACKLOG_BYTES', 32 * 1024 * 1024],
  // Not in PROTOCOL.md: how much may wait to be sent in the whole room before
  // no further consumer is admitted.
  roomBacklogBytes: ['ROOM_BACKLOG_BYTES', 64 * 1024 * 1024],
  // Not in PROTOCOL.md: the connections, closed ones that the client has not
  // let go of included, at which the room is reset.
  connectionsPerRoom: ['CONNECTIONS_PER_ROOM', 10_000],
  // How long a control connection and a paired one that have sent heartbeats
  // may then send nothing before the next dial to the room closes them.
  controlSilentMs: ['CONTROL_SILENT_MS', 180_000],
  pairedSilentMs: ['PAIRED_SILENT_MS', 25 * 60_000],
  // The dials one address may make at once and per minute: leg connections,
  // and control and consumer connections, each kind to one room and to all.
  legDials: ['LEG_DIALS', 1_000],
  legDialsPerMinute: ['LEG_DIALS_PER_MINUTE', 120],
  roomDials: ['ROOM_DIALS', 200],
  roomDialsPerMinute: ['ROOM_DIALS_PER_MINUTE', 20],
  addressDials: ['ADDRESS_DIALS', 1_000],
  addressDialsPerMinute: ['ADDRESS_DIALS_PER_MINUTE', 30],
});

// The largest WebSocket message the platform delivers to a Durable Object.
export const PLATFORM_MESSAGE_BYTES = 32 * 1024 * 1024;

// The largest attachment the platform keeps for a WebSocket.
export const ATTACHMENT_BYTES = 16_384;

// What the attachment of a control connection takes besides its list of
// knock value hashes and their admission times, rounded up.
const CONTROL_ATTACHMENT_OVERHEAD = 256;

// The bytes the attachment of a control connection takes when the list of
// knock values is full: per value its hash and one time for each admission
// the window allows.
export function controlAttachmentBytes({ knocksPerRoom, admissionsPerKnock }) {
  return knocksPerRoom * (32 + 8 * admissionsPerKnock) + CONTROL_ATTACHMENT_OVERHEAD;
}

// The name of the environment variable that sets `limit`.
export function settingName(limit) {
  return SETTINGS[limit][0];
}

// Reads the limits from the Worker's environment. A variable that is not set
// keeps its default. Throws an Error that names the variable if a value is
// not a positive integer (a number, or its decimal text), if a size is over
// what the platform delivers, or if a full list of knock values would not
// fit the attachment of the control connection.
export function limitsFrom(env) {
  const limits = {};
  for (const [limit, [variable, fallback]] of Object.entries(SETTINGS)) {
    const given = env[variable];
    if (given === undefined || given === '') {
      limits[limit] = fallback;
      continue;
    }
    const value = typeof given === 'string' && /^[0-9]+$/.test(given) ? Number(given) : given;
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`${variable} must be a positive integer`);
    }
    limits[limit] = value;
  }
  for (const limit of ['forwardedMessageBytes', 'relayMessageBytes']) {
    if (limits[limit] > PLATFORM_MESSAGE_BYTES) {
      throw new Error(`${settingName(limit)} must be at most ${PLATFORM_MESSAGE_BYTES}, the largest message the platform delivers`);
    }
  }
  if (controlAttachmentBytes(limits) > ATTACHMENT_BYTES) {
    throw new Error(
      `${settingName('knocksPerRoom')} and ${settingName('admissionsPerKnock')} are too large together: ` +
        `the list of knock values and their admission times must fit a WebSocket attachment of ${ATTACHMENT_BYTES} bytes`,
    );
  }
  return Object.freeze(limits);
}
