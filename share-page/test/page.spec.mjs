import { codeFor } from './codes.mjs';
import { AGENTS, expect, inSeconds, inviteWith, settle, test } from './fixtures.mjs';

const OPEN = 'Open in Velloc Code';
const COPY = 'Copy invite';
const WINDOWS = 'Download for Windows';
const UBUNTU = 'Download for Ubuntu';
const DOWNLOADS = 'Other versions and systems';
const HELP = "Invite didn't appear in Velloc Code?";
const GET = 'Get Velloc Code';
const WHAT = "Use Mira's models in Velloc Code, without an API key of your own.";
const UNCHECKED = 'Details come from the invite, the name from the sender. Accept only from people you know.';
const PRIVACY =
  'This page reads the invite in your browser and sends it nowhere. Velloc Code checks whether it is still available when you accept.';
const ABOUT = ['About Velloc Code', 'Velloc Code is an AI coding agent that runs on your computer.', GET];

test.use({ userAgent: AGENTS.windows });

const set = (name, value) => `Object.defineProperty(navigator, '${name}', { get: () => (${JSON.stringify(value)}) });`;

/** All text of the page, one entry per line. */
const lines = async (page) => (await page.locator('main').innerText()).split('\n').map((line) => line.trim()).filter(Boolean);

/** The names of everything on the page that can be acted on and is not folded away. */
const controls = async (page) =>
  (await page.locator('a, button, input, textarea, select, form, iframe, summary, [tabindex], [onclick]').filter({ visible: true }).allInnerTexts()).map((text) =>
    text.trim(),
  );

/** The value of each fact, by its label. */
const facts = (page) =>
  page.locator('dl').evaluate((list) => {
    const texts = (tag) => [...list.querySelectorAll(tag)].map((each) => each.textContent.replaceAll('\u202f', ' '));
    const values = texts('dd');
    return Object.fromEntries(texts('dt').map((label, i) => [label, values[i]]));
  });

test('computer: shows the invite and both ways to use it', async ({ page, load }) => {
  await page.clock.setFixedTime('2027-01-04T12:00:00Z');
  await load(inviteWith({ n: 'Mira', m: ['Alder Large', 'Alder Small'], mc: 5, a: 123_456, p: 3, u: Date.UTC(2027, 0, 9, 17, 5) / 1000 }));
  expect(await lines(page)).toEqual([
    'Velloc Code',
    'M',
    'Mira is sharing AI models with you',
    WHAT,
    'Models',
    'Alder Large, Alder Small and 3 more',
    'Daily allowance',
    'About $12.3456',
    'Accept by',
    'January 9, 2027',
    UNCHECKED,
    'Already have Velloc Code?',
    'Look at the invite and accept it in the app.',
    OPEN,
    'Your browser asks for permission first. Nothing is added until you accept in Velloc Code.',
    'New to Velloc Code?',
    'An AI coding agent for your computer.',
    WINDOWS,
    'Install and start Velloc Code.',
    'This invite appears by itself.',
    DOWNLOADS,
    HELP,
    PRIVACY,
  ]);
  expect(await controls(page)).toEqual([OPEN, WINDOWS, DOWNLOADS, HELP]);
  const downloads = page.getByRole('link', { name: DOWNLOADS });
  await expect(downloads).toHaveAttribute('href', 'https://velloc.app/download/');
  await expect(downloads).toHaveAttribute('target', '_blank');
  await expect(page).toHaveTitle('Velloc Code invite');
});

test('the help is folded and holds the copy button', async ({ page, load }) => {
  await load(inviteWith());
  await expect(page.getByRole('button', { name: COPY })).toBeHidden();
  await page.locator('summary').click();
  await expect(page.getByRole('button', { name: COPY })).toBeVisible();
  expect(await page.locator('details li').allTextContents()).toEqual([
    'If you just installed Velloc Code, come back here and choose Open in Velloc Code.',
    'Open the link from the message in a regular browser such as Edge or Chrome. Browsers built into chat apps often cannot start Velloc Code.',
    'Update Velloc Code if it is old, then try again.',
    'Or copy the invite, then close Velloc Code and start it again. It finds the invite when it starts.',
  ]);
});

const INSTALLERS = {
  windows: [WINDOWS, 'https://velloc.app/client-download/VellocSetup-beta.exe'],
  ubuntu: [UBUNTU, 'https://github.com/VellocLabs/velloc-chromium/releases/download/ubuntu-latest/velloc-beta_amd64.deb'],
};
for (const [system, [label, address]] of Object.entries(INSTALLERS)) {
  test.describe(system, () => {
    test.use({ userAgent: AGENTS[system] });

    test('offers the one download for this system', async ({ page, load }) => {
      await load(inviteWith());
      expect(await controls(page)).toEqual([OPEN, label, DOWNLOADS, HELP]);
      const installer = page.getByRole('link', { name: label, exact: true });
      await expect(installer).toHaveAttribute('href', address);
      await expect(installer).not.toHaveAttribute('target');
    });
  });
}

for (const [system, title] of [
  ['mac', 'Velloc Code is not available for Mac yet'],
  ['other', 'Velloc Code is not available for this system'],
]) {
  test.describe(system, () => {
    test.use({ userAgent: AGENTS[system] });

    test('offers no download and says where Velloc Code runs', async ({ page, load }) => {
      await page.addInitScript(set('maxTouchPoints', 0));
      await load(inviteWith());
      expect(await controls(page)).toEqual([OPEN, DOWNLOADS, HELP]);
      const shown = await lines(page);
      expect(shown).toContain(title);
      expect(shown).toContain('It runs on Windows and Ubuntu. Open this link on a computer that has one of them.');
      expect(shown.join('\n')).not.toContain('Download');
    });
  });
}

test('the smallest invite', async ({ page, load }) => {
  await load(inviteWith({ n: 'M', m: [], mc: 0, a: 0, p: 1 }));
  expect(await facts(page)).toMatchObject({ Models: '0 models', 'Daily allowance': 'About $0.00' });
});

test('one model, and the largest date', async ({ page, load }) => {
  await load(inviteWith({ m: ['Alder'], mc: 1, a: 100_000_000, u: 2 ** 40 }));
  const shown = await facts(page);
  expect(shown).toMatchObject({ Models: 'Alder', 'Daily allowance': 'About $10,000.00' });
  expect(shown['Accept by']).toMatch(/36812/);
});

test('a budget is named as one, and nothing is said of a day', async ({ page, load }) => {
  await load(inviteWith({ a: 30_000, b: true }));
  const shown = await facts(page);
  expect(shown).toMatchObject({ Budget: 'About $3.00' });
  expect(shown).not.toHaveProperty('Daily allowance');
});

const UNREADABLE = {
  notAnInvite: ['hello'],
  incomplete: [inviteWith().slice(0, 60)],
  invalid: [`vshare1.${codeFor('{}')}`],
  'no code': [undefined, '/s'],
  'no code, bare address': [undefined, '/'],
  'no code, empty fragment': [undefined, '/s#'],
};
for (const [result, [fragment, path]] of Object.entries(UNREADABLE)) {
  test(`not a complete invite (${result}): asks for the link again`, async ({ page, load, opened }) => {
    await load(fragment, path);
    expect(await lines(page)).toEqual([
      'Velloc Code',
      'This link is not a complete invite',
      'Part of it is missing. Ask the person who sent it to copy the whole link and send it again.',
      ...ABOUT,
    ]);
    expect(await controls(page)).toEqual([GET]);
    await expect(page.getByRole('link', { name: GET })).toHaveAttribute('href', 'https://velloc.app/download/');
    await settle(page);
    expect(opened).toEqual([]);
  });
}

test('newer version: says to update and keeps the invite', async ({ page, load, opened }) => {
  await load('vshare2.abc0');
  expect(await lines(page)).toEqual(['Velloc Code', 'This invite was made by a newer Velloc Code', 'Update Velloc Code to use it.', COPY]);
  expect(await controls(page)).toEqual([COPY]);
  await settle(page);
  expect(opened).toEqual([]);
});

const EXPIRED = {
  'the use-by time': { u: Date.UTC(2027, 0, 3, 12) / 1000 },
  'the end of sharing': { u: Date.UTC(2027, 0, 3, 12) / 1000, e: Date.UTC(2027, 0, 3, 13) / 1000 },
};
for (const [reason, changes] of Object.entries(EXPIRED)) {
  test(`expired by ${reason}: says since when and whom to ask`, async ({ page, load, opened }) => {
    await page.clock.setFixedTime('2027-01-04T12:00:00Z');
    await load(inviteWith({ n: 'Mira', ...changes }));
    expect(await lines(page)).toEqual([
      'Velloc Code',
      'This invite from Mira is out of date',
      'It had to be accepted by January 3, 2027. Ask Mira for a new one.',
      ...ABOUT,
    ]);
    expect(await controls(page)).toEqual([GET]);
    await settle(page);
    expect(opened).toEqual([]);
  });
}

test.describe('Chinese', () => {
  test.use({ locale: 'zh-CN' });

  test('the page is in Chinese, with its dates and amounts', async ({ page, load }) => {
    await page.clock.setFixedTime('2027-01-04T12:00:00Z');
    await load(inviteWith({ n: 'Mira', m: ['Alder Large', 'Alder Small'], mc: 5, a: 50_000, u: Date.UTC(2027, 0, 15, 12) / 1000, w: ['system', 'country'] }));
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page).toHaveTitle('Velloc Code 邀请');
    await expect(page.locator('h1')).toHaveText('Mira 把 AI 模型共享给你用');
    expect(await controls(page)).toEqual(['在 Velloc Code 中打开', '下载 Windows 版', '其他版本和系统', '邀请没有在 Velloc Code 里出现？']);
    expect(await facts(page)).toEqual({
      模型: 'Alder Large、Alder Small，另有 3 个',
      每日用量: '约 $5.00',
      接受期限: '2027年1月15日前',
      'Mira 会看到': '你的操作系统、你所在的国家',
    });
  });

  test('a budget is named as one in Chinese', async ({ page, load }) => {
    await load(inviteWith({ a: 30_000, b: true }));
    const shown = await facts(page);
    expect(shown).toMatchObject({ 预算: '约 $3.00' });
    expect(shown).not.toHaveProperty('每日用量');
  });

  test('the other states are in Chinese', async ({ page, load }) => {
    for (const [fragment, heading] of [
      ['hello', '这条链接不是完整的邀请'],
      ['vshare2.abc0', '这个邀请来自更新版本的 Velloc Code'],
      [inviteWith({ n: 'Mira', u: inSeconds(-60) }), 'Mira 的这个邀请已经过期'],
    ]) {
      await page.goto('about:blank');
      await load(fragment);
      await expect(page.locator('h1')).toHaveText(heading);
    }
  });
});

for (const [languages, title, date] of [
  [['fr-FR'], 'Velloc Code invite', 'January 15, 2100'],
  [['fr-FR', 'zh-TW', 'en-US'], 'Velloc Code 邀请', '2100年1月15日前'],
  [['en-GB', 'zh-CN'], 'Velloc Code invite', '15 January 2100'],
  [[], 'Velloc Code invite', 'January 15, 2100'],
  [['en-US@posix'], 'Velloc Code invite', 'January 15, 2100'],
]) {
  test(`the first language the page has is used (${languages.join(', ') || 'none'})`, async ({ page, load }) => {
    await page.addInitScript(set('languages', languages));
    await load(inviteWith({ u: Date.UTC(2100, 0, 15, 12) / 1000 }));
    await expect(page).toHaveTitle(title);
    await expect(page.locator('dd').nth(2)).toHaveText(date);
  });
}

test('both languages have the same texts', async ({ page, load }) => {
  await load();
  const [en, zh] = await page.evaluate(async () => {
    const { catalogs } = await import('/strings.js');
    return [catalogs.en, catalogs.zh].map((catalog) => Object.entries(catalog).map(([key, text]) => [key, typeof text, text.length > 0]));
  });
  expect(zh).toEqual(en);
});

const PHONES = {
  'an Android phone': { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' },
  'an Android tablet': { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
  'an iPhone': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' },
  'a browser that says it is mobile': { script: set('userAgentData', { mobile: true }) },
  'an Android tablet that asks for desktop sites': { userAgent: AGENTS.ubuntu, script: set('platform', 'Linux armv81') + set('maxTouchPoints', 5) },
  'a tablet that presents itself as a desktop': { script: set('platform', 'MacIntel') + set('maxTouchPoints', 5) },
};
for (const [device, { userAgent, script }] of Object.entries(PHONES)) {
  test.describe(device, () => {
    if (userAgent) test.use({ userAgent });

    test('phone: shows the invite and no way to open it here', async ({ page, load, opened }) => {
      if (script) await page.addInitScript(script);
      await load(inviteWith({ n: 'Mira' }));
      const shown = await lines(page);
      expect(shown[2]).toBe('Mira is sharing AI models with you');
      expect(shown.slice(-4)).toEqual([
        'Velloc Code runs on a computer',
        'Open this link on the computer where you want to use it. You can copy it and send it to yourself.',
        COPY,
        PRIVACY,
      ]);
      expect(await controls(page)).toEqual([COPY]);
      await settle(page);
      expect(opened).toEqual([]);
    });
  });
}

test('says what the sharer asks for, and nothing when they ask for nothing', async ({ page, load }) => {
  await load(inviteWith({ n: 'Mira', w: ['system', 'device', 'country', 'ip'] }));
  const label = 'Mira will see';
  expect((await facts(page))[label]).toBe('your operating system, a code for your computer, your country, your IP address');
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
  await expect(page.locator('h1')).toHaveText([`${sharer} is sharing AI models with you`]);
  expect(await page.locator('dl bdi').allTextContents()).toEqual(models);
  await expect(page.locator('#page :is(script, img, b)')).toHaveCount(0);
  await expect(page.locator('h2')).toHaveCount(2);
  await settle(page);
  expect(await page.evaluate(() => window.ran)).toBeUndefined();
});

for (const [sharer, letter] of [
  ['Mira', 'M'],
  ['  (zed)', 'z'],
  ['米拉', '米'],
  ['🌲🌳', '🌲'],
]) {
  test(`the picture of ${sharer} is ${letter}`, async ({ page, load }) => {
    await load(inviteWith({ n: sharer }));
    await expect(page.locator('.avatar')).toHaveText(letter);
    await expect(page.locator('.avatar')).toHaveAttribute('aria-hidden', 'true');
  });
}

test('every name is in its own direction-isolated element', async ({ page, load }) => {
  await load(inviteWith({ n: 'נועה', m: ['شجرة', 'Alder'], mc: 2 }));
  expect(await page.locator('bdi').allTextContents()).toEqual(['נועה', 'נועה', 'شجرة', 'Alder']);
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
