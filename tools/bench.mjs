// node tools/bench.mjs [commands]: speed on this machine, with the mix of commands the page has.
import os from 'node:os';
import { readFileSync } from 'node:fs';
import { Tape } from '../src/market/tape.js';
import { Exchange } from '../src/core/exchange.js';
import { operationIn } from '../src/core/commands.js';
import { TRADES } from '../src/core/rules.js';

const COUNT = Number(process.argv[2]) || 2_000_000;
const JUMPS = 300;
const SNAPSHOTS = 2_000;
const NAMES = ['', 'deposit', 'withdraw', 'order', 'cancel', 'mark', 'funding'];

function timed(work) {
  const start = process.hrtime.bigint();
  work();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

function growTo(tape, seq) {
  while (tape.head < seq) tape.grow();
}

function commandMix(tape) {
  const counts = new Map();
  for (let seq = 1; seq <= COUNT; seq++) {
    const name = NAMES[operationIn(tape.commandAt(seq)[0])];
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `${name} ${(count / COUNT * 100).toFixed(2)}%`).join(', ');
}

// The same market as it stands in the page. There all modules share one scope, and that alone makes the
// checks faster than when Node loads them one by one.
function tapeFromPage() {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('"use strict"');
  const code = html.slice(start, html.indexOf('</script', start));
  const worker = { postMessage() {}, addEventListener() {} };
  return new Function('self', 'postMessage', `${code}\nreturn Tape;`)(worker, () => {});
}

const perSecond = (ms) => Math.round(COUNT / ms * 1000);

growTo(new Tape(1), 200_000); // warm up

const tape = new Tape(1);
const wholeMarket = timed(() => growTo(tape, COUNT));

const PageTape = tapeFromPage();
growTo(new PageTape(1), 200_000);
const pageTape = new PageTape(1);
const inThePage = timed(() => growTo(pageTape, COUNT));

const alone = new Exchange();
const engineAlone = timed(() => {
  for (let seq = 1; seq <= COUNT; seq++) {
    const [word, a, b] = tape.commandAt(seq);
    alone.apply(word, a, b);
  }
});

const snapshots = timed(() => {
  for (let i = 0; i < SNAPSHOTS; i++) alone.snapshot();
});

const jumps = Array.from({ length: JUMPS }, (_, i) => timed(() => tape.seek(i * 7_919_777 % COUNT)));
jumps.sort((one, other) => one - other);
tape.seek(COUNT);

console.log(`${os.cpus()[0].model}, Node ${process.version}, ${COUNT} commands, one thread`);
console.log(`mix: ${commandMix(tape)}; trades ${tape.exchange.totals[TRADES]}`);
console.log('customers, matching and all checks after every command:');
console.log(`  as in the page ${perSecond(inThePage)} commands/s, as modules ${perSecond(wholeMarket)}`);
console.log(`engine alone, checks off: ${perSecond(engineAlone)} commands/s`);
console.log(`one snapshot: ${(snapshots / SNAPSHOTS * 1000).toFixed(1)} microseconds, `
  + `${alone.book.count} open orders`);
console.log(`slider, jump to a random command: median ${jumps[JUMPS / 2].toFixed(1)} ms, `
  + `slowest of ${JUMPS} ${jumps.at(-1).toFixed(1)} ms`);
const fingerprints = [alone, tape.exchange, pageTape.exchange].map((exchange) => exchange.fingerprint());
console.log(`same fingerprint: ${new Set(fingerprints).size === 1}`);
process.exit(0); // the code from the page keeps a timer
