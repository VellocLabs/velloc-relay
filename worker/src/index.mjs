// The relay of PROTOCOL.md as a Cloudflare Worker. The Worker checks the
// route, turns away an address that dials too often (door.mjs) and hands the
// upgrade to the Durable Object of the room; everything else about a room
// happens in room.mjs.
import { Door } from './door.mjs';
import { limitsFrom } from './limits.mjs';
import { matchRoute } from './routes.mjs';

export { Room } from './room.mjs';

const door = new Door();

const unavailable = () => new Response(null, { status: 503 });

export default {
  async fetch(request, env) {
    const route = matchRoute(request);
    if (!route) return new Response(null, { status: 404 });
    let limits;
    try {
      // Rooms cannot work with settings that are not valid, so nothing is
      // served with them.
      limits = limitsFrom(env);
    } catch (error) {
      console.error(`settings: ${error.message}`);
      return unavailable();
    }
    if (!door.admits(route, request.headers.get('CF-Connecting-IP'), limits, Date.now())) return new Response(null, { status: 429 });
    try {
      return await env.ROOMS.get(env.ROOMS.idFromName(route.room)).fetch(request);
    } catch (error) {
      // The path, which holds the whole room, is not in it.
      const why = String(error).replaceAll(route.room, route.room.slice(0, 8));
      console.error(`room ${route.room.slice(0, 8)}: unavailable, ${why}`);
      return unavailable();
    }
  },
};
