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

// Runs the cases against `worker`. Resolves to their exit code and output.
function runCases(worker) {
  return new Promise((resolve) => {
    const output = [];
    const runner = spawn(process.execPath, [fileURLToPath(new URL('run.mjs', tests)), ...process.argv.slice(2)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, RELAY_URL: worker.url },
    });
    for (const stream of [runner.stdout, runner.stderr]) stream.on('data', (chunk) => output.push(chunk));
    runner.on('error', (error) => resolve({ code: 1, output: `${error.message}\n` }));
    runner.on('close', (code) => resolve({ code: code ?? 1, output: Buffer.concat(output) }));
  });
}

// Both at the same time; each result is shown whole.
const codes = await Promise.all(
  ['src/index.mjs', 'test/forgetful.mjs'].map(async (main) => {
    const worker = await startWorker({ vars, main });
    const { code, output } = await runCases(worker);
    await worker.stop();
    process.stdout.write(`# the Worker, ${main}\n`);
    process.stdout.write(output);
    return code;
  }),
);
process.exitCode = codes.find((code) => code !== 0) ?? 0;
