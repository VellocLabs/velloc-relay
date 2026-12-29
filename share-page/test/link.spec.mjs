// What happens to the code: the address bar, the clipboard, the open attempt.

import { expect, inSeconds, inviteWith, settle, test } from './fixtures.mjs';

/** Records what the page writes to the clipboard, or refuses it. */
const clipboard = (page, works = true) =>
  page.addInitScript((works) => {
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

const copy = (page) => page.getByRole('button', { name: 'Copy link' });

test('the fragment leaves the address bar and nothing else does', async ({ page, load, baseURL }) => {
  const length = await page.evaluate(() => history.length);
  await load(inviteWith(), '/s?from=chat');
  expect(page.url()).toBe(`${baseURL}/s?from=chat`);
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(length + 1);
});

for (const [state, fragment] of Object.entries({
  normal: inviteWith(),
  expired: inviteWith({ u: inSeconds(-60) }),
  'newer version': 'vshare12.abc_~0',
})) {
  test(`Copy link copies the full link (${state})`, async ({ page, load, baseURL }) => {
    await clipboard(page);
    await load(fragment);
    expect(page.url()).toBe(`${baseURL}/s`);
    await copy(page).click();
    await expect(page.getByRole('status')).toHaveText('Link copied.');
    expect(await page.evaluate(() => window.copies)).toEqual([`${baseURL}/s#${fragment}`]);
  });
}

test('Copy link reaches the real clipboard', async ({ page, load, context, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'only this browser lets a test read the clipboard');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const fragment = inviteWith();
  await load(fragment);
  await copy(page).click();
  await expect(page.getByRole('status')).toHaveText('Link copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/s#${fragment}`);
});

test('Copy link works where the clipboard interface is refused', async ({ page, load, baseURL }) => {
  await clipboard(page, false);
  const fragment = inviteWith();
  await load(fragment);
  await page.evaluate(() => {
    document.execCommand = (command) => {
      window.copies.push(command, getSelection().toString() || document.activeElement.value);
      return true;
    };
  });
  await copy(page).click();
  await expect(page.getByRole('status')).toHaveText('Link copied.');
  expect(await page.evaluate(() => window.copies)).toEqual(['copy', `${baseURL}/s#${fragment}`]);
  await expect(page.locator('textarea')).toHaveCount(0);
  await expect(copy(page)).toBeFocused();
});

test('a copy that fails says so', async ({ page, load }) => {
  await clipboard(page, false);
  await load(inviteWith());
  await page.evaluate(() => (document.execCommand = () => false));
  await copy(page).click();
  await expect(page.getByRole('status')).toHaveText('The link could not be copied. Copy it from the message instead.');
});

test('the open attempt is made once, after the page is shown', async ({ page, load, opened }) => {
  const fragment = inviteWith({ n: 'Mira' });
  await load(fragment);
  await expect.poll(() => opened.length).toBe(1);
  await settle(page);
  expect(opened).toHaveLength(1);
  expect(opened[0].url).toBe(`velloc://share/#${fragment}`);
  expect(opened[0].heading).toBe('Mira is sharing AI models with you');
  expect(opened[0].height).toBeGreaterThan(0);
  expect(opened[0].frames).toBeGreaterThanOrEqual(1);
});

test('the opened link holds the code and nothing around it', async ({ page, load, opened }) => {
  const fragment = inviteWith();
  await load(`${fragment}_)`);
  await expect.poll(() => opened.length).toBe(1);
  expect(opened[0].url).toBe(`velloc://share/#${fragment}`);
});

test('Open in Velloc opens the same link again', async ({ page, load, opened }) => {
  await load(inviteWith());
  await expect.poll(() => opened.length).toBe(1);
  await page.getByRole('button', { name: 'Open in Velloc' }).click();
  await expect.poll(() => opened.length).toBe(2);
  expect(opened[1].url).toBe(opened[0].url);
});

test('a browser that refuses to open the link changes nothing on the page', async ({ page, load, opened }) => {
  await page.addInitScript(() => (window.openFails = true));
  await load(inviteWith());
  const before = await page.locator('main').innerHTML();
  await expect.poll(() => opened.length).toBe(1);
  await page.getByRole('button', { name: 'Open in Velloc' }).click();
  await expect.poll(() => opened.length).toBe(2);
  expect(await page.locator('main').innerHTML()).toBe(before);
});

test('reloading or coming back shows the invite again and does not open it again', async ({ page, load, opened, baseURL }) => {
  await clipboard(page);
  const fragment = inviteWith({ n: 'Mira' });
  await load(fragment);
  await expect.poll(() => opened.length).toBe(1);

  await page.reload();
  await expect(page.getByRole('heading')).toHaveText('Mira is sharing AI models with you');
  expect(page.url()).toBe(`${baseURL}/s`);

  await page.goto('/icon.svg');
  await page.goBack();
  await expect(page.getByRole('heading')).toHaveText('Mira is sharing AI models with you');
  await settle(page);
  expect(opened).toHaveLength(1);

  await page.reload();
  await copy(page).click();
  await expect(page.getByRole('status')).toHaveText('Link copied.');
  expect(await page.evaluate(() => window.copies)).toEqual([`${baseURL}/s#${fragment}`]);
  await page.getByRole('button', { name: 'Open in Velloc' }).click();
  await expect.poll(() => opened.length).toBe(2);
  expect(opened[1].url).toBe(`velloc://share/#${fragment}`);
});

test('the bare address in the same tab shows no invite', async ({ page, load }) => {
  await load(inviteWith());
  await page.goto('/');
  await expect(page.getByRole('heading')).toHaveText('There is no invite on this page');
});

test('a link pasted into the address bar of the same tab is read', async ({ page, load, opened, baseURL }) => {
  await load();
  for (const [i, name] of ['Mira', 'Tomas'].entries()) {
    await page.evaluate((fragment) => (location.hash = fragment), inviteWith({ n: name }));
    await expect(page.getByRole('heading')).toHaveText(`${name} is sharing AI models with you`);
    expect(page.url()).toBe(`${baseURL}/s`);
    await expect.poll(() => opened.length).toBe(i + 1);
  }
  await page.reload();
  await expect(page.getByRole('heading')).toHaveText('Tomas is sharing AI models with you');
});

test('the page stays when the browser knows no program for the link', async ({ page, load }) => {
  await page.unroute('**/open.js');
  await load(inviteWith({ n: 'Mira' }));
  await settle(page);
  await expect(page.getByRole('heading')).toHaveText('Mira is sharing AI models with you');
});
