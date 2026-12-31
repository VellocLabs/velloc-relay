// Keyboard, screen readers, contrast and narrow screens.

import { AGENTS, clipboard, expect, inSeconds, inviteWith, test } from './fixtures.mjs';

const LONG = inviteWith({ n: 'W'.repeat(40), m: Array(8).fill('W'.repeat(80)), mc: 1000, a: 100_000_000 });
test.use({ userAgent: AGENTS.windows });

const STATES = {
  normal: LONG,
  unreadable: 'hello',
  'no code': undefined,
  'newer version': 'vshare2.abc0',
  expired: inviteWith({ n: 'W'.repeat(40), u: inSeconds(-60) }),
};

const PHONE = "Object.defineProperty(navigator, 'userAgentData', { get: () => ({ mobile: true }) });";
const NARROW = [...Object.entries(STATES), ['phone', LONG]];

test('the keyboard reaches the controls in reading order', async ({ page, load, opened }) => {
  await load(inviteWith());
  await expect.poll(() => opened.length).toBe(1);
  const open = page.getByRole('button', { name: 'Open in Velloc Code', exact: true });
  const installer = page.getByRole('link', { name: 'Download for Windows', exact: true });
  const downloads = page.getByRole('link', { name: 'Other versions and systems (opens in a new tab)', exact: true });
  const help = page.locator('summary');
  const copy = page.getByRole('button', { name: 'Copy invite', exact: true });
  for (const control of [open, installer, downloads, help, copy]) {
    if (control === copy) await page.keyboard.press('Enter');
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
  await page.locator('summary').click();
  const status = page.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status).toBeEmpty();
  // What the region holds as time passes, not what it held within one task.
  await status.evaluate((element) => {
    window.held = [];
    setInterval(() => element.textContent !== window.held.at(-1) && window.held.push(element.textContent), 5);
  });
  const copy = page.getByRole('button', { name: 'Copy invite' });
  for (const held of [
    ['', 'Invite copied.'],
    ['', 'Invite copied.', '', 'Invite copied.'],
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

for (const [state, fragment] of NARROW) {
  test(`${state}: no horizontal scrolling at 320 pixels`, async ({ page, load }) => {
    if (state.startsWith('phone')) await page.addInitScript(PHONE);
    await page.setViewportSize({ width: 320, height: 640 });
    await load(fragment);
    await page.locator('details').evaluateAll((all) => all.forEach((each) => (each.open = true)));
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
  for (const [state, fragment] of NARROW) test(`${state}: text contrast is at least 4.5 to 1 (${colorScheme})`, async ({ page, load }) => {
    await page.emulateMedia({ colorScheme });
    if (state === 'phone') await page.addInitScript(PHONE);
    await load(fragment);
    if (state === 'normal') {
      await page.locator('summary').click();
      await page.getByRole('button', { name: 'Copy invite' }).click();
      await expect(page.getByRole('status')).not.toBeEmpty();
    }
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
    expect(ratios.length).toBeGreaterThan(2);
    expect(ratios.filter(({ ratio }) => ratio < 4.5)).toEqual([]);
  });
}

test('every button is at least 44 pixels high', async ({ page, load }) => {
  for (const fragment of Object.values(STATES)) {
    await page.goto('about:blank');
    await load(fragment);
    await page.locator('details').evaluateAll((all) => all.forEach((each) => (each.open = true)));
    const heights = await page.locator('.button, summary').evaluateAll((all) => all.map((each) => each.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(0);
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(43.5);
  }
});

test('the two ways stand side by side, and one above the other on a narrow screen', async ({ page, load }) => {
  await load(inviteWith());
  const tops = () => page.locator('.path').evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().top)));
  const [left, right] = await tops();
  expect(left).toBe(right);
  await page.setViewportSize({ width: 390, height: 800 });
  const [first, second] = await tops();
  expect(second).toBeGreaterThan(first);
});

for (const width of [1280, 830, 704, 703, 390]) {
  test(`the labels of the two ways are on one line (${width} wide)`, async ({ page, load }) => {
    await page.setViewportSize({ width, height: 800 });
    await load(inviteWith());
    const lines = await page.locator('.path .button').evaluateAll((all) =>
      all.map((each) => {
        const range = document.createRange();
        range.selectNodeContents(each);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      }),
    );
    expect(lines).toEqual([1, 1]);
  });
}

test('the buttons of the two ways are at the same height, also when one has more text above', async ({ page, load }) => {
  await load(inviteWith());
  await page.locator('.path h2 + .note').last().evaluate((hint) => hint.append(' More words that need a second line.'));
  const tops = await page.locator('.path .button').evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().top)));
  expect(tops[0]).toBe(tops[1]);
});

test('the last of two actions is the one announced', async ({ page, load }) => {
  await clipboard(page);
  await load(inviteWith());
  await page.locator('summary').click();
  await page.evaluate(() => {
    document.querySelector('details button').click();
    document.querySelector('.path button').click();
  });
  await expect(page.getByRole('status')).toContainText('Asked your browser');
  await page.waitForTimeout(200);
  await expect(page.getByRole('status')).toContainText('Asked your browser');
});

test.describe('Chinese', () => {
  test.use({ locale: 'zh-CN' });

  for (const device of ['computer', 'phone']) {
    test(`${device}: no horizontal scrolling at 320 pixels, and buttons of full height`, async ({ page, load }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      if (device === 'phone') await page.addInitScript(PHONE);
      await load(LONG);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      const heights = await page.locator('.button').filter({ visible: true }).evaluateAll((all) => all.map((each) => each.getBoundingClientRect().height));
      expect(heights).toHaveLength(device === 'phone' ? 1 : 2);
      for (const height of heights) expect(height).toBeGreaterThanOrEqual(43.5);
    });
  }
});

for (const [width, height] of [[1000, 600], [320, 640]]) {
  test(`what an action did is on screen (${width} by ${height})`, async ({ page, load }) => {
    await page.setViewportSize({ width, height });
    await load(inviteWith());
    await page.getByRole('button', { name: 'Open in Velloc Code' }).click();
    await expect(page.getByRole('status')).not.toBeEmpty();
    await expect(page.getByRole('status')).toBeInViewport({ ratio: 1 });
  });
}
