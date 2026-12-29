// Every text the scripts show. A text that holds a name or a link is a
// function that takes the element for it and returns the pieces in order.

/** The newest beta installer: shared models are offered on the beta channel only. */
export const INSTALLER_URL = 'https://velloc.app/client-download/VellocSetup-beta.exe';
/** Every version, for every system. */
export const DOWNLOADS_URL = 'https://velloc.app/download/';

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const time = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

const ASKS = {
  system: 'your operating system',
  device: 'a code for your computer',
  country: 'your country',
  ip: 'your IP address',
};

export const strings = {
  inviteTitle: (sharer) => [sharer, ' is sharing AI models with you'],
  unchecked: 'This is what the invite says about itself. It has not been checked.',

  models: 'Models',
  modelCount: (count) => (count === 1 ? '1 model' : `${count} models`),
  moreModels: (count) => `and ${count} more`,
  allowance: 'Daily allowance',
  /** @param {number} amount hundredths of a US cent */
  allowanceValue: (amount) => `${dollars.format(amount / 10_000)} for each person`,
  useBy: 'Use by',
  /** @param {number} seconds Unix seconds */
  useByValue: (seconds) => time.format(new Date(seconds * 1000)),
  places: 'Places',
  placesValue: (count) => (count === 1 ? '1 person can use this invite' : `${count} people can use this invite`),
  asks: 'To join, you share',
  /** @param {('system' | 'device' | 'country' | 'ip')[]} asks */
  asksValue: (asks) => asks.map((ask) => ASKS[ask]).join(', '),

  open: 'Open in Velloc',
  nothingHappens:
    'Nothing happens? This button needs Velloc 1.155.3.76 or newer and a regular browser. In an older Velloc, copy the link and paste it.',
  noVelloc: "Don't have Velloc yet?",
  installer: 'Download Velloc Beta for Windows',
  downloads: 'Other versions and systems (opens in a new tab)',
  phone: 'Velloc runs on a computer. Open this link there.',

  copy: 'Copy link',
  copyHint: 'In Velloc, paste it where you are asked for an invite link.',
  copied: 'Link copied.',
  copyFailed: 'The link could not be copied. Copy it from the message instead.',

  unreadableTitle: 'This link is not a complete invite',
  unreadable: 'Ask the person who sent it to send it again.',
  noCodeTitle: 'There is no invite on this page',
  noCode: 'Open the link from the message again.',
  newerVersionTitle: 'This invite was made by a newer Velloc',
  newerVersion: 'Update Velloc to use it.',
  expiredTitle: (sharer) => ['The invite from ', sharer, ' can no longer be used'],
  expired: 'Ask them for a new one.',
};
