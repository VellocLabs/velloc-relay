// The routes of PROTOCOL.md section 1.

const ROUTE = /^\/r\/([0-9a-f]{64})\/(?:host\/(control)|host\/leg\/([0-9a-f]{32})|(rt))$/;

// Returns { room, role, leg } if `request` is a WebSocket upgrade to one of
// the three routes, or null. `role` is 'control', 'host' (the sharer's half
// of a leg, with its id in `leg`) or 'consumer'. The path must match exactly
// as it was sent: a query string, even an empty one, does not match.
export function matchRoute(request) {
  if (request.method !== 'GET') return null;
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return null;
  // The URL is absolute; what follows its authority is the path and query as
  // the client sent them.
  const { url } = request;
  const start = url.indexOf('/', url.indexOf('//') + 2);
  const route = start < 0 ? null : ROUTE.exec(url.slice(start));
  if (!route) return null;
  const [, room, control, leg, consumer] = route;
  return { room, role: control ? 'control' : consumer ? 'consumer' : 'host', leg };
}
