// The Worker with rooms that forget what they hold in memory before every
// event. Running the protocol cases against it shows that a room rebuilds
// everything it needs from its connections and its storage, as it must after
// hibernation.
import { Room as RelayRoom } from '../src/room.mjs';

export { default } from '../src/index.mjs';

export class Room extends RelayRoom {
  static forgetful = true;
}
