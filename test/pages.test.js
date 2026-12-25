// The two pages, the opening moment that is built into them, the numbers in the sentence after a price shock,
// and the example in the README.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Tape, SHOCK, SETTLE } from '../src/market/tape.js';
import * as en from '../src/page/en.js';
import * as fa from '../src/page/fa.js';
import { opening } from '../tools/opening.mjs';
import { BUGS } from '../tools/bugs.mjs';

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

function growTo(tape, seq) {
  while (tape.head < seq && tape.grow());
  return tape;
}

test('both languages have the same texts, and every reason in the ledger has a Persian word', () => {
  assert.deepEqual(Object.keys(en.page).sort(), Object.keys(fa.page).sort());
  assert.deepEqual(Object.keys(en.W).sort(), Object.keys(fa.W).sort());
  assert.deepEqual(Object.keys(en.W.rules), Object.keys(fa.W.rules));

  const reasons = new Set();
  const tape = growTo(new Tape(1), 42_000);
  const { write } = tape.exchange;
  tape.exchange.write = function (from, to, left, arrived, reason) {
    reasons.add(reason);
    write.call(this, from, to, left, arrived, reason);
  };
  tape.act([SHOCK, 951]);
  growTo(tape, 50_000);
  tape.exchange.chargeFunding(5000);
  for (const reason of reasons) assert.ok(fa.W.reasons[reason], reason);
  assert.ok(reasons.size >= 15, [...reasons].join(', '));
});

test('the Persian page uses Latin digits and no middle dot, because the Persian zero is a dot', () => {
  const words = read('src/page/fa.js').replace(/^\/\/.*$/gm, '') + JSON.stringify(BUGS.map((bug) => bug.fa));
  assert.doesNotMatch(words, /[۰-۹٠-٩·]/);
});

test('the moment the page opens on is the one the exchange computes', async () => {
  const frame = await opening();
  const tape = growTo(new Tape(1), frame.seq);
  assert.equal(frame.seq, 40_000);
  assert.equal(frame.fingerprint, tape.exchange.fingerprint());
  assert.equal(frame.direction, 0);
  assert.equal(frame.money, frame.moneyIn);
  assert.ok(frame.chartLine.length > 300);
  assert.ok(frame.sizes.filter((size) => size !== 0).length > 100);
  for (const page of ['index.html', 'fa.html']) {
    const isFresh = read(page).includes(`"fingerprint":"${frame.fingerprint}"`);
    assert.ok(isFresh, `${page} is older than src/, run tools/build.mjs`);
  }
});

test('every planted bug has its button on both pages', () => {
  for (const [page, language] of [['index.html', 'en'], ['fa.html', 'fa']]) {
    const html = read(page);
    for (const bug of BUGS) {
      const { title } = bug[language] ?? bug.en;
      assert.ok(html.includes(`<button data-bug="${bug.id}"><b>${title}</b>`), `${page}: ${title}`);
    }
  }
});

// Counts for itself what the exchange says it did.
function watchClosing(exchange) {
  const seen = { closed: [], cut: new Set() };
  const { liquidate, cutShort } = exchange;
  exchange.liquidate = function (customer) {
    seen.closed.push(Math.sign(this.sizes[customer]));
    liquidate.call(this, customer);
  };
  exchange.cutShort = function (winner, qty, px) {
    seen.cut.add(winner);
    cutShort.call(this, winner, qty, px);
  };
  return seen;
}

test('the story after a shock: one side closed, winners counted once, same after a rewind', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    for (const [step, losingSide] of [[951, 1], [1037, -1]]) {
      const tape = growTo(new Tape(seed), 42_000);
      const seen = watchClosing(tape.exchange);
      const shock = tape.act([SHOCK, step]);
      growTo(tape, shock.at + SETTLE);

      const told = shock.outcome;
      assert.ok(seen.closed.length > 20);
      assert.ok(seen.closed.every((side) => side === losingSide));
      assert.equal(told.closed, seen.closed.length);
      assert.equal(told.winnersCut, seen.cut.size);
      const change = told.px / shock.before.px;
      assert.ok(losingSide === 1 ? change < 0.7 : change > 1.3);

      growTo(tape, shock.at + 9000);
      delete shock.outcome;
      tape.branch(shock.at + 1500);
      growTo(tape, shock.at + SETTLE);
      assert.deepEqual(shock.outcome, told);
    }
  }
});

test('the example in the README runs and prints what it says', async () => {
  const [, code] = /```js\n([^]*?)```/.exec(read('README.md'));
  const promised = [...code.matchAll(/console\.log\(.*?\/\/ (.+)$/gm)].map(([, text]) => text);
  assert.ok(promised.length > 0);
  const printed = [];
  const root = new URL('../', import.meta.url).href;
  const runnable = code
    .replaceAll("from './", `from '${root}`)
    .replaceAll('console.log(', 'globalThis.exampleLog(');
  globalThis.exampleLog = (...values) => printed.push(values.join(' '));
  await import('data:text/javascript,' + encodeURIComponent(runnable));
  assert.deepEqual(printed, promised);
});
