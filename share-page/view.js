// Builds what the page shows for each state (docs/invite-link.md section 4).
// Everything from an invite becomes a text node, a name in its own `bdi`.

import { DOWNLOADS_URL, formatAmount, formatDay, installers, strings } from './strings.js';

/**
 * @typedef {object} Actions
 * @property {() => void} open opens the invite in Velloc
 * @property {() => Promise<boolean>} copy copies the link; whether it worked
 */

/** No code, or one that cannot be read. @returns {Element[]} */
export function incomplete() {
  return [element('h1', strings.incompleteTitle), element('p', strings.incomplete), about()];
}

/** @param {Pick<Actions, 'copy'>} actions @returns {Element[]} */
export function newerVersion(actions) {
  const status = statusLine();
  return [
    element('h1', strings.newerVersionTitle),
    element('p', strings.newerVersion),
    copyButton(actions, status),
    status.region,
  ];
}

/** @param {object} snapshot @returns {Element[]} */
export function expired(snapshot) {
  return [
    element('h1', ...strings.expiredTitle(name(snapshot.n))),
    element('p', ...strings.expired(name(snapshot.n), formatDay(snapshot.u))),
    about(),
  ];
}

/** @param {object} snapshot @param {Pick<Actions, 'copy'>} actions @returns {Element[]} */
export function phone(snapshot, actions) {
  const status = statusLine();
  const copy = copyButton(actions, status);
  copy.classList.add('primary');
  return [
    ...details(snapshot),
    box('section', 'box', element('h2', strings.phoneTitle), note(strings.phone), copy),
    status.region,
    iconNote('shield', strings.privacy),
  ];
}

/**
 * @param {object} snapshot
 * @param {'windows' | 'ubuntu' | 'mac' | 'other'} system
 * @param {Actions} actions
 * @returns {Element[]}
 */
export function computer(snapshot, system, actions) {
  const status = statusLine();
  const open = button(strings.open, () => {
    actions.open();
    status.say(strings.opened);
  });
  open.classList.add('primary');
  return [
    ...details(snapshot),
    box(
      'div',
      'paths',
      box('section', 'path first', element('h2', strings.haveVelloc), note(strings.haveHint), open, note(strings.openHint)),
      box('section', 'path', ...getting(system, actions, status), newTab(strings.downloads, strings.downloadsLabel)),
    ),
    status.region,
    element(
      'details',
      element('summary', strings.nothingHappened),
      element('ul', ...[strings.helpOpen, strings.helpBrowser, strings.helpUpdate, strings.helpCopy].map((each) => element('li', each))),
      copyButton(actions, status),
    ),
    iconNote('shield', strings.privacy),
  ];
}

function details(snapshot) {
  return [
    box(
      'div',
      'sharer',
      avatar(snapshot.n),
      element('div', element('h1', ...strings.inviteTitle(name(snapshot.n))), note(...strings.whatItIs(name(snapshot.n)))),
    ),
    box(
      'div',
      'offer',
      element(
        'dl',
        fact([strings.models], models(snapshot)),
        fact([snapshot.b ? strings.budget : strings.allowance], [strings.allowanceValue(formatAmount(snapshot.a))]),
        fact([strings.acceptBy], [strings.acceptByValue(formatDay(snapshot.u))]),
        ...(snapshot.w ? [fact(strings.asks(name(snapshot.n)), [asked(snapshot.w)])] : []),
      ),
      iconNote('info', strings.unchecked),
    ),
  ];
}

function models({ m: names, mc: count }) {
  if (names.length === 0) return [strings.modelCount(count)];
  const pieces = names.flatMap((model, i) => (i === 0 ? [pill(model)] : [box('span', 'separator', strings.separator), pill(model)]));
  if (count > names.length) pieces.push(strings.moreModels(count - names.length));
  return pieces;
}

function asked(asks) {
  const texts = { system: strings.askSystem, device: strings.askDevice, country: strings.askCountry, ip: strings.askIp };
  return asks.map((ask) => texts[ask]).join(strings.separator);
}

/** How someone without Velloc gets it on this system, or that they cannot. */
function getting(system, actions, status) {
  const labels = { windows: strings.downloadWindows, ubuntu: strings.downloadUbuntu };
  if (!labels[system]) {
    return [element('h2', system === 'mac' ? strings.noMac : strings.noSystem), note(strings.newHint), note(strings.supported)];
  }
  const download = link(labels[system], installers[system]);
  download.classList.add('button');
  // Velloc looks for an invite on the clipboard when it starts.
  download.addEventListener('click', async (event) => {
    const copied = actions.copy();
    status.sayResult(copied, strings.downloadedAndCopied, strings.downloadedNotCopied);
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    // Following the link at once would end the permission that the click gives
    // the copy. A copy that gets no answer does not hold up the download.
    event.preventDefault();
    await Promise.race([copied, pause(1000)]);
    location.assign(download.href);
  });
  return [
    element('h2', strings.newToVelloc),
    note(strings.newHint),
    download,
    element('ol', ...[strings.stepInstall, strings.stepStart].map((step) => element('li', step))),
  ];
}

function about() {
  const get = newTab(strings.get, strings.getLabel);
  get.classList.add('button');
  return box('section', 'box', element('h2', strings.aboutTitle), note(strings.about), get);
}

function copyButton(actions, status) {
  return button(strings.copy, () => status.sayResult(actions.copy(), strings.copied, strings.copyFailed));
}

/** The one region of a state that announces what an action did. */
function statusLine() {
  const region = element('p');
  region.setAttribute('role', 'status');
  let latest = 0;
  const sayResult = async (result, done, failed) => {
    const turn = ++latest;
    // Empty for a moment, so a screen reader announces the same result again.
    region.textContent = '';
    const worked = await result;
    await pause(100);
    // A later action has the region.
    if (turn !== latest) return;
    region.textContent = worked ? done : failed;
    region.scrollIntoView({ block: 'nearest' });
  };
  return { region, sayResult, say: (text) => sayResult(true, text) };
}

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** The first letter or digit of a name, or its first character. */
function avatar(sharer) {
  const made = element('span', sharer.match(/[\p{L}\p{N}]/u)?.[0] ?? [...sharer.trim()][0]);
  made.className = 'avatar';
  made.setAttribute('aria-hidden', 'true');
  return made;
}

/** A link to the page with every download, in a new tab, so the invite stays on screen. */
function newTab(text, label) {
  const made = link(text, DOWNLOADS_URL);
  made.target = '_blank';
  made.setAttribute('aria-label', label);
  return made;
}

function link(label, href) {
  const made = element('a', label);
  made.href = href;
  made.rel = 'noopener noreferrer';
  return made;
}

function button(label, onClick) {
  const made = element('button', label);
  made.type = 'button';
  made.className = 'button';
  made.addEventListener('click', () => onClick());
  return made;
}

function name(text) {
  return element('bdi', text);
}

function pill(model) {
  return box('span', 'pill', name(model));
}

function note(...content) {
  return box('p', 'note', ...content);
}

const ICONS = {
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 11v6M12 7v.01',
  shield: 'M12 2 4 5v6c0 5 3.4 9 8 11 4.6-2 8-6 8-11V5zM8.5 12l2.5 2.5 4.5-5',
};

/** A note with a small drawing in front, which is hidden from screen readers. */
function iconNote(icon, text) {
  const drawing = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  drawing.setAttribute('viewBox', '0 0 24 24');
  drawing.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[icon]);
  drawing.append(path);
  return box('p', 'note with-icon', drawing, element('span', text));
}

function fact(label, value) {
  return element('div', element('dt', ...label), element('dd', ...value));
}

function box(tag, className, ...children) {
  const made = element(tag, ...children);
  made.className = className;
  return made;
}

/** An element with these children; strings become text nodes. */
function element(tag, ...children) {
  const made = document.createElement(tag);
  made.append(...children);
  return made;
}
