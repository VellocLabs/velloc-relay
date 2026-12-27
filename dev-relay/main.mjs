#!/usr/bin/env node
// Command-line entry of the development relay.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { createRelay } from './relay.mjs';

const USAGE = `Usage: node dev-relay/main.mjs [options]

  --port <number>   port to listen on (default 8787; 0 picks a free one)
  --host <address>  address to listen on (default 127.0.0.1)
  --limits <file>   JSON file overriding limits of PROTOCOL.md section 7,
                    in the form of protocol-tests/profile.json
  --quiet           do not log
  --help            show this text
`;

let options;
try {
  ({ values: options } = parseArgs({
    options: {
      port: { type: 'string', default: '8787' },
      host: { type: 'string', default: '127.0.0.1' },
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

let relay;
try {
  const limits = options.limits ? JSON.parse(await readFile(options.limits, 'utf8')) : undefined;
  const log = options.quiet ? undefined : (line) => process.stdout.write(`${line}\n`);
  relay = await createRelay({ port, host: options.host, limits, log });
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

if (!options.quiet) process.stdout.write(`relay listening on ${relay.url}\n`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    relay.close().then(() => process.exit(0));
  });
}
