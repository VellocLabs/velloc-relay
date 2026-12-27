#!/usr/bin/env node
// Command-line entry: runs the Worker on this machine in the local runtime.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { startWorker, varsFromProfile } from './local.mjs';

const USAGE = `Usage: node worker/start.mjs [options]

  --port <number>   port to listen on, on 127.0.0.1 (default 8787; 0 picks a
                    free one)
  --limits <file>   JSON file overriding limits of PROTOCOL.md section 7,
                    in the form of protocol-tests/profile.json
  --quiet           do not show what the Worker logs
  --help            show this text
`;

let options;
try {
  ({ values: options } = parseArgs({
    options: {
      port: { type: 'string', default: '8787' },
      limits: { type: 'string' },
      quiet: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  }));
} catch (error) {
  process.stderr.write(`${error.message}\n\n${USAGE}`);
  process.exit(2);
}

if (options.help) {
  process.stdout.write(USAGE);
  process.exit(0);
}

const port = Number(options.port);
if (!/^\d+$/.test(options.port) || port > 65535) {
  process.stderr.write(`--port must be a number from 0 to 65535\n\n${USAGE}`);
  process.exit(2);
}

let worker;
try {
  const vars = options.limits ? varsFromProfile(JSON.parse(await readFile(options.limits, 'utf8'))) : {};
  const log = options.quiet ? undefined : (line) => process.stdout.write(`${line}\n`);
  worker = await startWorker({ vars, port, log });
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

process.stdout.write(`relay listening on ${worker.url}\n`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    worker.stop().then(() => process.exit(0));
  });
}
