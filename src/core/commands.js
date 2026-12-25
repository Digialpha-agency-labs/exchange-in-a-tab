// Everything that can happen to the exchange is one of these commands, and nothing else changes it.
//
// A command is three whole numbers of 32 bits, so ten million of them fit into 120 MB and a tape of
// commands is one array. The first number packs what is small: operation, customer, market, side, order
// type, leverage.

export const DEPOSIT = 1;
export const WITHDRAW = 2;
export const ORDER = 3;
export const CANCEL = 4;
export const MARK = 5;
export const FUNDING = 6;
export const PLANT = 7;

export const SPOT = 0;
export const PERP = 1;
export const BUY = 0;
export const SELL = 1;

export const LIMIT = 0; // trade what is possible, let the rest wait in the book
export const MARKET = 1; // trade at any price
export const IOC = 2; // immediate or cancel: like LIMIT, but nothing waits
export const POST = 3; // post-only: wait in the book, or be refused

export const MONEY = 0;
export const COIN = 1;

// What the exchange answers.
export const OK = 0;
export const BAD_INPUT = 1;
export const NO_FUNDS = 2;
export const WOULD_CROSS = 3;
export const NOT_FOUND = 4;
export const BOOK_FULL = 5;
export const UNFILLED = 6;

// An amount of money needs more than 32 bits, so it travels as two numbers: high * HALF + low.
const HALF = 2 ** 30;

function pack(operation, customer = 0, market = 0, side = 0, type = 0, leverage = 0) {
  // A number that is too large would spill over into its neighbour and become somebody else's order.
  const fits = isUpTo(255, customer) && isUpTo(1, market) && isUpTo(1, side) && isUpTo(3, type)
    && isUpTo(31, leverage);
  if (!fits) {
    throw new RangeError(`no such command: ${JSON.stringify({ customer, market, side, type, leverage })}`);
  }
  return operation | customer << 3 | market << 11 | side << 12 | type << 13 | leverage << 15;
}
const isUpTo = (most, number) => Number.isInteger(number) && number >= 0 && number <= most;

export const operationIn = (word) => word & 7;
export const customerIn = (word) => word >> 3 & 255;
export const marketIn = (word) => word >> 11 & 1; // for deposits and withdrawals: MONEY or COIN
export const sideIn = (word) => word >> 12 & 1;
export const typeIn = (word) => word >> 13 & 3;
export const leverageIn = (word) => word >> 15 & 31;
export const amountIn = (high, low) => high * HALF + low;

export const deposit = (customer, amount, asset = MONEY) =>
  [pack(DEPOSIT, customer, asset), Math.floor(amount / HALF), amount % HALF];

export const withdraw = (customer, amount, asset = MONEY) =>
  [pack(WITHDRAW, customer, asset), Math.floor(amount / HALF), amount % HALF];

export const order = ({ customer, market = SPOT, side, type = LIMIT, leverage = 1, px = 0, qty }) =>
  [pack(ORDER, customer, market, side, type, leverage), px, qty];

// The number of an order is the number of the command that placed it.
export const cancel = (customer, orderId) => [pack(CANCEL, customer), 0, orderId];

export const markPrice = (px) => [pack(MARK), px, 0];
export const funding = (rate) => [pack(FUNDING), rate, 0];
export const plantBug = (id) => [pack(PLANT), id, 0];

// The other way round, for showing a command to a person.
export function readCommand([word, a, b]) {
  return {
    operation: operationIn(word),
    customer: customerIn(word),
    market: marketIn(word),
    side: sideIn(word),
    type: typeIn(word),
    leverage: leverageIn(word),
    amount: amountIn(a, b),
    a,
    b,
  };
}
