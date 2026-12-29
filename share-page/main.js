// The page: docs/invite-link.md section 4. The code of the invite is in the
// address the page was loaded with and, from here on, in memory and in this
// tab's history entry, where a reload finds it.

import { copyText } from './copy.js';
import { readInvite } from './invite.js';
import { openInVelloc } from './open.js';
import { isPhone } from './phone.js';
import * as view from './view.js';

const arrived = location.hash !== '';
const fragment = arrived ? location.hash : keptFragment();
const address = new URL(location.href);
address.hash = '';
const link = address.href + fragment;

if (arrived) history.replaceState({ fragment }, '', address);

// A link pasted into the address bar of this tab changes only the fragment,
// which does not load the page.
addEventListener('hashchange', () => location.reload());

const page = document.getElementById('page');
const copy = () => copyText(link);

if (!fragment) {
  page.replaceChildren(...view.noCode());
} else {
  show(await readInvite(fragment, Math.floor(Date.now() / 1000)));
}

function show(invite) {
  if (invite.result === 'newerVersion') {
    page.replaceChildren(...view.newerVersion({ copy }));
  } else if (invite.result !== 'ok') {
    page.replaceChildren(...view.unreadable());
  } else if (invite.expired) {
    page.replaceChildren(...view.expired(invite.fields.s, { copy }));
  } else if (isPhone()) {
    page.replaceChildren(...view.phone(invite.fields.s, { copy }));
  } else {
    const open = () => openInVelloc(invite.code);
    page.replaceChildren(...view.normal(invite.fields.s, { copy, open }));
    // A reload shows the invite again; only the button opens it again.
    if (arrived) afterNextPaint(open);
  }
}

/** The fragment this history entry was first loaded with, or an empty string. */
function keptFragment() {
  const kept = history.state?.fragment;
  return typeof kept === 'string' ? kept : '';
}

/** Runs once the current content is on screen; waits while the tab is hidden. */
function afterNextPaint(run) {
  requestAnimationFrame(() => requestAnimationFrame(run));
}
