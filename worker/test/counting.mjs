// The Worker with a log line for everything the platform counts: a request to
// the Worker (W), a request to a room (D), a message (M), an alarm that runs
// (A) and a storage call that writes or deletes (R). cost.test.mjs adds them up.
import worker from '../src/index.mjs';
import { Room as RelayRoom } from '../src/room.mjs';

const WRITES = ['setAlarm', 'deleteAlarm', 'put', 'delete', 'deleteAll'];

export default {
  fetch(...args) {
    console.log('cost W');
    return worker.fetch(...args);
  },
};

export class Room extends RelayRoom {
  constructor(ctx, env) {
    super(ctx, env);
    const { storage } = ctx;
    for (const name of WRITES) {
      const call = storage[name].bind(storage);
      Object.defineProperty(storage, name, {
        value: (...args) => {
          console.log('cost R');
          return call(...args);
        },
      });
    }
  }

  fetch(...args) {
    console.log('cost D');
    return super.fetch(...args);
  }

  webSocketMessage(...args) {
    console.log('cost M');
    return super.webSocketMessage(...args);
  }

  alarm(...args) {
    console.log('cost A');
    return super.alarm(...args);
  }
}
