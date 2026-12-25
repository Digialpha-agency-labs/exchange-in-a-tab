// People who work together against the exchange. All of them trade only with each other, so whatever they win
// together can come from nowhere but the insurance fund.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Exchange } from '../src/core/exchange.js';
import * as R from '../src/core/rules.js';
import * as C from '../src/core/commands.js';

const DOLLAR = 100_000;
const FUND = 9_000 * DOLLAR;
const EACH = 10_000 * DOLLAR;
const PX = 100_000;
const [LOSER, WINNER, BIDDER] = [1, 2, 3];
const TOGETHER = [LOSER, WINNER, BIDDER];

const perpetual = (exchange, order) => exchange.apply(...C.order({ market: C.PERP, leverage: 20, ...order }));

function worth(exchange, customers) {
  const { balances, sizes, costs, markPx } = exchange;
  let sum = 0;
  for (const customer of customers) {
    for (const kind of [R.CASH, R.CASH_HELD, R.MARGIN]) sum += balances[R.accountOf(customer, kind)];
    sum += sizes[customer] * markPx - costs[customer];
  }
  return sum;
}

// One of them bets on a rise, one on a fall, and the third waits with a bid for the moment of the close-out.
function exchangeWithAccomplices(qty) {
  const exchange = new Exchange();
  exchange.apply(...C.markPrice(PX));
  exchange.apply(...C.deposit(R.FUND_ID, FUND));
  for (const customer of TOGETHER) exchange.apply(...C.deposit(customer, EACH));
  perpetual(exchange, { customer: WINNER, side: C.SELL, px: PX, qty });
  perpetual(exchange, { customer: LOSER, side: C.BUY, type: C.MARKET, qty });
  return exchange;
}

function attack({ qty, bidPx, markPx }) {
  const exchange = exchangeWithAccomplices(qty);
  perpetual(exchange, { customer: BIDDER, side: C.BUY, px: bidPx, qty });
  exchange.apply(...C.markPrice(markPx));
  assert.equal(exchange.check(), 0);
  return worth(exchange, TOGETHER) - TOGETHER.length * EACH;
}

test('a low bid from an accomplice gets nothing out of the insurance fund', () => {
  const gain = attack({ qty: 10_000, bidPx: 10_000, markPx: 97_000 });
  assert.ok(gain <= 0, `the three gained ${gain / DOLLAR} dollars`);
});

test('whatever three accounts try, one price change costs the fund a tenth at most', () => {
  let best = 0;
  let closeOuts = 0;
  for (const qty of [100, 1_000, 10_000, 30_000]) {
    for (let markPx = 99_000; markPx >= 50_000; markPx -= 1_000) {
      for (let bidPx = 10_000; bidPx <= PX; bidPx += 500) {
        const gain = attack({ qty, bidPx, markPx });
        best = Math.max(best, gain);
        closeOuts++;
        const story = `${JSON.stringify({ qty, bidPx, markPx })}: ${gain / DOLLAR} dollars`;
        assert.ok(gain <= FUND / 10, story);
        // The loser's own margin reaches down to 95,000. A sale at most a hundredth under 96,000 is above it.
        if (markPx >= 96_000) assert.ok(gain <= 0, `${story} without a gap`);
      }
    }
  }
  console.log(`# best of ${closeOuts} attacks: ${best / DOLLAR} dollars, allowed ${FUND / 10 / DOLLAR}`);
  assert.ok(best > FUND / 20, 'the attacks must come near the limit, or they prove nothing');
});

// The example in the README. Two friends hold both sides of 200 TAB at 20 times leverage. A stranger is short
// just as much, and has been winning since 1,000 dollars. Then the price falls from 800 dollars in one jump.
function jumpWithFriends(fall) {
  const [LONG_FRIEND, SHORT_FRIEND, STRANGER, OTHER] = [1, 2, 3, 4];
  const friends = [LONG_FRIEND, SHORT_FRIEND];
  const exchange = new Exchange();
  const open = (long, short, px, leverage) => {
    perpetual(exchange, { customer: short, side: C.SELL, px, qty: 200_000, leverage });
    perpetual(exchange, { customer: long, side: C.BUY, type: C.MARKET, qty: 200_000, leverage });
  };
  exchange.apply(...C.markPrice(100_000));
  exchange.apply(...C.deposit(R.FUND_ID, FUND));
  for (const customer of [...friends, STRANGER, OTHER]) exchange.apply(...C.deposit(customer, 1e6 * DOLLAR));
  open(OTHER, STRANGER, 100_000, 1);
  exchange.apply(...C.markPrice(80_000));
  open(LONG_FRIEND, SHORT_FRIEND, 80_000, 20);

  const before = [worth(exchange, friends), worth(exchange, [STRANGER])];
  exchange.apply(...C.markPrice(80_000 * (100 - fall) / 100));
  assert.equal(exchange.check(), 0);
  return {
    friends: (worth(exchange, friends) - before[0]) / DOLLAR,
    stranger: (worth(exchange, [STRANGER]) - before[1]) / DOLLAR,
    due: 160_000 * fall / 100,
  };
}

test('what two friends can still leave to a stranger is what the README says', () => {
  assert.deepEqual(jumpWithFriends(10), { friends: 8_000, stranger: 8_000, due: 16_000 });
  assert.deepEqual(jumpWithFriends(20), { friends: 24_000, stranger: 8_000, due: 32_000 });
});

// The sequence the referee found: customer 0 stands exactly at the limit and is then cut from 3 to 2.
test('cutting a winner short leaves the rest of the position no weaker than it was', () => {
  const exchange = new Exchange();
  const place = (customer, side, qty, px, leverage) =>
    perpetual(exchange, { customer, side, qty, px, leverage });
  exchange.apply(...C.markPrice(2_077));
  for (const customer of [0, 1, 2, 3]) exchange.apply(...C.deposit(customer, 1e8));
  place(3, C.SELL, 2, 2_077, 1);
  place(0, C.BUY, 2, 2_077, 19);
  place(3, C.SELL, 1, 2_076, 1);
  place(0, C.BUY, 1, 2_076, 20);
  exchange.apply(...C.markPrice(2_020));
  place(1, C.BUY, 1_000, 2_020, 1);
  place(3, C.BUY, 1, 2_020, 1);
  place(2, C.SELL, 1_001, 2_020, 20);
  while (exchange.totals[R.CUTS] === 0) {
    exchange.apply(...C.funding(-150));
    assert.equal(exchange.check(), 0, JSON.stringify(exchange.fault));
  }
  assert.equal(exchange.sizes[0], 2);
});
