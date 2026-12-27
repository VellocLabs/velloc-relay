// PROTOCOL.md section 1: routes.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { newLegId, newRoom, paths, request, scene } from '../lib/harness.mjs';

describe('1 routes', { concurrency: true }, () => {
  test('1: each of the three routes accepts a WebSocket upgrade', async (t) => {
    const s = scene(t);
    const room = newRoom();
    await s.connect(paths.control(room));
    await s.connect(paths.leg(room, newLegId()));
    await s.connect(paths.consumer(room));
  });

  test('1: a request to a route that is not a WebSocket upgrade is answered 404 with an empty body', async () => {
    const room = newRoom();
    for (const path of [paths.control(room), paths.leg(room, newLegId()), paths.consumer(room)]) {
      for (const method of ['GET', 'POST']) {
        assert.deepEqual(await request(path, { method, upgrade: false }), { status: 404, body: '' }, `${method} ${path}`);
      }
    }
  });

  test('1: an upgrade to a route that is not a WebSocket handshake a relay can complete is answered 404 with an empty body', async () => {
    const room = newRoom();
    const broken = {
      'no Sec-WebSocket-Key': { without: ['Sec-WebSocket-Key'] },
      'no Sec-WebSocket-Version': { without: ['Sec-WebSocket-Version'] },
      'a version other than 13': { headers: { 'Sec-WebSocket-Version': '12' } },
      'another protocol to upgrade to': { headers: { Upgrade: 'h2c' } },
    };
    for (const path of [paths.control(room), paths.leg(room, newLegId()), paths.consumer(room)]) {
      for (const [what, options] of Object.entries(broken)) {
        assert.deepEqual(await request(path, options), { status: 404, body: '' }, `${path} with ${what}`);
      }
    }
  });

  test('1: any other path is answered 404 with an empty body', async () => {
    const { id } = newRoom();
    const leg = newLegId();
    const others = [
      '/',
      '/r',
      `/r/${id}`,
      `/r/${id}/`,
      `/r/${id}/rt/`,
      `/r/${id}/rt/x`,
      `/r/${id}/host`,
      `/r/${id}/host/`,
      `/r/${id}/host/control/`,
      `/r/${id}/host/leg`,
      `/r/${id}/host/leg/`,
      `/r/${id}/host/leg/${leg}/`,
      `/r/${id}/host/rt`,
      `/r/${id}/control`,
      `/x/r/${id}/rt`,
      `//r/${id}/rt`,
      `/R/${id}/rt`,
      `/r/${id}/RT`,
      // A room is 64 lowercase hexadecimal characters.
      `/r/${id.slice(1)}/rt`,
      `/r/${id}0/rt`,
      `/r/${id.toUpperCase()}/rt`,
      `/r/${id.slice(1)}g/rt`,
      `/r/${id.slice(1)}/host/control`,
      // A leg id is 32.
      `/r/${id}/host/leg/${leg.slice(1)}`,
      `/r/${id}/host/leg/${leg}0`,
      `/r/${id}/host/leg/${leg.toUpperCase()}`,
      `/r/${id}/host/leg/${leg.slice(1)}g`,
      // A query string makes a path not match.
      `/r/${id}/rt?`,
      `/r/${id}/rt?x=1`,
      `/r/${id}/host/control?x=1`,
    ];
    for (const path of others) {
      assert.deepEqual(await request(path), { status: 404, body: '' }, `upgrade of ${path}`);
      assert.deepEqual(await request(path, { upgrade: false }), { status: 404, body: '' }, `GET ${path}`);
    }
  });
});
