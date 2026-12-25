// The checks. They run after every command and stop the exchange at the first one that is wrong.
//
// They look only at the final numbers and know nothing about how those came about. That is the point: a
// check that repeats the steps of the exchange would repeat its mistakes.
import {
  CUSTOMERS, ACCOUNTS_EACH, CASH, CASH_HELD, COINS, COINS_HELD, MARGIN, FEES, FUND, CLEARING,
  MONEY_IN, COINS_IN, MARK_PX, SEQ, accountOf, isWeak,
} from './rules.js';
import { SPOT, PERP, BUY, SELL } from './commands.js';

export const RULE_MONEY = 1; // all money accounts together hold what was paid in
export const RULE_COINS = 2; // and so do the coin accounts
export const RULE_POSITIONS = 3; // for every long there is a short
export const RULE_CLEARING = 4; // profits paid out match the positions still open
export const RULE_NEGATIVE = 5; // no account is below zero, except profit and loss
export const RULE_CROSSED = 6; // no buyer in the book bids what a seller asks
export const RULE_RISK = 7; // nobody is open who should have been closed out
export const RULE_HOLDS = 8; // what is held is exactly what the open orders need

// None of these can see that the right amount went to the wrong person: every sum stays the same. For that
// each account has to be compared with somebody else's books, see src/second/compare.js.
export const RULE_SECOND = 9; // every account holds what a second exchange says

const NONE = -1;

export class Audit {
  constructor(exchange) {
    this.exchange = exchange;
    this.money = 0;
    this.coins = 0;
    this.fault = null; // { rule, difference, seq }
  }

  // Rules 1 to 7, in one pass over the customers. Returns the number of the broken rule, 0 if all hold.
  // Most of the time of the whole page goes into this loop. It only notices that something is below zero;
  // looking for the account in here as well makes the page a third slower (tools/bench.mjs).
  run() {
    const { balances, sizes, costs, totals, book } = this.exchange;
    const markPx = totals[MARK_PX];
    let money = balances[FEES] + balances[FUND] + balances[CLEARING];
    let coins = 0;
    let openSize = 0;
    let openCost = 0;
    let isBelowZero = balances[FEES] < 0 || balances[FUND] < 0;
    let overdue = NONE;

    for (let customer = 0; customer < CUSTOMERS; customer++) {
      const first = customer * ACCOUNTS_EACH;
      const cash = balances[first + CASH];
      const cashHeld = balances[first + CASH_HELD];
      const free = balances[first + COINS];
      const coinsHeld = balances[first + COINS_HELD];
      const margin = balances[first + MARGIN];
      money += cash + cashHeld + margin;
      coins += free + coinsHeld;
      if (cash < 0 || cashHeld < 0 || free < 0 || coinsHeld < 0 || margin < 0) isBelowZero = true;

      const size = sizes[customer];
      if (size !== 0) {
        openSize += size;
        openCost += costs[customer];
        if (isWeak(size, costs[customer], margin, markPx)) overdue = customer;
      }
    }
    this.money = money;
    this.coins = coins;

    if (money !== totals[MONEY_IN]) return this.report(RULE_MONEY, money - totals[MONEY_IN]);
    if (coins !== totals[COINS_IN]) return this.report(RULE_COINS, coins - totals[COINS_IN]);
    if (openSize !== 0) return this.report(RULE_POSITIONS, openSize);
    if (balances[CLEARING] + openCost !== 0) return this.report(RULE_CLEARING, balances[CLEARING] + openCost);
    if (isBelowZero) return this.report(RULE_NEGATIVE, this.accountBelowZero());
    if (book.isCrossed(SPOT)) return this.report(RULE_CROSSED, SPOT);
    if (book.isCrossed(PERP)) return this.report(RULE_CROSSED, PERP);
    if (overdue !== NONE) return this.report(RULE_RISK, overdue);
    this.fault = null;
    return 0;
  }

  // Clearing, also called profit and loss, is the one account that may be below zero: it has paid winners
  // before the losers have closed. See bookProfit in exchange.js.
  accountBelowZero() {
    return this.exchange.balances.findIndex((amount, account) => amount < 0 && account !== CLEARING);
  }

  // Rule 8 walks through every open order, so it runs only when a snapshot is taken.
  runHolds() {
    const { balances, book } = this.exchange;
    const cash = new Float64Array(CUSTOMERS);
    const coins = new Float64Array(CUSTOMERS);
    let count = 0;
    for (const market of [SPOT, PERP]) {
      for (const side of [BUY, SELL]) {
        const needed = market === SPOT && side === SELL ? coins : cash;
        book.walk(market, side, (id, customer, px, qty, leverage) => {
          needed[customer] += this.exchange.amountToHold(market, side, leverage, px, qty);
          count++;
        });
      }
    }
    let holds = count === book.count;
    for (let customer = 0; customer < CUSTOMERS; customer++) {
      holds &&= cash[customer] === balances[accountOf(customer, CASH_HELD)];
      holds &&= coins[customer] === balances[accountOf(customer, COINS_HELD)];
    }
    return holds ? 0 : this.report(RULE_HOLDS, 0);
  }

  report(rule, difference) {
    this.fault = { rule, difference, seq: this.exchange.seq };
    return rule;
  }
}
