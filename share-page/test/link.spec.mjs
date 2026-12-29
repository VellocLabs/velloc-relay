// What happens to the code: the address bar, the clipboard, the open attempt.

import { AGENTS, answerDownloads, clipboard, expect, inviteWith, settle, test } from './fixtures.mjs';

test.use({ userAgent: AGENTS.windows });

const ASKED = 'Asked your browser to open Velloc Code. Look for its question near the top of this window.';

/** The copy button, which is folded away where it is not the main action. */
const copy = async (page) => {
  const folded = page.locator('details:not([open]) summary');
  if (await folded.count()) await folded.click();
  return page.getByRole('button', { name: 'Copy invite' });
};

test('the fragment leaves the address bar and nothing else does', async ({ page, load, baseURL }) => {
  const length = await page.evaluate(() => history.length);
  await load(inviteWith(), '/s?from=chat');
  expect(page.url()).toBe(`${baseURL}/s?from=chat`);
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(length + 1);
});

for (const [state, fragment] of Object.entries({
  normal: inviteWith(),
  'newer version': 'vshare12.abc_~0',
})) {
  test(`Copy invite copies the full link (${state})`, async ({ page, load, baseURL }) => {
    await clipboard(page);
    await load(fragment);
    expect(page.url()).toBe(`${baseURL}/s`);
    await (await copy(page)).click();
    await expect(page.getByRole('status')).toHaveText('Invite copied.');
    expect(await page.evaluate(() => window.copies)).toEqual([`${baseURL}/s#${fragment}`]);
  });
}

test('Copy invite reaches the real clipboard', async ({ page, load, context, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'only this browser lets a test read the clipboard');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const fragment = inviteWith();
  await load(fragment);
  await (await copy(page)).click();
  await expect(page.getByRole('status')).toHaveText('Invite copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/s#${fragment}`);
});

test('Copy invite works where the clipboard interface is refused', async ({ page, load, baseURL }) => {
  await clipboard(page, false);
  const fragment = inviteWith();
  await load(fragment);
  await page.evaluate(() => {
    document.execCommand = (command) => {
      window.copies.push(command, getSelection().toString() || document.activeElement.value);
      return true;
    };
  });
  await (await copy(page)).click();
  await expect(page.getByRole('status')).toHaveText('Invite copied.');
  expect(await page.evaluate(() => window.copies)).toEqual(['copy', `${baseURL}/s#${fragment}`]);
  await expect(page.locator('textarea')).toHaveCount(0);
  await expect(await copy(page)).toBeFocused();
});

test('a copy that fails says so', async ({ page, load }) => {
  await clipboard(page, false);
  await load(inviteWith());
  await page.evaluate(() => (document.execCommand = () => false));
  await (await copy(page)).click();
  await expect(page.getByRole('status')).toHaveText('The invite could not be copied. Copy the link from the message instead.');
});

for (const [system, label] of [
  ['windows', 'Download for Windows'],
  ['ubuntu', 'Download for Ubuntu'],
]) {
  test.describe(system, () => {
    test.use({ userAgent: AGENTS[system] });

    test('the download copies the full link and the invite stays', async ({ page, load, baseURL }) => {
      await clipboard(page);
      await answerDownloads(page);
      const fragment = inviteWith({ n: 'Mira' });
      await load(fragment);
      await page.getByRole('link', { name: label }).click();
      await expect(page.getByRole('status')).toHaveText(
        'Download started. The invite was also copied, so Velloc Code can find it when it first starts.',
      );
      expect(await page.evaluate(() => window.copies)).toEqual([`${baseURL}/s#${fragment}`]);
      expect(page.url()).toBe(`${baseURL}/s`);
      await expect(page.locator('h1')).toHaveText('Mira is sharing AI models with you');
    });
  });
}

test('the download reaches the real clipboard', async ({ page, load, context, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'only this browser lets a test read the clipboard');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await answerDownloads(page);
  const fragment = inviteWith();
  await load(fragment);
  await page.getByRole('link', { name: 'Download for Windows' }).click();
  await expect(page.getByRole('status')).toContainText('The invite was also copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/s#${fragment}`);
});

test('the download copies where the clipboard interface is refused', async ({ page, load, browserName }) => {
  test.skip(browserName !== 'chromium', 'only this browser refuses the interface and allows the selection here');
  await answerDownloads(page);
  await load(inviteWith());
  // The real command, which works only while the click still counts.
  for (let i = 0; i < 5; i++) {
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download for Windows' }).click();
    await expect(page.getByRole('status')).toContainText('The invite was also copied');
    await download;
  }
});

test('a copy that gets no answer does not hold up the download', async ({ page, load }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => new Promise(() => {}) } }));
  await answerDownloads(page);
  await load(inviteWith());
  const request = page.waitForRequest('https://velloc.app/client-download/VellocSetup-beta.exe');
  await page.getByRole('link', { name: 'Download for Windows' }).click();
  await request;
});

test('a download whose copy fails does not say that the invite was copied', async ({ page, load }) => {
  await clipboard(page, false);
  await answerDownloads(page);
  await load(inviteWith());
  await page.evaluate(() => (document.execCommand = () => false));
  await page.getByRole('link', { name: 'Download for Windows' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Download started, but the invite could not be copied. When Velloc Code is installed, come back here and choose Open in Velloc Code.',
  );
});

test('nothing is copied before a click', async ({ page, load, opened }) => {
  await clipboard(page);
  await load(inviteWith());
  await expect.poll(() => opened.length).toBe(1);
  await settle(page);
  expect(await page.evaluate(() => window.copies)).toEqual([]);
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

test('Open in Velloc Code opens the same link again', async ({ page, load, opened }) => {
  await load(inviteWith());
  await expect.poll(() => opened.length).toBe(1);
  await page.getByRole('button', { name: 'Open in Velloc Code' }).click();
  await expect.poll(() => opened.length).toBe(2);
  expect(opened[1].url).toBe(opened[0].url);
  await expect(page.getByRole('status')).toHaveText(ASKED);
});

test('a browser that refuses to open the link leaves the page as it is', async ({ page, load, opened }) => {
  await page.addInitScript(() => (window.openFails = true));
  await load(inviteWith());
  const before = await page.locator('main').innerHTML();
  await expect.poll(() => opened.length).toBe(1);
  await page.getByRole('button', { name: 'Open in Velloc Code' }).click();
  await expect.poll(() => opened.length).toBe(2);
  await expect(page.getByRole('status')).toHaveText(ASKED);
  await page.getByRole('status').evaluate((status) => (status.textContent = ''));
  expect(await page.locator('main').innerHTML()).toBe(before);
});

test('reloading or coming back shows the invite again and does not open it again', async ({ page, load, opened, baseURL }) => {
  await clipboard(page);
  const fragment = inviteWith({ n: 'Mira' });
  await load(fragment);
  await expect.poll(() => opened.length).toBe(1);

  await page.reload();
  await expect(page.locator('h1')).toHaveText('Mira is sharing AI models with you');
  expect(page.url()).toBe(`${baseURL}/s`);

  await page.goto('/icon.svg');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('Mira is sharing AI models with you');
  await settle(page);
  expect(opened).toHaveLength(1);

  await page.reload();
  await (await copy(page)).click();
  await expect(page.getByRole('status')).toHaveText('Invite copied.');
  expect(await page.evaluate(() => window.copies)).toEqual([`${baseURL}/s#${fragment}`]);
  await page.getByRole('button', { name: 'Open in Velloc Code' }).click();
  await expect.poll(() => opened.length).toBe(2);
  expect(opened[1].url).toBe(`velloc://share/#${fragment}`);
});

test('the bare address in the same tab shows no invite', async ({ page, load }) => {
  await load(inviteWith());
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('This link is not a complete invite');
});

test('a link pasted into the address bar of the same tab is read', async ({ page, load, opened, baseURL }) => {
  await load();
  for (const [i, name] of ['Mira', 'Tomas'].entries()) {
    await page.evaluate((fragment) => (location.hash = fragment), inviteWith({ n: name }));
    await expect(page.locator('h1')).toHaveText(`${name} is sharing AI models with you`);
    expect(page.url()).toBe(`${baseURL}/s`);
    await expect.poll(() => opened.length).toBe(i + 1);
  }
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Tomas is sharing AI models with you');
});

test('the page stays when the browser knows no program for the link', async ({ page, load }) => {
  await page.unroute('**/open.js');
  await load(inviteWith({ n: 'Mira' }));
  await settle(page);
  await expect(page.locator('h1')).toHaveText('Mira is sharing AI models with you');
});
