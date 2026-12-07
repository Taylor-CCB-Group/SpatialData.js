/**
 * At most `max` viewers hold data at once, among the tiles of one server (they share an
 * origin). Each live one holds a Web Lock named with its priority, so a tile the host
 * throws away gives up its place without having to say so.
 */
const PREFIX = 'sdv-live:';
const SHOWN = 'sdv-shown';

export interface LiveSlot {
  /**
   * True when enough newer viewers have been shown that this one should not load at all:
   * a reopened conversation renders every tile at once.
   */
  superseded: boolean;
  /** Take a place; larger priorities keep theirs. */
  claim(priority: number): void;
}

/** Remembers the ids shown, and counts those newer than `id`. */
function newerThan(id: number): number {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SHOWN) ?? '[]');
    const ids = new Set(Array.isArray(stored) ? stored.filter(Number.isFinite) : []);
    ids.add(id);
    const recent = [...ids].sort((a, b) => b - a).slice(0, 50);
    localStorage.setItem(SHOWN, JSON.stringify(recent));
    return recent.filter((other) => other > id).length;
  } catch {
    return 0;
  }
}

export function liveSlot(id: number, max: number, onEvicted: () => void): LiveSlot {
  // Without these there is no way to coordinate, so nothing is paused.
  if (!navigator.locks || typeof BroadcastChannel === 'undefined') {
    return { superseded: false, claim: () => {} };
  }
  const channel = new BroadcastChannel('sdv-live');
  let name: string | null = null;
  let release = () => {};

  const check = async () => {
    if (!name) return;
    const { held = [] } = await navigator.locks.query();
    const kept = held
      .map((lock) => lock.name ?? '')
      .filter((other) => other.startsWith(PREFIX))
      .sort((a, b) => Number(b.split(':')[1]) - Number(a.split(':')[1]))
      .slice(0, max);
    if (name && !kept.includes(name)) {
      name = null;
      release();
      onEvicted();
    }
  };
  channel.onmessage = () => void check();

  return {
    superseded: newerThan(id) >= max,
    claim(priority) {
      release();
      const next = `${PREFIX}${priority}:${id}`;
      name = next;
      void navigator.locks.request(next, () => {
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        channel.postMessage('claimed');
        void check();
        return held;
      });
    },
  };
}
