// Runs the same commands through both exchanges and compares every account.
//
// A sum cannot tell whose money it is adding up. If the right amount goes to the wrong customer, everything
// still adds up to zero. Only somebody else's books show it, and here the second exchange has them.
import { Exchange } from '../core/exchange.js';
import {
  ACCOUNTS, CUSTOMERS, CASH, CASH_HELD, COINS, COINS_HELD, MARGIN, FEES, FUND, CLEARING, FUND_ID,
  MAX_FUNDING_RATE, MAX_LEVERAGE, MIN_PX, MAX_PX, accountOf,
} from '../core/rules.js';
import {
  DEPOSIT, WITHDRAW, ORDER, CANCEL, MARK, FUNDING, PERP, SELL, readCommand,
} from '../core/commands.js';
import { SecondExchange } from './second.js';

const COMPARE_EVERY = 64; // commands; after a difference this stretch is gone through one by one
const TYPE_NAMES = ['limit', 'market', 'ioc', 'post'];

// The second exchange knows nothing of packed commands and refuses nothing by itself, so that is done here.
export function applyToSecond(second, seq, command) {
  const { operation, customer, market, side, type, leverage, amount, a, b } = readCommand(command);
  const isSecondKind = market === 1; // coins instead of money, or perpetual instead of spot
  second.seq = seq;
  switch (operation) {
    case DEPOSIT:
      return second.deposit(customer === FUND_ID ? 'fund' : customer, isSecondKind, BigInt(amount));
    case WITHDRAW: return second.withdraw(customer, isSecondKind, BigInt(amount));
    case CANCEL: return second.cancel(customer, b);
    case MARK: return second.setMark(BigInt(a));
    case FUNDING:
      return a !== 0 && Math.abs(a) <= MAX_FUNDING_RATE ? second.funding(BigInt(a)) : undefined;
    case ORDER: break;
    default: return undefined; // it has no planted bugs
  }
  const typeName = TYPE_NAMES[type];
  if (market === PERP && (leverage < 1 || leverage > MAX_LEVERAGE)) return undefined;
  if (typeName !== 'market' && (a < MIN_PX || a > MAX_PX)) return undefined;
  return second.order(
    customer, isSecondKind ? 'perp' : 'spot', side === SELL ? 'sell' : 'buy', typeName,
    BigInt(leverage), BigInt(a), BigInt(b),
  );
}

// Every account in which the two do not agree, as { account, here, there }. `there` is the second exchange.
// Positions have no account of their own, so they come as { customer, here, there }.
export function differences(exchange, second) {
  const { balances, sizes, costs } = exchange;
  const found = [];
  const compare = (account, expected) => {
    const there = Number(expected);
    if (balances[account] !== there) found.push({ account, here: balances[account], there });
  };
  second.people.forEach((person, customer) => {
    compare(accountOf(customer, CASH), person.cash);
    compare(accountOf(customer, CASH_HELD), person.hold);
    compare(accountOf(customer, COINS), person.coin);
    compare(accountOf(customer, COINS_HELD), person.coinHold);
    compare(accountOf(customer, MARGIN), person.margin);
    const isSamePosition = sizes[customer] === Number(person.size) && costs[customer] === Number(person.cost);
    if (!isSamePosition) found.push({ customer, here: sizes[customer], there: Number(person.size) });
  });
  compare(FEES, second.fees);
  compare(FUND, second.fund);
  compare(CLEARING, second.clearing);
  return found;
}

// From the first command to command `end`. Yields now and then, so that a page can show how far it is.
// Returns the first command after which an account differs, or `end` and an empty list.
export function* compareBoth(commandAt, end, bugs = []) {
  const first = new Exchange(bugs);
  const second = new SecondExchange(CUSTOMERS);
  const step = () => {
    const command = commandAt(first.seq + 1);
    first.apply(...command);
    applyToSecond(second, first.seq, command);
  };

  while (first.seq < end) {
    const before = { first: first.snapshot(), second: second.copy() };
    const stop = Math.min(end, first.seq + COMPARE_EVERY);
    while (first.seq < stop) step();
    if (differences(first, second).length > 0) {
      first.restore(before.first);
      second.restore(before.second);
      do step(); while (differences(first, second).length === 0);
      return { seq: first.seq, accounts: ACCOUNTS, found: differences(first, second) };
    }
    yield { done: first.seq, end };
  }
  return { seq: end, accounts: ACCOUNTS, found: [] };
}
