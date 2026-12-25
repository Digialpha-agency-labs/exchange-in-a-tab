// 64 bits over every number of the exchange and every open order, in the order of the book.
//
// Two exchanges with the same fingerprint are taken to be the same. Where an order happens to sit in memory
// does not count, because that depends on snapshots and not on what customers did. This finds mistakes; it
// is not made to stop a forger.
import { SPOT, PERP, BUY, SELL } from './commands.js';

const HIGH = 2 ** 32;
const hex = (half) => (half >>> 0).toString(16).padStart(8, '0');

export function fingerprint(exchange) {
  let first = 0x811c9dc5 | 0;
  let second = 0x1b873593 | 0;
  const mix = (number) => {
    first = Math.imul(first ^ (number | 0), 0x01000193);
    first ^= first >>> 15;
    second = Math.imul(second ^ (Math.floor(number / HIGH) | 0) ^ first, 0x85ebca6b);
    second ^= second >>> 13;
  };

  for (const number of exchange.numbers) mix(number);
  for (const market of [SPOT, PERP]) {
    for (const side of [BUY, SELL]) {
      exchange.book.walk(market, side, (id, customer, px, qty, leverage) => {
        for (const number of [id, customer, px, qty, leverage]) mix(number);
      });
    }
  }
  return hex(first) + hex(second);
}
