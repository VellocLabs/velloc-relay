import { readFile } from 'node:fs/promises';
import { test as base } from '@playwright/test';
import { body, codeFor, snapshot } from './codes.mjs';

export { expect } from '@playwright/test';

const OPEN_JS = await readFile(new URL('../open.js', import.meta.url), 'utf8');

/** Seconds from now, as Unix seconds. */
export const inSeconds = (seconds) => Math.floor(Date.now() / 1000) + seconds;

/** The fragment of an invite that is in use for another week. */
export const inviteWith = (changes = {}) => `vshare1.${codeFor(body(snapshot({ u: inSeconds(7 * 86_400), ...changes })))}`;

export const test = base.extend({
  /**
   * Every attempt to open a `velloc://` link, with what was on the page at
   * that moment. `open.js` runs as it is, with a `location` of its own that
   * records instead of navigating; `failing.open` makes it throw.
   */
  opened: [
    async ({ page }, use) => {
      const opened = [];
      await page.exposeFunction('recordOpen', (attempt) => opened.push(attempt));
      await page.route('**/open.js', (route) =>
        route.fulfill({
          contentType: 'text/javascript',
          body: `
            const location = {
              assign(url) {
                const heading = document.querySelector('h1');
                window.recordOpen({ url, heading: heading?.innerText, height: heading?.offsetHeight, frames: window.framesSinceContent });
                if (window.openFails) throw new DOMException('refused', 'SyntaxError');
              },
            };
            ${OPEN_JS}`,
        }),
      );
      // Counts the frames that began after the page got its content.
      await page.addInitScript(() => {
        window.framesSinceContent = 0;
        const count = () => {
          if (document.querySelector('h1')) window.framesSinceContent++;
          requestAnimationFrame(count);
        };
        requestAnimationFrame(count);
      });
      await use(opened);
    },
    { auto: true },
  ],

  /** Errors and console messages of level error; a test that expects some empties the list. */
  errors: [
    async ({ page }, use) => {
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
      await use(errors);
      base.expect(errors).toEqual([]);
    },
    { auto: true },
  ],

  /** Loads the page with a fragment, or without one, and waits for a state. */
  load: async ({ page }, use) => {
    await use(async (fragment, path = '/s') => {
      await page.goto(fragment === undefined ? path : `${path}#${fragment}`);
      await page.locator('h1').waitFor();
    });
  },
});

/** Waits long enough that an open attempt would have been made. */
export async function settle(page) {
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) await new Promise((done) => requestAnimationFrame(done));
  });
}

/** What a browser on each system calls itself. */
export const AGENTS = {
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  ubuntu: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  other: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
};

/** Records what the page writes to the clipboard, or refuses it. */
export const clipboard = (page, works = true) =>
  page.addInitScript((works) => {
    // WebKit runs this again in the same page when a link turns out to be a download.
    if (window.copies) return;
    window.copies = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (!works) throw new DOMException('refused', 'NotAllowedError');
          window.copies.push(text);
        },
      },
    });
  }, works);

/** Answers every other origin with a file to save, so that nothing leaves the machine. */
export const answerDownloads = (page) =>
  page.route(/^https:/, (route) =>
    route.fulfill({
      headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=installer' },
      body: 'installer',
    }),
  );
