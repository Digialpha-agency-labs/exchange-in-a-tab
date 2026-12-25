// Figures and names as people read them. Amounts arrive in the units of src/core/rules.js.
const CENTS = 100;
const MONEY_UNITS = 100_000; // in one dollar
const COIN_UNITS = 1000; // in one TAB
const MINUS = '−';

const ACCOUNTS_EACH = 5;
const CUSTOMERS = 240;
const FIRST_HOUSE_ACCOUNT = CUSTOMERS * ACCOUNTS_EACH;

const ORDER_TYPES = ['limit', 'market', 'ioc', 'post'];

// 1234567 as 1,234,567
const grouped = (number) => String(number).replace(/\B(?=(\d{3})+$)/g, ',');

const withDecimals = (amount, unitsInOne, digits) => {
  const size = Math.abs(amount);
  const rest = size % unitsInOne;
  return grouped((size - rest) / unitsInOne) + '.' + String(rest).padStart(digits, '0');
};

const plain = {
  count: grouped,
  exact: (amount) => (amount < 0 ? MINUS : '') + withDecimals(amount, MONEY_UNITS, 5),
  dollars: (amount) => (amount < 0 ? MINUS : '') + '$' + grouped(Math.round(Math.abs(amount) / MONEY_UNITS)),
  price: (cents) => withDecimals(Math.round(cents), CENTS, 2),
  coins: (qty) => withDecimals(qty, COIN_UNITS, 3),
  coinsNamed: (qty) => withDecimals(qty, COIN_UNITS, 3) + ' TAB',
  percent: (part) => Math.round(part * 100) + '%',
  fundingRate: (rate) => Math.abs(rate) / 10_000 + '%',
};

// The same figures for use inside a sentence. In a right-to-left sentence each one needs its own
// left-to-right island, or the browser moves its sign and its unit to the wrong side.
const LEFT_TO_RIGHT = '\u2066';
const END = '\u2069';
const island = (format) => (value) => (W.isRightToLeft ? LEFT_TO_RIGHT + format(value) + END : format(value));
const T = Object.fromEntries(Object.entries(plain).map(([name, format]) => [name, island(format)]));

const capitalised = (text) => text[0].toUpperCase() + text.slice(1);

function accountName(account) {
  if (account < 0) return W.outside;
  if (account >= FIRST_HOUSE_ACCOUNT) return W.house[account - FIRST_HOUSE_ACCOUNT];
  return W.account(Math.floor(account / ACCOUNTS_EACH), account % ACCOUNTS_EACH);
}

function holdsCoins(account) {
  if (account < 0 || account >= FIRST_HOUSE_ACCOUNT) return false;
  const kind = account % ACCOUNTS_EACH;
  return kind === 2 || kind === 3;
}

// What one account holds here and in the second exchange, for src/second/compare.js.
function describeDifference({ account, customer, here, there }) {
  if (account === undefined) return W.otherPosition(W.who(customer), T.coinsNamed(here), T.coinsNamed(there));
  const amount = holdsCoins(account) ? T.coinsNamed : (units) => W.dollarsNamed(T.exact(units));
  return W.otherAmount(capitalised(accountName(account)), amount(Math.abs(here - there)), here > there);
}
const MAX_DIFFERENCES = 3;
const describeDifferences = (found) => found.slice(0, MAX_DIFFERENCES).map(describeDifference).join(' ');

// A command, as src/core/commands.js reads it, in words.
function describeCommand({ operation, customer, market, side, type, amount, a, b }) {
  const name = W.who(customer);
  const isSecond = market === 1; // the perpetual market, or coins instead of money
  switch (operation) {
    case 1: return W.paidIn(name, isSecond ? T.coinsNamed(amount) : T.dollars(amount));
    case 2: return W.withdrawn(name, isSecond ? T.coinsNamed(amount) : T.dollars(amount));
    case 4: return W.cancels(name, T.count(b));
    case 5: return W.newMarkPrice(T.price(a));
    case 6: return W.funding(a > 0, T.fundingRate(a));
    case 7: return W.bugPlanted;
    default: return W.order({
      name,
      isSale: side === 1,
      qty: T.coinsNamed(b),
      isPerpetual: isSecond,
      type: ORDER_TYPES[type],
      px: T.price(a),
    });
  }
}
