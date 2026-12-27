// PROTOCOL.md section 6: the heartbeat.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newLegId, newRoom, paths, scene } from '../lib/harness.mjs';

describe('6 heartbeat', { concurrency: true }, () => {
  test('6: ping is answered pong on a control connection before and after auth, and is not a first message', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const control = await s.connect(paths.control(room));
    await control.expectAlive();
    await control.expectAlive();
    // `auth` is still the first message.
    await control.sendJson({ t: 'auth', token: room.token });
    await control.expectJson({ t: 'ready' });
    await control.expectAlive();
    await control.sendJson({ t: 'knocks', set: [] });
    await control.expectAlive();
  });

  test('6: ping is answered pong on a consumer connection at every stage and never reaches the sharer', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const consumer = await s.connect(paths.consumer(room));
    await consumer.expectAlive();
    // `knock` is still the first message.
    await consumer.sendJson({ t: 'knock', value: knock.value });
    const open = await control.json();
    // Between knock and paired the heartbeat is not a protocol error.
    await consumer.expectAlive();
    await consumer.expectAlive();
    const leg = await s.claim(room, open.leg);
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
    await consumer.expectAlive();
    await leg.expectNothing();
    await control.expectNothing();
  });

  test('6: ping is answered pong on a leg connection before and after pairing and never reaches the consumer', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    const leg = await s.connect(paths.leg(room, legId));
    await leg.expectAlive();
    // `auth` is still the first message.
    await leg.sendJson({ t: 'auth', token: room.token });
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
    await leg.expectAlive();
    await consumer.expectNothing();
  });

  test('6: ping is answered pong on connections the relay will not accept further', async (t) => {
    const s = scene(t);
    const room = newRoom();
    const consumer = await s.connect(paths.consumer(room));
    const leg = await s.connect(paths.leg(room, newLegId()));
    await consumer.expectAlive();
    await leg.expectAlive();
  });

  test('6: a heartbeat between forwarded messages is answered and leaves their order alone', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg } = await s.pair(control, room, knock);
    await Promise.all([consumer.send(Buffer.from('one')), consumer.send('ping'), consumer.send(Buffer.from('two'))]);
    assert.equal(await consumer.text(), 'pong');
    for (const expected of ['one', 'two']) {
      const event = await leg.next();
      assert.equal(event.kind, 'binary');
      assert.equal(event.data.toString(), expected);
    }
    await leg.expectNothing();
  });
});
