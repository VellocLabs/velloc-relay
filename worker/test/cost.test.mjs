// What one step costs, counted in the local runtime with counting.mjs: the
// requests to the Worker, the requests to the room (a message is a twentieth
// of one, an alarm that runs is one) and the storage calls that write. Prints
// one line a step.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newKnock, newRoom, paths, request, scene, sleep } from '../../protocol-tests/lib/harness.mjs';
import { startWorker } from '../local.mjs';

// Longer than the time for a first message, so that an alarm set for it would run.
const vars = { FIRST_MESSAGE_MS: 150, CLAIM_MS: 200, ROOM_DIALS: 3 };
const SETTLE = 400;

const count = { W: 0, D: 0, M: 0, A: 0, R: 0 };
const log = (line) => {
  const [, kind] = /cost ([WDMAR])$/.exec(line) ?? [];
  if (kind) count[kind] += 1;
};

// Runs `step` and what follows from it, and checks its cost.
async function cost(what, [worker, room, rows], step, prepare) {
  await prepare?.();
  await sleep(SETTLE);
  const before = { ...count };
  const result = await step();
  await sleep(SETTLE);
  const [W, D, M, A, R] = Object.keys(count).map((kind) => count[kind] - before[kind]);
  const spent = [W, Number((D + A + M / 20).toFixed(2)), R];
  process.stdout.write(`${what}: ${spent.join(' / ')}\n`);
  assert.deepEqual(spent, [worker, room, rows], what);
  return result;
}

describe('cost of a step: Worker requests / room requests / rows', () => {
  test('each step costs what README.md says', async (t) => {
    const worker = await startWorker({ vars, main: 'test/counting.mjs', log });
    process.env.RELAY_URL = worker.url;
    t.after(() => worker.stop());
    const s = scene(t);
    const [room, knock, paused] = [newRoom(), newKnock(), newKnock()];

    let control = await cost('sharer connects', [1, 1.1, 0], () => s.control(room, [knock]));
    const pair = await cost('guest is paired', [2, 2.1, 0], () => s.pair(control, room, knock));
    await cost('100 heartbeats', [0, 0, 0], async () => {
      for (let i = 0; i < 50; i += 1) for (const one of [pair.consumer, control]) await one.expectAlive();
    });
    await cost('20 forwarded messages', [0, 1, 0], async () => {
      for (let i = 0; i < 20; i += 1) await pair.consumer.send(Buffer.from([1]));
    });
    await cost('guest refused, sharer there', [1, 1.05, 0], () => s.refuse(room, newKnock()));
    await cost('sharer never claims', [1, 1.05, 0], async () => {
      const { consumer } = await s.admit(control, room, knock);
      await sleep(vars.CLAIM_MS + 100);
      consumer.close(1000);
    });
    await cost('sharer leaves', [0, 0, 0], () => control.close(1000));
    await cost('guest refused, sharer gone', [1, 1.05, 0], () => s.refuse(room, knock));
    await cost('wrong host token', [1, 1.05, 0], async () => {
      const wrong = await s.connect(paths.control(newRoom()));
      await wrong.sendJson({ t: 'auth', token: newRoom().token });
      await wrong.expectClose(4401);
    });
    await cost('silent connection', [1, 1, 0], async () => {
      const silent = await s.connect(paths.consumer(newRoom()));
      await sleep(vars.FIRST_MESSAGE_MS + 100);
      silent.close(1000);
    });
    control = await cost('sharer connects, first time with a paused share', [1, 1.1, 2], () => s.control(room, [knock], 'control', [paused]));
    await cost('that sharer leaves', [0, 0, 0], () => control.close(1000));
    control = await cost('and connects again', [1, 1.1, 0], () => s.control(room, [knock], 'control', [paused]));

    const looping = newRoom();
    const turn = async () => {
      const one = await s.control(looping);
      one.close(1000);
      await one.expectClose(1000);
    };
    const held = async () => {
      const one = await s.connect(paths.control(looping));
      await one.sendJson({ t: 'auth', token: looping.token });
      assert.equal((await one.next()).code, 4005);
    };
    await cost('20 control connections closed at once', [20, 21, 0], async () => {
      for (let i = 0; i < 20; i += 1) await turn();
    });
    await cost('the 21st', [1, 1.05, 2], held);
    await cost('20 more', [20, 21, 0], async () => {
      for (let i = 0; i < 20; i += 1) await held();
    });
    const often = { 'CF-Connecting-IP': '203.0.113.7' };
    const consumer = paths.consumer(newRoom());
    await cost('10 dials over the limit of an address', [10, 0, 0], async () => {
      for (let i = 0; i < 10; i += 1) assert.equal((await request(consumer, { headers: often })).status, 429);
    }, async () => {
      for (let i = 0; i < vars.ROOM_DIALS; i += 1) await request(consumer, { headers: often });
    });
  });
});
