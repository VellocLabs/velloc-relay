// Launcher of the protocol cases for the Worker: starts it in the local
// runtime with the limits of protocol-tests/profile.json, runs the cases
// against it and exits with their result. It does so twice: as the Worker is
// deployed, and with rooms that forget what they hold in memory before every
// event. Arguments are passed on to the case runner.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { startWorker, varsFromProfile } from './local.mjs';

const tests = new URL('../protocol-tests/', import.meta.url);
const vars = varsFromProfile(JSON.parse(await readFile(new URL('profile.json', tests), 'utf8')));

// Runs the cases against `worker`. Resolves to their exit code.
function runCases(worker) {
  return new Promise((resolve) => {
    const runner = spawn(process.execPath, [fileURLToPath(new URL('run.mjs', tests)), ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: { ...process.env, RELAY_URL: worker.url },
    });
    runner.on('error', (error) => {
      process.stderr.write(`${error.message}\n`);
      resolve(1);
    });
    runner.on('exit', (code) => resolve(code ?? 1));
  });
}

for (const forgetful of [false, true]) {
  process.stdout.write(`# the Worker${forgetful ? ', forgetting its memory before every event' : ''}\n`);
  const worker = await startWorker({ vars, forgetful });
  const code = await runCases(worker);
  await worker.stop();
  if (code !== 0) process.exit(code);
}
