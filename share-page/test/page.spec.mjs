import { codeFor } from './codes.mjs';
import { expect, inSeconds, inviteWith, settle, test } from './fixtures.mjs';

const OPEN = 'Open in Velloc';
const COPY = 'Copy link';
const NO_VELLOC = "Don't have Velloc yet?";
const INSTALLER = 'Download Velloc Beta for Windows';
const DOWNLOADS = 'Other versions and systems (opens in a new tab)';
const UNCHECKED = 'This is what the invite says about itself. It has not been checked.';
const HINT = 'In Velloc, paste it where you are asked for an invite link.';

/** All text of the page, one entry per line. */
const lines = async (page) => (await page.locator('main').innerText()).split('\n').map((line) => line.trim()).filter(Boolean);

/** The names of everything on the page that can be acted on. */
const controls = (page) =>
  page.locator('a, button, input, textarea, select, form, iframe, [tabindex], [onclick]').allInnerTexts();

test('normal: shows the invite and every way to use it', async ({ page, load }) => {
  await page.clock.setFixedTime('2027-01-04T12:00:00Z');
  await load(inviteWith({ n: 'Mira', m: ['Alder Large', 'Alder Small'], mc: 5, a: 123_456, p: 3, u: Date.UTC(2027, 0, 9, 17, 5) / 1000 }));
  expect((await lines(page)).map((line) => line.replace('\u202f', ' '))).toEqual([
    'Mira is sharing AI models with you',
    UNCHECKED,
    'Models',
    '5 models',
    'Alder Large',
    'Alder Small',
    'and 3 more',
    'Daily allowance',
    '$12.3456 for each person',
    'Use by',
    'January 9, 2027 at 5:05 PM UTC',
    'Places',
    '3 people can use this invite',
    OPEN,
    'Nothing happens? This button needs Velloc 1.155.3.76 or newer and a regular browser. In an older Velloc, copy the link and paste it.',
    NO_VELLOC,
    INSTALLER,
    DOWNLOADS,
    COPY,
    HINT,
  ]);
  expect(await controls(page)).toEqual([OPEN, INSTALLER, DOWNLOADS, COPY]);
  const installer = page.getByRole('link', { name: INSTALLER });
  await expect(installer).toHaveAttribute('href', 'https://velloc.app/client-download/VellocSetup-beta.exe');
  await expect(installer).not.toHaveAttribute('target');
  const downloads = page.getByRole('link', { name: DOWNLOADS });
  await expect(downloads).toHaveAttribute('href', 'https://velloc.app/download/');
  await expect(downloads).toHaveAttribute('target', '_blank');
  await expect(page).toHaveTitle('Velloc invite');
});

test('normal: the smallest invite', async ({ page, load }) => {
  await load(inviteWith({ n: 'M', m: [], mc: 0, a: 0, p: 1 }));
  const shown = await lines(page);
  expect(shown).toContain('0 models');
  expect(shown).toContain('$0.00 for each person');
  expect(shown).toContain('1 person can use this invite');
  await expect(page.locator('dl ul')).toHaveCount(0);
});

test('normal: one model, and the largest date', async ({ page, load }) => {
  await load(inviteWith({ m: ['Alder'], mc: 1, a: 100_000_000, u: 2 ** 40 }));
  const shown = await lines(page);
  expect(shown).toContain('1 model');
  expect(shown.join('\n')).not.toContain('more');
  expect(shown).toContain('$10,000.00 for each person');
  expect(shown.join('\n')).toMatch(/36812/);
});

const UNREADABLE = {
  notAnInvite: 'hello',
  incomplete: inviteWith().slice(0, 60),
  invalid: `vshare1.${codeFor('{}')}`,
};
for (const [result, fragment] of Object.entries(UNREADABLE)) {
  test(`unreadable (${result}): only asks for the link again`, async ({ page, load, opened }) => {
    await load(fragment);
    expect(await lines(page)).toEqual(['This link is not a complete invite', 'Ask the person who sent it to send it again.']);
    expect(await controls(page)).toEqual([]);
    await settle(page);
    expect(opened).toEqual([]);
  });
}

for (const path of ['/s', '/', '/s#']) {
  test(`no code (${path}): only says to open the link again`, async ({ page, load, opened }) => {
    await load(undefined, path);
    expect(await lines(page)).toEqual(['There is no invite on this page', 'Open the link from the message again.']);
    expect(await controls(page)).toEqual([]);
    await settle(page);
    expect(opened).toEqual([]);
  });
}

test('newer version: says to update and keeps the link', async ({ page, load, opened }) => {
  await load('vshare2.abc0');
  expect(await lines(page)).toEqual(['This invite was made by a newer Velloc', 'Update Velloc to use it.', COPY, HINT]);
  expect(await controls(page)).toEqual([COPY]);
  await settle(page);
  expect(opened).toEqual([]);
});

const EXPIRED = {
  'the use-by time': { u: inSeconds(-60) },
  'the end of sharing': { u: inSeconds(-120), e: inSeconds(-60) },
};
for (const [reason, changes] of Object.entries(EXPIRED)) {
  test(`expired by ${reason}: says so and keeps the link`, async ({ page, load, opened }) => {
    await load(inviteWith({ n: 'Mira', ...changes }));
    expect(await lines(page)).toEqual(['The invite from Mira can no longer be used', 'Ask them for a new one.', UNCHECKED, COPY, HINT]);
    expect(await controls(page)).toEqual([COPY]);
    await settle(page);
    expect(opened).toEqual([]);
  });
}

const set = (name, value) => `Object.defineProperty(navigator, '${name}', { get: () => (${JSON.stringify(value)}) });`;
const PHONES = {
  'an Android phone': { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' },
  'an Android tablet': { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
  'an iPhone': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' },
  'a browser that says it is mobile': { script: set('userAgentData', { mobile: true }) },
  'a tablet that presents itself as a desktop': { script: set('platform', 'MacIntel') + set('maxTouchPoints', 5) },
};
for (const [device, { userAgent, script }] of Object.entries(PHONES)) {
  test.describe(device, () => {
    if (userAgent) test.use({ userAgent });

    test('phone: shows the invite and no way to open it here', async ({ page, load, opened }) => {
      if (script) await page.addInitScript(script);
      await load(inviteWith({ n: 'Mira' }));
      const shown = await lines(page);
      expect(shown[0]).toBe('Mira is sharing AI models with you');
      expect(shown.slice(-5)).toEqual([
        'Velloc runs on a computer. Open this link there.',
        NO_VELLOC,
        DOWNLOADS,
        COPY,
        HINT,
      ]);
      expect(await controls(page)).toEqual([DOWNLOADS, COPY]);
      await settle(page);
      expect(opened).toEqual([]);
    });
  });
}

test('says what the sharer asks for, and nothing when they ask for nothing', async ({ page, load }) => {
  await load(inviteWith({ n: 'Mira', w: ['system', 'device', 'country', 'ip'] }));
  const label = 'To join, you share';
  const shown = await lines(page);
  expect(shown).toContain(label);
  expect(shown).toContain('your operating system, a code for your computer, your country, your IP address');
  // The same page takes the new link.
  await load(inviteWith({ n: 'Mira' }));
  await expect.poll(() => lines(page)).not.toContain(label);
});

test('a Mac with a mouse is not a phone', async ({ page, load, opened }) => {
  await page.addInitScript(set('platform', 'MacIntel') + set('maxTouchPoints', 0));
  await load(inviteWith());
  await expect.poll(() => opened.length).toBe(1);
});

test('markup in names is shown as text and does nothing', async ({ page, load }) => {
  const sharer = '<script>window.ran = 1</script>';
  const models = ['<img src=x onerror="window.ran=1">', '<b>bold</b> &amp; &lt;', '</bdi></li><h2>Alder</h2>'];
  await load(inviteWith({ n: sharer, m: models, mc: 3 }));
  await expect(page.getByRole('heading')).toHaveText([`${sharer} is sharing AI models with you`]);
  expect(await page.locator('dl li').allTextContents()).toEqual(models);
  await expect(page.locator('main :is(script, img, b, h2)')).toHaveCount(0);
  await settle(page);
  expect(await page.evaluate(() => window.ran)).toBeUndefined();
});

test('every name is in its own direction-isolated element', async ({ page, load }) => {
  await load(inviteWith({ n: 'נועה', m: ['شجرة', 'Alder'], mc: 2 }));
  expect(await page.locator('bdi').allTextContents()).toEqual(['נועה', 'شجرة', 'Alder']);
  for (const name of await page.locator('bdi').all()) await expect(name).toHaveCSS('unicode-bidi', 'isolate');
});

const FALLBACK =
  'The invite is not showing yet. If this text stays, turn on JavaScript or use a current browser, then open the link from the message again.';

test.describe('without script', () => {
  test.use({ javaScriptEnabled: false });

  test('the page says what it needs', async ({ page }) => {
    await page.goto('/s#hello');
    await expect(page.getByText(FALLBACK)).toBeVisible();
    expect(await controls(page)).toEqual([]);
  });
});

test('a script that does not load leaves the text for it', async ({ page, errors }) => {
  await page.route('**/strings.js', (route) => route.abort());
  await page.goto('/s#hello');
  await expect(page.getByText(FALLBACK)).toBeHidden();
  await expect(page.getByText(FALLBACK)).toBeVisible();
  errors.length = 0;
});

test('a browser without the hash function leaves the text for it', async ({ page, errors }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, 'subtle', { value: undefined }));
  await page.goto(`/s#${inviteWith()}`);
  await expect(page.getByText(FALLBACK)).toBeVisible();
  expect(await controls(page)).toEqual([]);
  errors.length = 0;
});
