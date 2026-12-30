// PROTOCOL.md section 2: the control connection.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newKnock, newRoom, paths, profile, scene, sleep } from '../lib/harness.mjs';

// Sends one message each way over a pair and checks it arrives.
async function expectForwarding({ consumer, leg }) {
  await consumer.send(Buffer.from('to the sharer'));
  const up = await leg.next();
  assert.equal(up.kind, 'binary');
  assert.equal(up.data.toString(), 'to the sharer');
  await leg.send(Buffer.from('to the consumer'));
  const down = await consumer.next();
  assert.equal(down.kind, 'binary');
  assert.equal(down.data.toString(), 'to the consumer');
}

describe('2 control connection', { concurrency: true }, () => {
  test('2.1-2.4: the right host token is answered ready', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const control = await s.connect(paths.control(room));
    await control.expectNothing();
    await control.sendJson({ t: 'auth', token: room.token });
    await control.expectJson({ t: 'ready' });
    await control.expectNothing();
  });

  test('2.3: a wrong host token closes 4401', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const control = await s.connect(paths.control(room));
    await control.sendJson({ t: 'auth', token: newRoom().token });
    await control.expectClose(4401);
  });

  test('2.5: the room has no sharer until the first knocks after ready', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const knock = newKnock();
    const control = await s.control(room);
    await s.refuse(room, knock);
    await s.setKnocks(control, [knock]);
    await s.admit(control, room, knock);
  });

  test('2: knocks replaces the whole list of admitted knock values', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [first, second, third] = [newKnock(), newKnock(), newKnock()];
    const control = await s.control(room, [first, second]);
    await s.admit(control, room, first);
    await s.admit(control, room, second);
    await s.refuse(room, third);

    await s.setKnocks(control, [second, third]);
    await s.refuse(room, first);
    await s.admit(control, room, second);
    await s.admit(control, room, third);

    await s.setKnocks(control, []);
    await s.refuse(room, second);
    await s.refuse(room, third);
    await control.expectAlive();
  });

  test('2: removing a hash does not close legs already paired', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const pair = await s.pair(control, room, knock);
    await s.setKnocks(control, [newKnock()]);
    await s.refuse(room, knock);
    await expectForwarding(pair);
    await control.expectNothing();
  });

  test('2, 7: knocks holds at most the limit of entries', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const full = Array.from({ length: profile.knocksPerRoom }, newKnock);
    const control = await s.control(room, full);
    await s.admit(control, room, full.at(-1));

    await s.setKnocks(control, [...full, newKnock()]);
    await control.expectClose(1002);
  });

  test('2: a new authenticated control connection replaces the previous one, which is closed 4409', async (t) => {
    const s = scene(t);
    const { room, knock, control: first } = await s.room();
    const second = await s.control(room, undefined, 'second control');
    await first.expectClose(4409);

    // It starts with an empty list of knock values.
    await s.refuse(room, knock);
    await s.setKnocks(second, [knock]);
    await s.admit(second, room, knock);
  });

  test('2: a control connection that does not authenticate replaces nothing', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const idle = await s.connect(paths.control(room), 'idle control');
    const wrong = await s.connect(paths.control(room), 'wrong control');
    await wrong.sendJson({ t: 'auth', token: newRoom().token });
    await wrong.expectClose(4401);
    await idle.expectAlive();
    await s.admit(control, room, knock);
    await control.expectAlive();
  });

  test('2: replacing the control connection does not affect paired legs', async (t) => {
    const s = scene(t);
    const { room, knock, control: first } = await s.room();
    const pair = await s.pair(first, room, knock);
    const second = await s.control(room, undefined, 'second control');
    await first.expectClose(4409);
    await expectForwarding(pair);

    // The new control connection hears of the end of a leg whose open it
    // never saw.
    pair.consumer.close(1000);
    await second.expectJson({ t: 'closed', leg: pair.legId });
    await pair.leg.expectClose(1000);
  });

  test('2: a waiting leg stays claimable after the control connection is replaced', async (t) => {
    const s = scene(t);
    const { room, knock, control: first } = await s.room();
    const { consumer, legId } = await s.admit(first, room, knock);
    const second = await s.control(room, undefined, 'second control');
    await first.expectClose(4409);
    // The new control connection gets no open for it.
    await second.expectNothing();

    const leg = await s.claim(room, legId);
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
    await expectForwarding({ consumer, leg });
  });

  test('2: when the control connection closes, paired legs keep running and waiting legs stay claimable', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [first, second] = [newKnock(), newKnock()];
    const control = await s.control(room, [first, second]);
    const pair = await s.pair(control, room, first);
    const waiting = await s.admit(control, room, second);

    control.close(1000);
    await control.expectClose(1000);
    await expectForwarding(pair);

    const leg = await s.claim(room, waiting.legId);
    await leg.expectJson({ t: 'paired' });
    await waiting.consumer.expectJson({ t: 'paired' });
    await expectForwarding({ consumer: waiting.consumer, leg });
  });

  test('2: after the control connection closes no consumer is admitted until knocks is sent again', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const [first, second] = [newKnock(), newKnock()];
    const control = await s.control(room, [first, second]);
    // A paired leg keeps the room in use while it has no control connection.
    const pair = await s.pair(control, room, first);
    control.close(1000);
    await control.expectClose(1000);
    await s.refuse(room, second);

    const next = await s.control(room, undefined, 'next control');
    await s.refuse(room, second);
    await s.setKnocks(next, [second]);
    await s.admit(next, room, second);
    await expectForwarding(pair);
  });

  test('2: closed is not sent when no control connection exists', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const pair = await s.pair(control, room, knock);
    control.close(1000);
    await control.expectClose(1000);

    pair.consumer.close(1000);
    await pair.leg.expectClose(1000);
    const next = await s.control(room, [knock], 'next control');
    await next.expectNothing();
  });

  test('2, 7: control connections over the limit are held back with 4005, and the last one before them stays', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const first = control.startedAt;
    let last = control;
    for (let i = 1; i < profile.controlDials; i += 1) {
      const next = await s.control(room, [knock], `control ${i + 1}`);
      await last.expectClose(4409);
      last = next;
    }
    const pair = await s.pair(last, room, knock);
    let wait;
    for (const name of ['the first over the limit', 'another one']) {
      const held = await s.connect(paths.control(room), name);
      await held.sendJson({ t: 'auth', token: room.token });
      const { reason } = await held.expectClose(4005);
      assert.match(reason, /^retry=[1-9][0-9]*$/);
      wait = Number(reason.slice('retry='.length));
      assert.ok(wait * 1000 <= profile.controlWindowMs, reason);
    }
    // Only the holder of the host token is told.
    const stranger = await s.connect(paths.control(room), 'stranger');
    await stranger.sendJson({ t: 'auth', token: newRoom().token });
    await stranger.expectClose(4401);
    const malformed = await s.connect(paths.control(room), 'malformed');
    await malformed.sendJson({ t: 'auth' });
    await malformed.expectClose(1002);

    await expectForwarding(pair);
    await last.expectAlive();
    await sleep(wait * 1000 + 100);
    assert.ok(performance.now() - first >= profile.controlWindowMs - 100);
    const next = await s.control(room, [knock], 'control after the wait');
    await last.expectClose(4409);
    await expectForwarding(pair);
    await next.expectAlive();
  });

  test('2: wrong host tokens do not count toward the limit on control connections', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const attempt = async (_, i) => {
      const wrong = await s.connect(paths.control(room), `wrong control ${i + 1}`);
      await wrong.sendJson({ t: 'auth', token: newRoom().token });
      await wrong.expectClose(4401);
    };
    // As many at a time as may be without a first message.
    for (let done = 0; done <= profile.controlDials; done += profile.pendingHostsPerRoom) {
      await Promise.all(Array.from({ length: profile.pendingHostsPerRoom }, attempt));
    }
    await s.control(room, [newKnock()]);
  });
});
