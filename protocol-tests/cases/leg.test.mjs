// PROTOCOL.md section 4: the leg, and the `closed` message of section 2.
import { describe, test } from 'node:test';

import { newLegId, newRoom, paths, scene } from '../lib/harness.mjs';

describe('4 leg', { concurrency: true }, () => {
  test('4.1-4.4: the right host token on a waiting leg pairs it and paired goes to both sides', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    const leg = await s.connect(paths.leg(room, legId));
    await leg.expectNothing();
    await consumer.expectNothing();
    await leg.sendJson({ t: 'auth', token: room.token });
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
  });

  test('4.3: a wrong host token closes 4401 and leaves the leg waiting', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, legId } = await s.admit(control, room, knock);
    const wrong = await s.connect(paths.leg(room, legId), 'leg with a wrong token');
    await wrong.sendJson({ t: 'auth', token: newRoom().token });
    await wrong.expectClose(4401);
    await consumer.expectNothing();

    const leg = await s.claim(room, legId);
    await leg.expectJson({ t: 'paired' });
    await consumer.expectJson({ t: 'paired' });
  });

  test('4.3: an unknown leg closes 4404', async (t) => {
    const s = scene(t);
    const { room } = await s.room();
    const leg = await s.claim(room, newLegId());
    await leg.expectClose(4404);

    // Also in a room nothing else is connected to.
    const empty = newRoom();
    const lone = await s.claim(empty, newLegId());
    await lone.expectClose(4404);
  });

  test('4.3: a leg of another room closes 4404', async (t) => {
    const s = scene(t);
    const here = await s.room();
    const there = await s.room();
    const { consumer, legId } = await s.admit(here.control, here.room, here.knock);
    const stray = await s.claim(there.room, legId);
    await stray.expectClose(4404);
    await consumer.expectNothing();
  });

  test('4.3: an already claimed leg closes 4404 and the pair is not affected', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg, legId } = await s.pair(control, room, knock);
    const second = await s.claim(room, legId, 'second claim');
    await second.expectClose(4404);
    await consumer.expectAlive();
    await leg.expectAlive();
    await control.expectNothing();
  });

  test('4.3: the token is checked before the leg: a wrong token on an unknown leg closes 4401', async (t) => {
    const s = scene(t);
    const { room } = await s.room();
    const leg = await s.connect(paths.leg(room, newLegId()));
    await leg.sendJson({ t: 'auth', token: newRoom().token });
    await leg.expectClose(4401);
  });

  test('2: closed is sent once when the consumer of a paired leg leaves', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg, legId } = await s.pair(control, room, knock);
    consumer.close(1000);
    await control.expectJson({ t: 'closed', leg: legId });
    await leg.expectClose(1000);
    await control.expectNothing();
  });

  test('2: closed is sent once when the sharer closes a paired leg', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    const { consumer, leg, legId } = await s.pair(control, room, knock);
    leg.close(1000);
    await control.expectJson({ t: 'closed', leg: legId });
    await consumer.expectClose(1000);
    await control.expectNothing();
  });

  test('2: closed is sent once when the consumer leaves before the claim, and the leg is then unknown', async (t) => {
    const s = scene(t);
    const { room, knock, control } = await s.room();
    for (const leave of [(consumer) => consumer.close(1000), (consumer) => consumer.drop()]) {
      const { consumer, legId } = await s.admit(control, room, knock);
      leave(consumer);
      await control.expectJson({ t: 'closed', leg: legId });
      const leg = await s.claim(room, legId);
      await leg.expectClose(4404);
      await control.expectNothing();
    }
  });
});
