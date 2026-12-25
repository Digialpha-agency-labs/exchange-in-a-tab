// The frame the page opens on, exactly as the Worker would send it.
import { createHost } from '../src/market/host.js';

const REQUEST = { type: 'frame', market: 1, window: 18_000, wantLine: true };

export function opening() {
  return new Promise((resolve) => {
    const receive = (message) => {
      if (message.type === 'frame') resolve(asPlainData(message));
      else setTimeout(() => host(REQUEST), 5); // still working out the first 40,000 commands
    };
    const later = (callback, ms) => setTimeout(callback, ms).unref();
    const host = createHost(receive, later);
    host({ type: 'restart', seed: 1, still: true });
    host(REQUEST);
  });
}

// JSON has no typed arrays, and the speed of this machine does not belong on the page.
function asPlainData(frame) {
  const plain = (value) => (ArrayBuffer.isView(value) ? [...value] : value);
  const entries = Object.entries(frame).map(([name, value]) => [name, plain(value)]);
  return { ...Object.fromEntries(entries), perSecond: 0 };
}
