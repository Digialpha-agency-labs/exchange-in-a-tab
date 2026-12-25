// The engine against a second exchange that shares no code with it, and small cases worked out by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Exchange } from '../src/core/exchange.js';
import { OrderBook, queueOf } from '../src/core/book.js';
import * as R from '../src/core/rules.js';
import * as C from '../src/core/commands.js';
import { SecondExchange } from '../src/second/second.js';
import { applyToSecond, differences } from '../src/second/compare.js';

const PEOPLE = 14;

function randomNumbers(seed) { // mulberry32
  let state = seed;
  return () => {
    state = state + 0x6D2B79F5 | 0;
    let mixed = Math.imul(state ^ state >>> 15, state | 1);
    mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61);
    return ((mixed ^ mixed >>> 14) >>> 0) / 2 ** 32;
  };
}

// Random commands meant to hurt: few traders, few prices, big jumps, hopeless leverage, bad input.
function randomCommands(seed) {
  const random = randomNumbers(seed);
  const below = (limit) => Math.floor(random() * limit);
  const isWild = seed % 3 === 0;
  const placed = []; // { id, customer } of the last orders
  let mark = [100_000, 1_500, 9_000_000][seed % 3];

  const firstDeposit = (index) => {
    const customer = index >> 1;
    if (index % 2 === 1) return C.deposit(customer, 1 + below(50_000), C.COIN);
    return C.deposit(customer, 1 + below(3_000) * mark * 20);
  };
  const payInOrOut = (customer) => {
    const amount = 1 + below(2_000) * mark;
    const command = random() < 0.6 ? C.deposit : C.withdraw;
    return command(customer, amount, below(2));
  };
  const movePrice = () => {
    const reach = random();
    const jump = (reach - 0.5) * (random() < 0.2 ? 0.7 : 0.04);
    mark = Math.max(1_000, Math.min(1e7, Math.round(mark * (1 + jump))));
    return C.markPrice(mark);
  };
  const cancelSomething = (stranger) => {
    const { id, customer } = placed[below(placed.length)];
    return C.cancel(random() < 0.9 ? customer : stranger, id);
  };
  const quantity = () => {
    if (random() < 0.05) return 1 + below(1e6);
    return random() < 0.3 ? 1 + below(4) : 1 + below(3_000);
  };
  const placeOrder = (seq, customer) => {
    const type = random() < 0.55 ? C.LIMIT : 1 + below(3);
    const qty = quantity();
    placed.push({ id: seq, customer });
    if (placed.length > 60) placed.shift();
    const market = random() < 0.7 ? C.PERP : C.SPOT;
    const side = below(2);
    const leverage = random() < 0.3 ? 20 : below(22); // 0 and 21 are not allowed
    const px = Math.max(900, Math.round(mark * (1 + (below(21) - 10) * (isWild ? 0.01 : 0.002))));
    return C.order({ customer, market, side, type, leverage, px, qty });
  };

  return (seq) => {
    const kind = random();
    const customer = below(PEOPLE);
    if (seq === 1) return C.markPrice(mark);
    if (seq < 2 + PEOPLE * 2) return firstDeposit(seq - 2);
    if (seq === 2 + PEOPLE * 2 && seed % 2 === 1) return C.deposit(R.FUND_ID, 1 + below(1e8));
    if (kind < 0.02) return payInOrOut(customer);
    if (kind < 0.06) return movePrice();
    if (kind < 0.07) return C.funding(below(12_001) - 6_000);
    if (kind < 0.22 && placed.length > 0) return cancelSomething(customer);
    return placeOrder(seq, customer);
  };
}

// ---- comparing the two ----
function firstDifference(exchange, second) {
  const [first] = differences(exchange, second);
  if (first) return JSON.stringify(first);
  const { count } = exchange.book;
  return count === second.orders.length ? '' : `open orders ${count} and ${second.orders.length}`;
}

function bookDifference(exchange, second) {
  const asText = (id, customer, px, qty) => `${id}/${customer}/${px}/${qty}`;
  const mine = [];
  const theirs = [];
  for (const [market, marketName] of [[C.SPOT, 'spot'], [C.PERP, 'perp']]) {
    for (const [side, sideName] of [[C.BUY, 'buy'], [C.SELL, 'sell']]) {
      exchange.book.walk(market, side, (...order) => mine.push(asText(...order)));
      const waiting = second.orders.filter((order) => order.market === marketName && order.side === sideName);
      waiting.sort((a, b) => {
        if (a.price === b.price) return a.id - b.id;
        return (a.price > b.price) === (sideName === 'buy') ? -1 : 1;
      });
      theirs.push(...waiting.map((order) => asText(order.id, order.user, order.price, order.qty)));
    }
  }
  return mine.join() === theirs.join() ? '' : 'the order of the book';
}

// Both run the same commands and are compared after each one. `hurt` may damage the exchange at command 400.
function duel(seed, count, hurt) {
  const exchange = new Exchange();
  const second = new SecondExchange(PEOPLE);
  const next = randomCommands(seed);
  const log = [];
  for (let seq = 1; seq <= count; seq++) {
    const command = next(seq);
    log.push(command);
    if (hurt && seq === 400) hurt(exchange);
    const fundBefore = exchange.balances[R.FUND];
    exchange.apply(...command);
    applyToSecond(second, seq, command);
    let difference = firstDifference(exchange, second);
    if (!difference && seq % 25 === 0) difference = bookDifference(exchange, second);
    if (!difference && exchange.check()) difference = `check ${JSON.stringify(exchange.fault)}`;
    if (!difference && seq % 25 === 0 && exchange.checkHolds()) difference = 'holds';
    const fundPaid = fundBefore - exchange.balances[R.FUND];
    if (fundPaid > Math.floor(fundBefore / 10)) difference = 'the fund paid too much';
    if (difference) return { exchange, log, seq, difference };
  }
  assert.equal(exchange.totals[R.CLOSED], second.closed);
  return { exchange, log, difference: '' };
}

test('the engine and the second exchange agree after every one of 240,000 random commands', () => {
  let trades = 0;
  let closed = 0;
  let cuts = 0;
  let fundPaid = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const { exchange, difference, seq } = duel(seed, 10_000);
    assert.equal(difference, '', `seed ${seed} command ${seq}`);
    trades += exchange.totals[R.TRADES];
    closed += exchange.totals[R.CLOSED];
    cuts += exchange.totals[R.CUTS];
    if (exchange.totals[R.FUND_PAID] > 0) fundPaid++;
  }
  console.log(`# trades ${trades}, closed out ${closed}, cuts ${cuts}, runs where the fund paid ${fundPaid}`);
  const isHardEnough = trades > 10_000 && closed > 500 && cuts > 100 && fundPaid > 5;
  assert.ok(isHardEnough, 'the random run must reach the hard cases');
});

test('red control: one unit on one account is seen at once', () => {
  const addOne = (exchange) => { exchange.balances[R.accountOf(3, R.CASH)]++; };
  assert.equal(duel(2, 1000, addOne).seq, 400);
});

test('red control: a wrong queue is seen (the newest order first instead of the oldest)', () => {
  const honest = OrderBook.prototype.add;
  OrderBook.prototype.add = function (id, customer, market, side, leverage, px, qty) {
    const samePx = [];
    this.walk(market, side, (...order) => { if (order[2] === px) samePx.push(order); });
    for (const [older] of samePx) this.remove(this.placeOf(older));
    honest.call(this, id, customer, market, side, leverage, px, qty);
    for (const [older, owner, , left, itsLeverage] of samePx) {
      honest.call(this, older, owner, market, side, itsLeverage, px, left);
    }
  };
  try {
    assert.notEqual(duel(2, 3000).difference, '');
  } finally {
    OrderBook.prototype.add = honest;
  }
});

function replay(log) {
  const exchange = new Exchange();
  for (const command of log) exchange.apply(...command);
  return exchange;
}

test('same commands, same fingerprint; one changed command, another fingerprint', () => {
  const { exchange, log } = duel(7, 5000);
  assert.equal(replay(log).fingerprint(), exchange.fingerprint());
  const changed = log.map((command) => [...command]);
  changed[40][2]++;
  assert.notEqual(replay(changed).fingerprint(), exchange.fingerprint());
});

test('a snapshot taken anywhere leads to the same end', () => {
  const { exchange, log } = duel(9, 4000);
  const snapshot = structuredClone(replay(log.slice(0, 2500)).snapshot());
  const restored = new Exchange();
  restored.restore(snapshot);
  for (const command of log.slice(2500)) restored.apply(...command);
  assert.equal(restored.fingerprint(), exchange.fingerprint());
});

// ---- cases worked out by hand ----
function exchangeWithRichCustomers() {
  const exchange = new Exchange();
  exchange.apply(...C.markPrice(100_000));
  for (let customer = 0; customer < 5; customer++) {
    exchange.apply(...C.deposit(customer, 20 * 2 ** 30));
    exchange.apply(...C.deposit(customer, 100_000, C.COIN));
  }
  return exchange;
}

test('order types, and nobody trades with themselves', () => {
  const exchange = exchangeWithRichCustomers();
  const place = (customer, side, type, px, qty) =>
    exchange.apply(...C.order({ customer, side, type, px, qty }));

  place(1, C.SELL, C.LIMIT, 100_000, 10);
  place(2, C.SELL, C.LIMIT, 100_000, 10);
  place(3, C.SELL, C.LIMIT, 99_990, 5);
  assert.equal(place(0, C.BUY, C.POST, 100_000, 1), C.WOULD_CROSS);

  place(0, C.BUY, C.IOC, 100_000, 12); // the best price first, then the older order
  const left = [];
  exchange.book.walk(C.SPOT, C.SELL, (id, customer, px, qty) => left.push([customer, qty]));
  assert.deepEqual(left, [[1, 3], [2, 10]]);

  // Meets their own order: that one goes, then they trade with customer 2.
  place(1, C.BUY, C.LIMIT, 100_000, 8);
  assert.deepEqual(exchange.book.depth(C.SPOT, C.SELL, 5), [[100_000, 2]]);
  assert.equal(exchange.check(), 0);
  assert.equal(exchange.book.hasOrders(queueOf(C.SPOT, C.BUY)), false);
  assert.equal(place(4, C.BUY, C.IOC, 99_000, 1), C.UNFILLED);
});

test('fees round down to the unit and arrive whole', () => {
  const exchange = exchangeWithRichCustomers();
  exchange.apply(...C.order({ customer: 1, side: C.SELL, px: 100_001, qty: 7 }));
  exchange.apply(...C.order({ customer: 0, side: C.BUY, type: C.MARKET, qty: 7 }));
  const makerFee = Math.floor(700_007 * 200 / 1e6);
  const takerFee = Math.floor(700_007 * 500 / 1e6);
  assert.equal(exchange.balances[R.FEES], makerFee + takerFee);
});

test('who pays: own margin, then the fund within its limits, then the winners', () => {
  const exchange = exchangeWithRichCustomers();
  const bet = (order) => exchange.apply(...C.order({ market: C.PERP, leverage: 2, ...order }));
  exchange.apply(...C.deposit(R.FUND_ID, 5_000_000));
  bet({ customer: 1, side: C.SELL, px: 100_000, qty: 1000 });
  bet({ customer: 0, side: C.BUY, type: C.MARKET, leverage: 20, qty: 1000 }); // margin 5,000,000 units
  bet({ customer: 2, side: C.BUY, px: 95_200, qty: 100 });
  bet({ customer: 2, side: C.BUY, px: 94_000, qty: 400 });
  bet({ customer: 3, side: C.BUY, px: 93_999, qty: 200 });
  bet({ customer: 3, side: C.BUY, px: 93_000, qty: 300 });

  // The margin lasts down to 95,000. At 95,200 a hundred bring in 20,000 more than that, all of it closing
  // fee. At 94,000 four hundred bring in 400,000 too little; the fund may give 500,000, so it pays. At 93,999
  // two hundred would need 200,200 more, and only 100,000 may still go. The rest meets the winner.
  exchange.apply(...C.markPrice(93_500));
  const { sizes, totals, balances } = exchange;
  assert.equal(sizes[0], 0);
  assert.equal(totals[R.MARGIN_LOST], 5_000_000);
  assert.equal(totals[R.FUND_PAID], 400_000);
  assert.equal(balances[R.FUND], 5_000_000 + 20_000 - 400_000);
  assert.equal(totals[R.CUTS], 1);
  assert.equal(totals[R.WINNERS_PAID], 500 * (95_000 - 93_500));
  assert.equal(sizes[1], -500);
  assert.equal(exchange.check(), 0);
});

test('a bid more than a hundredth under the mark price gets nothing from the fund, however small', () => {
  for (const [bidPx, fundPaid] of [[92_070, 293], [92_069, 0]]) {
    const exchange = exchangeWithRichCustomers();
    const bet = (order) => exchange.apply(...C.order({ market: C.PERP, leverage: 20, qty: 10, ...order }));
    exchange.apply(...C.deposit(R.FUND_ID, 1_000_000_000));
    bet({ customer: 1, side: C.SELL, px: 100_000 });
    bet({ customer: 0, side: C.BUY, type: C.MARKET });
    bet({ customer: 2, side: C.BUY, px: bidPx });
    exchange.apply(...C.markPrice(93_000)); // a hundredth less is 92,070
    assert.equal(exchange.totals[R.FUND_PAID], fundPaid * 100);
  }
});

test('commands that do not fit are refused and never become another command', () => {
  const side = C.BUY;
  assert.throws(() => C.order({ customer: 1, market: C.PERP, side, leverage: 50, qty: 1 }), RangeError);
  assert.throws(() => C.deposit(256, 777), RangeError);
  assert.throws(() => C.cancel(1.5, 1), RangeError);
  const exchange = exchangeWithRichCustomers();
  for (const wrong of [{ px: NaN, qty: 1 }, { px: 100_000.5, qty: 1 }, { px: 100_000, qty: 0.5 }]) {
    assert.equal(exchange.apply(...C.order({ customer: 1, side, ...wrong })), C.BAD_INPUT);
  }
  assert.equal(exchange.apply(...C.markPrice(NaN)), C.BAD_INPUT);
  assert.equal(exchange.apply(...C.deposit(1, 0.5)), C.BAD_INPUT);
  assert.equal(exchange.check(), 0);
});
