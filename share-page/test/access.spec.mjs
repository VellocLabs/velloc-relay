// Keyboard, screen readers, contrast and narrow screens.

import { expect, inSeconds, inviteWith, test } from './fixtures.mjs';

const LONG = inviteWith({ n: 'W'.repeat(40), m: Array(8).fill('W'.repeat(80)), mc: 1000, a: 100_000_000 });
const STATES = {
  normal: LONG,
  unreadable: 'hello',
  'no code': undefined,
  'newer version': 'vshare2.abc0',
  expired: inviteWith({ n: 'W'.repeat(40), u: inSeconds(-60) }),
};

test('the keyboard reaches the controls in reading order', async ({ page, load, opened }) => {
  await load(inviteWith());
  await expect.poll(() => opened.length).toBe(1);
  const open = page.getByRole('button', { name: 'Open in Velloc', exact: true });
  const installer = page.getByRole('link', { name: 'Download Velloc Beta for Windows', exact: true });
  const downloads = page.getByRole('link', { name: 'Other versions and systems (opens in a new tab)', exact: true });
  const copy = page.getByRole('button', { name: 'Copy link', exact: true });
  for (const control of [open, installer, downloads, copy]) {
    await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    await expect(control).toHaveCSS('outline-style', 'solid');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).not.toBeEmpty();
  await open.focus();
  await page.keyboard.press('Space');
  await expect.poll(() => opened.length).toBe(2);
});

test('the result of each copy is announced', async ({ page, load }) => {
  // Without the clipboard interface the copy is done at once, which leaves the
  // least time between two results.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => true;
  });
  await load(inviteWith());
  const status = page.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status).toBeEmpty();
  // What the region holds as time passes, not what it held within one task.
  await status.evaluate((element) => {
    window.held = [];
    setInterval(() => element.textContent !== window.held.at(-1) && window.held.push(element.textContent), 5);
  });
  const copy = page.getByRole('button', { name: 'Copy link' });
  for (const held of [
    ['', 'Link copied.'],
    ['', 'Link copied.', '', 'Link copied.'],
  ]) {
    await copy.click();
    await expect.poll(() => page.evaluate(() => window.held)).toEqual(held);
  }
});

test('the page has a language, one main region and one heading', async ({ page, load }) => {
  for (const fragment of Object.values(STATES)) {
    await page.goto('about:blank');
    await load(fragment);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  }
});

for (const [state, fragment] of Object.entries(STATES)) {
  test(`${state}: no horizontal scrolling at 320 pixels`, async ({ page, load }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await load(fragment);
    const { scroll, client, outside } = await page.evaluate(() => {
      const { scrollWidth: scroll, clientWidth: client } = document.documentElement;
      const outside = [...document.querySelectorAll('main *')]
        .filter((element) => element.getBoundingClientRect().right > client || element.scrollWidth > element.clientWidth + 1)
        .filter((element) => getComputedStyle(element).display !== 'inline')
        .map((element) => element.outerHTML);
      return { scroll, client, outside };
    });
    expect(scroll).toBeLessThanOrEqual(client);
    expect(outside).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark']) {
  test(`text contrast is at least 4.5 to 1 (${colorScheme})`, async ({ page, load }) => {
    await page.emulateMedia({ colorScheme });
    await load(inviteWith());
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByRole('status')).not.toBeEmpty();
    const ratios = await page.evaluate(() => {
      const parse = (color) => color.match(/[\d.]+/g).map(Number);
      const luminance = (color) => {
        const [r, g, b] = parse(color).map((value) => value / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const background = (element) => {
        for (let at = element; at; at = at.parentElement) {
          const color = getComputedStyle(at).backgroundColor;
          if (parse(color)[3] !== 0) return color;
        }
      };
      return [...document.querySelectorAll('main *')]
        .filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim()))
        .map((element) => {
          const [low, high] = [luminance(getComputedStyle(element).color), luminance(background(element))].sort((a, b) => a - b);
          return { text: element.textContent, ratio: (high + 0.05) / (low + 0.05) };
        });
    });
    expect(ratios.length).toBeGreaterThan(10);
    expect(ratios.filter(({ ratio }) => ratio < 4.5)).toEqual([]);
  });
}
