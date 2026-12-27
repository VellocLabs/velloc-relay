// Serves the directory the way the static host does: a path without a file
// gets index.html, and every response carries the headers of `_headers`.
//
//   node test/server.mjs [port]

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

/**
 * The rules of a `_headers` file: a line that is not indented is a path, in
 * which `*` stands for anything, and the indented lines after it are headers.
 */
function parseHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\s/.test(line)) {
      const colon = line.indexOf(':');
      rules.at(-1).headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
    } else {
      const pattern = line.trim().split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
      rules.push({ path: new RegExp(`^${pattern.join('.*')}$`), headers: [] });
    }
  }
  return rules;
}

async function fileFor(path) {
  // `path` comes from a parsed URL and starts with a slash, so it holds no
  // `..` segments. An encoded one names no file.
  if (!path.endsWith('/')) {
    try {
      return { type: TYPES[extname(path)] ?? 'application/octet-stream', body: await readFile(join(ROOT, path)) };
    } catch {
      // Falls through to the page.
    }
  }
  return { type: TYPES['.html'], body: await readFile(join(ROOT, 'index.html')) };
}

const rules = parseHeaders(await readFile(join(ROOT, '_headers'), 'utf8'));

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  for (const rule of rules) {
    if (!rule.path.test(path)) continue;
    for (const [name, value] of rule.headers) response.appendHeader(name, value);
  }
  const { type, body } = await fileFor(path);
  response.setHeader('Content-Type', type);
  response.end(body);
});

const port = Number(process.argv[2] ?? 4173);
server.listen(port, 'localhost', () => console.log(`http://localhost:${port}/s`));
