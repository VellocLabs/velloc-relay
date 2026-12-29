// Builds what the page shows for each state (docs/invite-link.md section 4).
// Everything from an invite becomes a text node in its own `bdi` element.

import { DOWNLOADS_URL, INSTALLER_URL, strings } from './strings.js';

/**
 * @typedef {object} Actions
 * @property {() => void} open opens the invite in Velloc
 * @property {() => Promise<boolean>} copy copies the link; whether it worked
 */

/** @returns {Element[]} */
export function noCode() {
  return [element('h1', strings.noCodeTitle), element('p', strings.noCode)];
}

/** @returns {Element[]} */
export function unreadable() {
  return [element('h1', strings.unreadableTitle), element('p', strings.unreadable)];
}

/** @param {Actions} actions @returns {Element[]} */
export function newerVersion(actions) {
  return [
    element('h1', strings.newerVersionTitle),
    element('p', strings.newerVersion),
    ...copyLink(actions),
  ];
}

/** @param {object} snapshot @param {Actions} actions @returns {Element[]} */
export function expired(snapshot, actions) {
  return [
    element('h1', ...strings.expiredTitle(name(snapshot.n))),
    element('p', strings.expired),
    note(strings.unchecked),
    ...copyLink(actions),
  ];
}

/** @param {object} snapshot @param {Actions} actions @returns {Element[]} */
export function phone(snapshot, actions) {
  return [...details(snapshot), element('p', strings.phone), ...downloads(), ...copyLink(actions)];
}

/** @param {object} snapshot @param {Actions} actions @returns {Element[]} */
export function normal(snapshot, actions) {
  const open = button(strings.open, actions.open);
  open.className = 'primary';
  return [...details(snapshot), open, note(strings.nothingHappens), ...downloads(link(strings.installer, INSTALLER_URL)), ...copyLink(actions)];
}

function details(snapshot) {
  const models = [strings.modelCount(snapshot.mc)];
  if (snapshot.m.length > 0) {
    const list = element('ul', ...snapshot.m.map((model) => element('li', name(model))));
    const more = snapshot.mc - snapshot.m.length;
    if (more > 0) list.append(element('li', strings.moreModels(more)));
    models.push(list);
  }
  return [
    element('h1', ...strings.inviteTitle(name(snapshot.n))),
    note(strings.unchecked),
    element(
      'dl',
      ...term(strings.models, ...models),
      ...term(strings.allowance, strings.allowanceValue(snapshot.a)),
      ...term(strings.useBy, strings.useByValue(snapshot.u)),
      ...term(strings.places, strings.placesValue(snapshot.p)),
      ...(snapshot.w ? term(strings.asks, strings.asksValue(snapshot.w)) : []),
    ),
  ];
}

/** Where to get Velloc: `first`, which this device can use at once, then the page with all of it. */
function downloads(...first) {
  // In a new tab, because coming back to this one would load it without its
  // code.
  const all = link(strings.downloads, DOWNLOADS_URL);
  all.target = '_blank';
  const list = element('ul', ...[...first, all].map((each) => element('li', each)));
  list.className = 'links';
  return [element('p', strings.noVelloc), list];
}

function link(label, href) {
  const made = element('a', label);
  made.href = href;
  made.rel = 'noopener noreferrer';
  return made;
}

function copyLink(actions) {
  const status = element('p');
  status.setAttribute('role', 'status');
  const copy = button(strings.copy, async () => {
    // Empty for a moment, so a screen reader announces the same result again.
    status.textContent = '';
    const copied = await actions.copy();
    await new Promise((done) => setTimeout(done, 100));
    status.textContent = copied ? strings.copied : strings.copyFailed;
  });
  return [copy, note(strings.copyHint), status];
}

function button(label, onClick) {
  const made = element('button', label);
  made.type = 'button';
  made.addEventListener('click', () => onClick());
  return made;
}

function name(text) {
  return element('bdi', text);
}

function note(text) {
  const made = element('p', text);
  made.className = 'note';
  return made;
}

function term(label, ...value) {
  return [element('dt', label), element('dd', ...value)];
}

/** An element with these children; strings become text nodes. */
function element(tag, ...children) {
  const made = document.createElement(tag);
  made.append(...children);
  return made;
}
