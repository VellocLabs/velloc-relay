// What leaves the page and what stays behind.

import { readFile } from 'node:fs/promises';
import { AGENTS, answerDownloads, expect, inviteWith, settle, test } from './fixtures.mjs';

const OWN_FILES = ['/copy.js', '/icon.svg', '/invite.js', '/main.js', '/open.js', '/phone.js', '/s', '/strings.js', '/style.css', '/view.js'];

test.use({ userAgent: AGENTS.windows });

test('the page requests its own files, stores nothing and registers nothing', async ({ page, load, context, baseURL }) => {
  const requests = [];
  context.on('request', (request) => requests.push(request));
  const fragment = inviteWith({ m: ['<img src=https://example.com/x.png>'], mc: 1 });
  await load(fragment);
  await settle(page);
  await page.locator('summary').click();
  await page.getByRole('button', { name: 'Copy invite' }).click();
  await expect(page.getByRole('status')).not.toBeEmpty();
  await page.getByRole('button', { name: 'Open in Velloc Code' }).click();
  await settle(page);

  const code = fragment.slice('vshare1.'.length);
  for (const request of requests) {
    const url = new URL(request.url());
    expect(url.origin).toBe(baseURL);
    expect(OWN_FILES).toContain(url.pathname);
    expect(url.search).toBe('');
    expect(request.method()).toBe('GET');
    expect(JSON.stringify(await request.allHeaders())).not.toContain(code.slice(0, 20));
  }
  const asked = requests.map((request) => `${new URL(request.url()).pathname} (${request.resourceType()})`);
  const path = (entry) => entry.split(' ')[0];
  expect(asked.filter((entry) => asked.filter((other) => path(other) === path(entry)).length > 1)).toEqual([]);

  expect(await context.cookies()).toEqual([]);
  expect(
    await page.evaluate(async () => ({
      cookie: document.cookie,
      local: localStorage.length,
      session: sessionStorage.length,
      databases: await indexedDB.databases(),
      caches: await caches.keys(),
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    })),
  ).toEqual({ cookie: '', local: 0, session: 0, databases: [], caches: [], workers: 0 });
});

test('the download asks for the installer and says nothing about the invite', async ({ page, load, context, errors }) => {
  await answerDownloads(page);
  const fragment = inviteWith();
  await load(fragment);
  await settle(page);
  const requests = [];
  context.on('request', (request) => requests.push(request));
  await page.getByRole('link', { name: 'Download for Windows' }).click();
  await expect(page.getByRole('status')).not.toBeEmpty();
  expect(requests.map((request) => request.url())).toEqual(['https://velloc.app/client-download/VellocSetup-beta.exe']);
  const headers = await requests[0].allHeaders();
  expect(headers.referer).toBeUndefined();
  expect(JSON.stringify(headers)).not.toContain(fragment.slice(8, 28));
  errors.length = 0; // A browser may report the navigation that became a download.
});

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store, no-transform',
};

test('every response has the headers', async ({ request, baseURL }) => {
  for (const path of [...OWN_FILES, '/', '/s?x=1', '/index.html', `${baseURL}//`, '/nothing-here', '/no/such/file.js']) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers(), path).toMatchObject(HEADERS);
  }
});

test('the policy keeps inline script and other origins out', async ({ page, load, errors }) => {
  await load(inviteWith());
  const blocked = await page.evaluate(async () => {
    const blocked = [];
    document.addEventListener('securitypolicyviolation', (event) => blocked.push(event.effectiveDirective));
    const script = document.createElement('script');
    script.textContent = 'window.ran = 1';
    const image = document.createElement('img');
    image.src = 'https://example.com/x.png';
    document.body.append(script, image);
    await fetch('/s').catch(() => {});
    await new Promise((done) => setTimeout(done, 200));
    return { blocked: blocked.sort(), ran: window.ran };
  });
  expect(blocked).toEqual({ blocked: ['connect-src', 'img-src', 'script-src-elem'], ran: undefined });
  errors.length = 0; // The browser reports each of these as an error.
});

test('the HTML holds no inline script, style or address of another origin', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
  expect(html).not.toMatch(/<style|\sstyle=|\son\w+=/);
  expect(html).not.toMatch(/(src|href)="(?!\/[^/])/);
});
