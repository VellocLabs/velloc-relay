// Runs the Worker on this machine in workerd, the runtime the platform uses,
// from the same wrangler.jsonc a deploy reads. Used by the tests and by
// `npm start`.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { settingName } from './src/limits.mjs';

const require = createRequire(import.meta.url);
// The bundler as a program: on Windows its script cannot be started.
const esbuild = process.platform === 'win32' ? '@esbuild/win32-x64/esbuild.exe' : 'esbuild/bin/esbuild';
const here = fileURLToPath(new URL('.', import.meta.url));

// Removes the comments of JSON with comments.
export function stripComments(text) {
  return text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) => (match.startsWith('"') ? match : ''));
}

// The environment variables that set the limits in `profile`, an object in
// the form of protocol-tests/profile.json.
export function varsFromProfile(profile) {
  return Object.fromEntries(Object.entries(profile).map(([limit, value]) => [settingName(limit), value]));
}

// A new directory for the files of one run of the runtime, which include the
// storage of every room. Nothing in them has to last, and a slow disk under
// them holds up all rooms at once, so they go where the system keeps files in
// memory if it has such a place.
async function scratchDirectory() {
  for (const parent of ['/dev/shm', tmpdir()]) {
    try {
      return await mkdtemp(join(parent, 'velloc-relay-worker-'));
    } catch {
      // Not there or not writable: try the next place.
    }
  }
  throw new Error('no directory for temporary files could be made');
}

// Starts the Worker and resolves once it listens.
//
//   vars       environment variables that override those of wrangler.jsonc.
//   port       TCP port on 127.0.0.1; 0 picks a free one.
//   main       the module to run instead of the deployed one, such as
//              test/forgetful.mjs.
//   log        called with each line the Worker logs.
//
// Resolves to { port, url, stop }: the port in use, the WebSocket address of
// the relay, and a function that stops the runtime and removes its files.
export async function startWorker({ vars = {}, port = 0, main = 'src/index.mjs', log = () => {} } = {}) {
  const directory = await scratchDirectory();
  const remove = () => rm(directory, { recursive: true, force: true });
  try {
    const envFile = join(directory, 'vars.env');
    await writeFile(envFile, Object.entries(vars).map(([name, value]) => `${name}=${value}\n`).join(''));

    // What a deploy reads, except for a setting of the deploy itself that the
    // runtime does not know.
    const settings = JSON.parse(stripComments(await readFile(join(here, 'wrangler.jsonc'), 'utf8')));
    settings.main = join(here, main);
    delete settings.durable_objects.code_update_strategy;
    const config = join(directory, 'wrangler.json');
    await writeFile(config, JSON.stringify(settings));

    const runtime = spawn(
      require('workerd').default,
      ['serve', config, '--socket-addr', `http=127.0.0.1:${port}`, '--control-fd', '3', '--env-file', envFile, '--data-dir', join(directory, 'state')],
      {
        cwd: here,
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, WORKERD_ESBUILD: require.resolve(esbuild) },
      },
    );
    const output = [];
    for (const stream of [runtime.stdout, runtime.stderr]) {
      createInterface({ input: stream }).on('line', (line) => {
        output.push(line);
        if (output.length > 200) output.shift();
        log(line);
      });
    }
    // A runtime that could not be started reports an error and no exit.
    const exited = new Promise((resolve) => {
      runtime.once('exit', resolve);
      runtime.once('error', resolve);
    });
    const stop = async () => {
      // Nothing the runtime holds is kept, so it is not given time to wind
      // down its connections.
      runtime.kill('SIGKILL');
      await exited;
      await remove();
    };

    // The runtime writes one line of JSON to the control descriptor for each
    // address it listens on.
    const listening = new Promise((resolve, reject) => {
      createInterface({ input: runtime.stdio[3] }).on('line', (line) => {
        const message = JSON.parse(line);
        if (message.event === 'listen' && message.socket === 'http') resolve(message.port);
      });
      runtime.once('error', reject);
      runtime.once('exit', (code) => reject(new Error(`workerd exited with ${code} before it listened:\n${output.join('\n')}`)));
    });
    try {
      const bound = await listening;
      return { port: bound, url: `ws://127.0.0.1:${bound}`, stop };
    } catch (error) {
      await stop();
      throw error;
    }
  } catch (error) {
    await remove();
    throw error;
  }
}
