// The numbers of this exchange: its units, its limits, its fees, and where each account sits.
//
// Units. A price is a whole number of cents. A quantity is a whole number of thousandths of a coin. Price x
// quantity is therefore a whole number of 0.00001 dollars, and that is the money unit: a trade never needs
// rounding.
//
// The limits below keep every balance, position, fee and share under 2^53, where JavaScript numbers are still
// exact whole numbers. Only VOLUME can pass that, after some 900 trades of the largest size at the highest
// price; it is a statistic, and no balance depends on it. The second exchange in src/second/ uses BigInt, so
// it would show an overflow as a difference.

export const MIN_PX = 1_000;
export const MAX_PX = 10_000_000;
export const MAX_QTY = 1_000_000;
export const MAX_POSITION = 1_000_000;
export const MAX_MONEY = 4e15;
export const MAX_COINS = 4e12;
export const MAX_ORDERS = 4096;

// Fees and rates are parts per million of the traded value.
export const MAKER_FEE = 200;
export const TAKER_FEE = 500;
export const CLOSING_FEE = 5_000;
export const MAX_FUNDING_RATE = 5_000;

export const MAX_LEVERAGE = 20;
export const MAINTENANCE = 40; // a position is closed when less than 1/40 of its value is left

// Two limits on what the insurance fund pays, see mayFundPay in exchange.js.
export const FUND_SHARE = 10; // one price change may take 1/10 of the fund
export const CLOSING_BAND = 100; // and only for a sale that is at most 1/100 worse than the mark price

// Accounts. Each customer has five, one after the other; the exchange itself has three behind them.
export const CUSTOMERS = 240;
export const CASH = 0;
export const CASH_HELD = 1;
export const COINS = 2;
export const COINS_HELD = 3;
export const MARGIN = 4;
export const ACCOUNTS_EACH = 5;

export const FEES = CUSTOMERS * ACCOUNTS_EACH;
export const FUND = FEES + 1; // the insurance fund
export const CLEARING = FEES + 2; // the other side of every profit and loss
export const ACCOUNTS = FEES + 3;
export const OUTSIDE = -1; // where deposits come from; not an account of the exchange

export const FUND_ID = 255; // a deposit for this customer number goes to the insurance fund

export const accountOf = (customer, kind) => customer * ACCOUNTS_EACH + kind;

// Single numbers that belong to the state, by their place in exchange.totals. Place 13 is the last
// perpetual price.
export const SEQ = 0; // commands so far
export const MARK_PX = 1; // the outside price that decides who is closed out
export const BUG = 2; // which planted bug is active, 0 for none
export const MONEY_IN = 3; // deposits minus withdrawals
export const COINS_IN = 4;
export const TRADES = 5;
export const VOLUME = 6;
export const CLOSED = 7; // positions closed by the exchange
export const MARGIN_LOST = 8;
export const FUND_PAID = 9;
export const WINNERS_PAID = 10;
export const CUTS = 11; // how often a winner was cut short
export const LAST_PX = 12; // add the market: 12 for spot, 13 for perpetual
export const FUNDING_RATE = 14;
export const FUNDING_PAID = 15;
export const TOTALS = 16;

// The part after the decimal point is thrown away, never rounded up.
export const divideDown = (amount, by) => (amount - amount % by) / by;

// amount x part / whole, rounded down. The plain product can pass 2^53, so the whole multiples of `whole`
// are taken out first. Exact as long as (whole x part) stays below 2^53.
export function shareOf(amount, part, whole) {
  const rest = amount % whole;
  return (amount - rest) / whole * part + divideDown(rest * part, whole);
}

export const shareRoundedUp = (amount, part, whole) => amount - shareOf(amount, whole - part, whole);

export const feeOn = (value, partsPerMillion) => shareOf(value, partsPerMillion, 1_000_000);

// The exchange closes a position when margin + profit < value / MAINTENANCE, rounded down. This runs for
// every customer after every command, so it multiplies instead of using divideDown, whose % is slow for
// large numbers. For whole numbers it is the same question.
export function isWeak(size, cost, margin, markPx) {
  if (size === 0) return false;
  const left = margin + size * markPx - cost;
  return (left + 1) * MAINTENANCE <= Math.abs(size) * markPx;
}

// The same rule solved for the price: where this position will be closed.
export function closingPrice(size, cost, margin) {
  if (size === 0) return 0;
  if (size > 0) return divideDown((cost - margin) * MAINTENANCE, size * (MAINTENANCE - 1));
  return divideDown((margin - cost) * MAINTENANCE, -size * (MAINTENANCE + 1));
}
