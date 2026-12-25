// The tape: every moment comes back exactly, links work, and planted bugs do not get past the audit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape, SHOCK, MAX_LINK_COMMANDS } from '../src/market/tape.js';
import * as R from '../src/core/rules.js';
import * as C from '../src/core/commands.js';
import * as A from '../src/core/audit.js';
import { MAKERS } from '../src/market/crowd.js';
import { compareBoth } from '../src/second/compare.js';
import { BUGS } from '../tools/bugs.mjs';

const DROP = [SHOCK, 951];

function growTo(tape, seq) {
  while (tape.head < seq && tape.grow());
  return tape;
}
const marketAt = (seq, seed = 5) => growTo(new Tape(seed, [], BUGS), seq);

function resultOf(verification) {
  let step;
  do step = verification.next(); while (!step.done);
  return step.value;
}

// Written down on 2026-12-23, after the close-out rule and the rounding of a closed part were changed on
// purpose. If one of them changes again, every link that was ever shared stops working.
test('the fingerprints are the ones that were written down', () => {
  assert.equal(marketAt(40_000, 1).exchange.fingerprint(), '9551f1b95bc075c9');
  for (const link of ['1-x3o-33800938cbcbc3ff-weo_8_qf_0', '1-y9c-4036be6b9a4702f4-weo_8_qf_0',
    '1-wer-84b2861c4740fc4a-weo_7_1_0']) {
    const { seed, acts, seq, fingerprint } = Tape.parseLink(link, BUGS);
    assert.equal(growTo(new Tape(seed, acts, BUGS), seq).exchange.fingerprint(), fingerprint);
  }
});

test('the market lives, and the drop reaches all three who can pay', () => {
  const tape = marketAt(40_000);
  assert.equal(tape.broken, null);
  assert.ok(tape.exchange.totals[R.TRADES] > 5000);

  const before = tape.figures();
  tape.act(DROP);
  growTo(tape, tape.head + 2400);
  const { px, ...paid } = tape.figuresSince(before);
  console.log(`# price ${before.px} -> ${px}; ${JSON.stringify(paid)}`);
  assert.equal(tape.broken, null);
  assert.ok(px < before.px * 0.7);
  assert.ok(Object.values(paid).every((amount) => amount > 0));
});

test('every place on the slider is exactly the state that was there', () => {
  const tape = new Tape(11, [], BUGS);
  const seen = new Map();
  while (tape.head < 30_000) {
    tape.grow();
    if (tape.head === 9000) tape.act(DROP);
    if (tape.head % 997 === 0) seen.set(tape.head, tape.exchange.fingerprint());
  }
  const end = tape.exchange.fingerprint();
  const places = [...seen.keys()].sort((a, b) => a * 7919 % 1009 - b * 7919 % 1009); // in no order at all
  for (const seq of places) {
    tape.seek(seq, seq % 2 === 0);
    assert.equal(tape.exchange.fingerprint(), seen.get(seq), `at ${seq}`);
  }
  for (let seq = 30_000; seq > 29_900; seq--) tape.seek(seq);
  tape.seek(30_000);
  assert.equal(tape.exchange.fingerprint(), end);

  const { same, of, fingerprint } = resultOf(tape.verify());
  assert.equal(same, of);
  assert.equal(fingerprint, end);
});

test('red control: one changed command on the tape is found by the replay', () => {
  const tape = marketAt(9000);
  tape.chunks[0][5000 * 3 + 2] ^= 1;
  const { same, of } = resultOf(tape.verify());
  assert.ok(same < of);
});

test('going back and doing nothing gives the same future; doing something gives another', () => {
  const tape = marketAt(20_000);
  const end = tape.exchange.fingerprint();
  tape.seek(7777);
  tape.branch(7777);
  assert.equal(growTo(tape, 20_000).exchange.fingerprint(), end);

  tape.seek(7777);
  tape.act(C.order({ customer: 0, market: C.PERP, side: C.BUY, type: C.MARKET, leverage: 10, qty: 500 }));
  assert.notEqual(growTo(tape, 20_000).exchange.fingerprint(), end);
  assert.equal(tape.broken, null);
});

test('a link leads to the same exchange, and a damaged one to nothing', () => {
  const tape = marketAt(12_000);
  tape.act(DROP);
  growTo(tape, 13_000);
  tape.act(C.order({ customer: 0, market: C.PERP, side: C.SELL, type: C.MARKET, leverage: 5, qty: 700 }));
  growTo(tape, 15_000);
  tape.seek(14_321);

  const { seed, acts, seq, fingerprint } = Tape.parseLink(tape.link(), BUGS);
  assert.equal(growTo(new Tape(seed, acts, BUGS), seq).exchange.fingerprint(), fingerprint);

  const damaged = ['', 'x', '1-1-zz-', '1-zzzzz-0123456789abcdef-', '1-a-0123456789abcdef-z_1_1_1',
    '1-a-0123456789abcdef-1_1'];
  for (const link of damaged) assert.equal(Tape.parseLink(link, BUGS), null, link);
});

test('a link that would not open is not handed out', () => {
  const tape = marketAt(12_000);
  const order = { customer: 0, market: C.PERP, side: C.BUY, type: C.MARKET, leverage: 10, qty: 20_000 };
  const buy = C.order(order);
  let given = 0;
  while (tape.link()) {
    assert.equal(Tape.parseLink(tape.link(), BUGS).acts.length, given);
    tape.act(buy);
    given++;
  }
  console.log(`# room for ${given - 1} orders in one link`);
  assert.ok(given > 500);

  const late = marketAt(12_000);
  late.exchange.totals[R.SEQ] = MAX_LINK_COMMANDS;
  assert.ok(late.link());
  late.exchange.totals[R.SEQ]++;
  assert.equal(late.link(), null);
});

// A link whose only act is this one.
function linkWith(at, [word, a = 0, b = 0], fingerprint = '0123456789abcdef') {
  const text = (number) => number.toString(36);
  return `1-${text(1000)}-${fingerprint}-${[at, word, a, b].map(text).join('_')}`;
}

// The same with the fingerprint that belongs to it, as somebody would make it who runs this code.
function honestLinkWith(at, [word, a = 0, b = 0]) {
  const tape = growTo(new Tape(1, [{ at, word, a, b }], BUGS), 1000);
  return linkWith(at, [word, a, b], tape.exchange.fingerprint());
}

const BUY_20 = { customer: 0, market: C.PERP, side: C.BUY, type: C.MARKET, leverage: 10, qty: 20_000 };

// The referee's two links. The engine refuses both orders and the second exchange does not, so the comparison
// would report a mistake that nobody made.
for (const [name, change] of [['2,000 TAB', { qty: 2_000_000 }], ['customer 250', { customer: 250 }]]) {
  test(`a hand-made link with an order for ${name} is refused, although its fingerprint is right`, () => {
    assert.equal(Tape.parseLink(honestLinkWith(500, C.order({ ...BUY_20, ...change })), BUGS), null);
  });
}

test('a link holds nothing that the page cannot send', () => {
  const [word, , qty] = C.order(BUY_20);
  const refused = {
    'an order from another customer': C.order({ ...BUY_20, customer: 7 }),
    'an order for nothing': C.order({ ...BUY_20, qty: 0 }),
    'an order that waits': C.order({ ...BUY_20, type: C.LIMIT, px: 90_000 }),
    'leverage 0': C.order({ ...BUY_20, leverage: 0 }),
    'leverage 21': C.order({ ...BUY_20, leverage: 21 }),
    'bits that mean nothing': [word + 2 ** 20, 0, qty],
    'a deposit': C.deposit(0, 100_000_000),
    'a mark price': C.markPrice(100_000),
    'a jump to nearly nothing': [SHOCK, 1],
    'a bug that does not exist': C.plantBug(99),
  };
  for (const [name, command] of Object.entries(refused)) {
    assert.equal(Tape.parseLink(linkWith(500, command), BUGS), null, name);
  }
  const once = linkWith(500, [word, 0, qty]);
  assert.ok(Tape.parseLink(once, BUGS));
  assert.equal(Tape.parseLink(once.replace(/-([^-]*)$/, '-$1.$1'), BUGS), null, 'twice at the same moment');
  assert.equal(Tape.parseLink(once + '_1', BUGS), null, 'a fifth number');
});

test('what the page can send opens from a link, and both exchanges agree about it', () => {
  const commands = [[SHOCK, 951], [SHOCK, 1037]];
  for (const market of [C.SPOT, C.PERP]) {
    for (const side of [C.BUY, C.SELL]) {
      for (const leverage of [1, 2, 5, 10, 20]) {
        for (const qty of [1, 20_000, R.MAX_QTY]) {
          commands.push(C.order({ customer: 0, market, side, type: C.MARKET, leverage, qty }));
        }
      }
    }
  }
  for (const command of commands) {
    for (const at of [0, 500]) { // at 0 there is no price and no order yet
      const link = Tape.parseLink(honestLinkWith(at, command), BUGS);
      assert.ok(link, JSON.stringify(command));
      const tape = growTo(new Tape(link.seed, link.acts, BUGS), link.seq);
      assert.equal(tape.exchange.fingerprint(), link.fingerprint);
      assert.deepEqual(resultOf(tape.compare()).found, [], JSON.stringify({ at, command }));
    }
  }
  for (const bug of BUGS) assert.ok(Tape.parseLink(linkWith(500, C.plantBug(bug.id)), BUGS));
});

// ---- planted bugs: every file in src/bugs/ is tested here without being named anywhere ----
const isUnseen = (bug) => bug.caughtBy.includes(A.RULE_SECOND);

for (const bug of BUGS.filter(isUnseen)) {
  test(`planted bug ${bug.id}, "${bug.en.title}": no rule sees it, the second exchange does`, () => {
    for (const seed of [1, 2, 3]) {
      const tape = marketAt(10_000, seed);
      tape.act(C.plantBug(bug.id));
      const from = tape.head;
      growTo(tape, from + 3000);
      tape.act(DROP);
      growTo(tape, from + 8000);
      assert.equal(tape.broken, null);
      assert.equal(tape.exchange.checkHolds(), 0);

      const { seq, found } = resultOf(tape.compare());
      assert.ok(seq > from && found.length > 0);
      const shown = found.map(({ here, there }) => here - there).join(' and ');
      if (seed === 1) console.log(`# bug ${bug.id}: found after ${seq - from} commands, off by ${shown}`);
      assert.equal(tape.head, seq);
      assert.equal(tape.exchange.fault.rule, A.RULE_SECOND);
      assert.equal(tape.exchange.audit.money, tape.exchange.totals[R.MONEY_IN]); // still zero

      tape.seek(seq - 1);
      assert.equal(tape.exchange.fault, null);
      assert.equal(resultOf(compareBoth((at) => tape.commandAt(at), seq - 1, BUGS)).found.length, 0);
      assert.ok(tape.seek(seq, true).length > 0);
      assert.equal(tape.exchange.fault.rule, A.RULE_SECOND);
      assert.equal(tape.act(DROP), null); // stopped, as after any other fault

      tape.removeBug();
      growTo(tape, from + 3000);
      assert.equal(tape.broken, null);
      assert.equal(resultOf(tape.compare()).found.length, 0);
    }
  });
}

for (const bug of BUGS.filter((other) => !isUnseen(other))) {
  test(`planted bug ${bug.id} is caught, "${bug.en.title}", and one command earlier all is well`, () => {
    for (const seed of [1, 2, 3]) {
      const tape = marketAt(10_000, seed);
      tape.act(C.plantBug(bug.id));
      const from = tape.head;
      growTo(tape, from + 10_000);
      if (!tape.broken) tape.act(DROP); // some mistakes only show when people are closed out
      growTo(tape, from + 20_000);
      assert.ok(tape.broken, 'nobody noticed');
      const { rule, seq, difference } = tape.broken;
      assert.ok(bug.caughtBy.includes(rule), `caught by rule ${rule}`);
      assert.equal(seq, tape.head);
      const after = seq - from;
      if (seed === 1) console.log(`# bug ${bug.id}: caught after ${after} commands, off by ${difference}`);

      tape.seek(seq - 1);
      assert.equal(tape.exchange.check(), 0);
      const postings = tape.seek(seq, true);
      assert.equal(tape.exchange.fault.rule, rule);
      assert.ok(postings.length > 0 || rule === A.RULE_CROSSED);

      tape.removeBug();
      assert.equal(growTo(tape, from + 3000).broken, null);
    }
  });
}

test('red control: with the check switched off a planted bug passes unseen', () => {
  const tape = marketAt(10_000);
  tape.act(C.plantBug(1));
  tape.exchange.check = () => 0;
  growTo(tape, 14_000);
  assert.equal(tape.broken, null);
  delete tape.exchange.check;
  assert.equal(tape.exchange.check(), A.RULE_MONEY);
});

test('red control: the rules no planted bug reaches also fire, each on its own fault', () => {
  const damaged = (damage) => {
    const { exchange } = marketAt(10_000);
    assert.equal(exchange.check(), 0);
    assert.equal(exchange.checkHolds(), 0);
    damage(exchange, exchange.sizes.findIndex((size, customer) => customer > MAKERS && size > 0));
    return exchange;
  };
  const wrongCost = damaged(({ costs }, customer) => { costs[customer]++; });
  assert.equal(wrongCost.check(), A.RULE_CLEARING);

  const negative = damaged(({ balances }, customer) => {
    const amount = balances[R.FEES] + 1;
    balances[R.FEES] -= amount;
    balances[R.accountOf(customer, R.CASH)] += amount;
  });
  assert.equal(negative.check(), A.RULE_NEGATIVE);

  const overdue = damaged(({ totals }) => { totals[R.MARK_PX] = Math.floor(totals[R.MARK_PX] * 0.8); });
  assert.equal(overdue.check(), A.RULE_RISK);

  const wrongHold = damaged(({ balances }) => {
    const maker = [1, 2, 3].find((customer) => balances[R.accountOf(customer, R.CASH_HELD)] > 0);
    balances[R.accountOf(maker, R.CASH_HELD)]--;
    balances[R.accountOf(maker, R.CASH)]++;
  });
  assert.equal(wrongHold.check(), 0);
  assert.equal(wrongHold.checkHolds(), A.RULE_HOLDS);
});
