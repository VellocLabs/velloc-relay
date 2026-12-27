// Runs every case against the relay at RELAY_URL and exits with the result.
// It does not start a relay: the launcher of each implementation does, with
// the limits of profile.json. Arguments are passed on to `node --test`.
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

if (!process.env.RELAY_URL) {
  process.stderr.write('RELAY_URL must hold the WebSocket address of the relay under test\n');
  process.exit(2);
}

const directory = new URL('cases/', import.meta.url);
const files = (await readdir(directory))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => fileURLToPath(new URL(name, directory)));

const runner = spawn(process.execPath, ['--test', ...process.argv.slice(2), ...files], { stdio: 'inherit' });
runner.on('error', (error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
runner.on('exit', (code) => process.exit(code ?? 1));
