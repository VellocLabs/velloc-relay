// Launcher of the protocol cases for the development relay: starts the relay
// with the limits of protocol-tests/profile.json, runs the cases against it
// and exits with their result. Arguments are passed on to the case runner.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { createRelay } from './relay.mjs';

const tests = new URL('../protocol-tests/', import.meta.url);
const profile = JSON.parse(await readFile(new URL('profile.json', tests), 'utf8'));

const relay = await createRelay({ port: 0, limits: profile });

const runner = spawn(process.execPath, [fileURLToPath(new URL('run.mjs', tests)), ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, RELAY_URL: relay.url },
});

runner.on('error', async (error) => {
  process.stderr.write(`${error.message}\n`);
  await relay.close();
  process.exit(1);
});
runner.on('exit', async (code) => {
  await relay.close();
  process.exit(code ?? 1);
});
