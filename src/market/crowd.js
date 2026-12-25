// The invented customers. They look at the exchange and answer with one command at a time; they never write
// to it.
//
// Only + - * / and whole-number steps are used, so the same seed gives the same crowd on every machine. The
// order in which random numbers are drawn is part of that: changing it changes every link that was ever
// shared.
import {
  CUSTOMERS, FUND_ID, CASH, COINS, MIN_PX, MAX_PX, MAX_POSITION, accountOf,
} from '../core/rules.js';
import {
  SPOT, PERP, BUY, SELL, LIMIT, MARKET, POST, MONEY, COIN, deposit, withdraw, order, cancel, markPrice,
} from '../core/commands.js';

const DOLLAR = 100_000; // in the money unit of the exchange
const HOME_PX = 240_000; // the outside price wanders around this one

export const VISITOR = 0;
export const MAKERS = 6; // customers 1 to 6 are market makers
const LEVELS = 6; // price levels each of them quotes, on both sides of both markets
const QUOTES_EACH = 4 * LEVELS;
const QUOTES = MAKERS * QUOTES_EACH;

const STARTING_COMMANDS = 2 + CUSTOMERS * 2;
const TICKS_PER_PRICE = 40;
const SHOCK_STEPS = 8;
const LEVERAGES = [2, 3, 5, 5, 8, 10, 10, 12, 15, 20, 20];

// The phases of one shock step.
const MOVE_PRICE = 0;
const PULL_QUOTES = 1;
const QUOTE_AGAIN = 2;

export class Crowd {
  constructor(seed) {
    this.randomState = seed >>> 0;
    this.outsidePx = HOME_PX;
    this.started = 0; // opening deposits already made
    this.ticks = 0;
    this.nextQuote = 0;
    this.quoteToReplace = -1; // pulled by the last command, to be placed again by the next one
    this.shockSteps = 0;
    this.shockFactor = 0; // per step, in thousandths
    this.shockPhase = MOVE_PRICE;
    this.quoteIds = new Float64Array(QUOTES); // order number of each quote
    this.orderIds = new Float64Array(CUSTOMERS); // last waiting order of each customer
  }

  save() {
    return { ...this, quoteIds: this.quoteIds.slice(), orderIds: this.orderIds.slice() };
  }

  restore(saved) {
    Object.assign(this, saved, { quoteIds: saved.quoteIds.slice(), orderIds: saved.orderIds.slice() });
  }

  // A number from 0 up to 1 (mulberry32, public domain).
  random() {
    this.randomState = (this.randomState + 0x6D2B79F5) >>> 0;
    let mixed = this.randomState;
    mixed = Math.imul(mixed ^ mixed >>> 15, mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61);
    return ((mixed ^ mixed >>> 14) >>> 0) / 2 ** 32;
  }

  // The outside price moves in a few hard steps, faster than most customers can react.
  shock(factorPerStep) {
    this.shockSteps = SHOCK_STEPS;
    this.shockFactor = factorPerStep;
    this.shockPhase = MOVE_PRICE;
    this.nextQuote = 0;
    this.quoteToReplace = -1;
  }

  // ---- the next command of the market ----
  next(exchange) {
    if (this.started < STARTING_COMMANDS) return this.openingCommand(this.started++);
    if (this.quoteToReplace >= 0) {
      const quote = this.quoteToReplace;
      this.quoteToReplace = -1;
      return this.placeQuote(exchange, quote);
    }
    if (this.shockSteps > 0) return this.shockCommand(exchange);

    this.ticks++;
    if (this.ticks % TICKS_PER_PRICE === 0) {
      this.outsidePx = this.wanderedPx();
      return markPrice(this.outsidePx);
    }
    if (this.random() < 0.5) {
      const upkeep = this.quoteUpkeep(exchange);
      if (upkeep) return upkeep;
    }
    const ordinaryCustomers = CUSTOMERS - 1 - MAKERS;
    return this.customerCommand(exchange, 1 + MAKERS + Math.floor(this.random() * ordinaryCustomers));
  }

  openingCommand(index) {
    if (index === 0) return markPrice(HOME_PX);
    if (index === 1) return deposit(FUND_ID, 9_000 * DOLLAR);
    const customer = index - 2 >> 1;
    const isCoin = index % 2 === 1;
    if (isCoin) return deposit(customer, this.openingCoins(customer), COIN);
    return deposit(customer, this.openingMoney(customer), MONEY);
  }

  openingMoney(customer) {
    if (customer === VISITOR) return 25_000 * DOLLAR;
    if (customer <= MAKERS) return 12_000_000 * DOLLAR;
    return this.purse();
  }

  openingCoins(customer) {
    if (customer === VISITOR) return 5_000;
    if (customer <= MAKERS) return 3_000_000;
    return 100 + Math.floor(this.random() * 4_000);
  }

  // Many small customers and a few large ones.
  purse() {
    const luck = this.random();
    return Math.floor((300 + luck * luck * luck * 9_000) * DOLLAR);
  }

  // A small random step, pulled gently back to where the price started.
  wanderedPx() {
    const px = this.outsidePx;
    const step = px * (this.random() + this.random() - 1) * 0.0009;
    const pull = (HOME_PX - px) / 5_000;
    return Math.max(3_000, Math.min(4_000_000, Math.round(px + step + pull)));
  }

  // ---- market makers ----
  quoteUpkeep(exchange) {
    const quote = this.nextQuote = (this.nextQuote + 1 + Math.floor(this.random() * 5)) % QUOTES;
    const px = exchange.book.pxOf(this.quoteIds[quote]);
    if (px === 0) return this.placeQuote(exchange, quote);
    const isStale = Math.abs(px - this.quotePx(exchange, quote)) > this.outsidePx * 0.0009;
    if (!isStale) return null;
    this.quoteToReplace = quote;
    return this.pullQuote(quote);
  }

  describeQuote(quote) {
    return {
      maker: 1 + Math.floor(quote / QUOTES_EACH),
      market: quote >> 1 & 1,
      side: quote & 1,
      level: Math.floor(quote % QUOTES_EACH / 4),
    };
  }

  quotePx(exchange, quote) {
    const { maker, market, side, level } = this.describeQuote(quote);
    const px = this.outsidePx;
    // A maker who already holds a lot asks for less, to get rid of it.
    const lean = market === PERP ? exchange.sizes[maker] / MAX_POSITION * 0.004 : 0;
    const levelStep = this.shockSteps > 0 ? 0.0034 : 0.0007;
    const gap = (0.00025 + maker * 0.00004 + level * levelStep) * px;
    return clampPx(px - lean * px + (side === BUY ? -gap : gap));
  }

  placeQuote(exchange, quote) {
    const { maker, market, side, level } = this.describeQuote(quote);
    const inShock = this.shockSteps > 0;
    const marketSize = market === PERP ? 2.5 : 1;
    const courage = inShock ? 0.55 : 1;
    const qty = Math.floor((300 + this.random() * 900) * (1 + level * 0.7) * marketSize * courage);
    const type = market === SPOT && inShock ? LIMIT : POST;
    this.quoteIds[quote] = exchange.seq + 1;
    const px = this.quotePx(exchange, quote);
    return order({ customer: maker, market, side, type, leverage: 2, px, qty });
  }

  pullQuote(quote) {
    return cancel(this.describeQuote(quote).maker, this.quoteIds[quote]);
  }

  // One price step of a shock: makers pull everything, quote again further apart, then the mark price
  // follows.
  shockCommand(exchange) {
    if (this.shockPhase === MOVE_PRICE) {
      this.outsidePx = clampPx(this.outsidePx * this.shockFactor / 1000);
      this.shockPhase = PULL_QUOTES;
      this.nextQuote = 0;
    }
    if (this.shockPhase === PULL_QUOTES) {
      while (this.nextQuote < QUOTES) {
        const quote = this.nextQuote++;
        if (exchange.book.pxOf(this.quoteIds[quote]) > 0) return this.pullQuote(quote);
      }
      this.shockPhase = QUOTE_AGAIN;
      this.nextQuote = 0;
    }
    if (this.nextQuote < QUOTES) return this.placeQuote(exchange, this.nextQuote++);
    this.nextQuote = 0;
    this.shockPhase = MOVE_PRICE;
    this.shockSteps--;
    return markPrice(this.outsidePx);
  }

  // ---- ordinary customers ----
  customerCommand(exchange, customer) {
    const mood = this.random();
    const cash = exchange.balances[accountOf(customer, CASH)];
    const coins = exchange.balances[accountOf(customer, COINS)];
    const size = exchange.sizes[customer];
    const orderId = this.orderIds[customer];
    const isWaiting = exchange.book.pxOf(orderId) > 0;

    const isBroke = cash < 80 * DOLLAR && coins < 50 && size === 0 && !isWaiting;
    if (isBroke) return deposit(customer, this.purse());
    if (cash > 60_000 * DOLLAR) return withdraw(customer, Math.floor(cash / 2));

    if (size === 0 && mood < 0.3 && cash > 60 * DOLLAR) return this.openPosition(customer, cash);
    if (size !== 0 && mood < 0.02) return this.closePosition(customer, size);
    if (isWaiting && mood < 0.45) return cancel(customer, orderId);
    return this.tradeSpot(exchange, customer, cash, coins, !isWaiting && mood < 0.75);
  }

  openPosition(customer, cash) {
    const leverage = LEVERAGES[Math.floor(this.random() * LEVERAGES.length)];
    const wanted = Math.floor(cash * (0.3 + this.random() * 0.5) * leverage / this.outsidePx);
    const side = this.random() < 0.66 ? BUY : SELL; // most people bet on a rise
    const qty = Math.max(1, Math.min(60_000, wanted));
    return order({ customer, market: PERP, side, type: MARKET, leverage, qty });
  }

  closePosition(customer, size) {
    const side = size > 0 ? SELL : BUY;
    return order({ customer, market: PERP, side, type: MARKET, leverage: 10, qty: Math.abs(size) });
  }

  tradeSpot(exchange, customer, cash, coins, mayWait) {
    const isSelling = coins > 40 && (cash < 40 * DOLLAR || this.random() < 0.5);
    const side = isSelling ? SELL : BUY;
    const most = isSelling ? coins : Math.floor(cash * 0.4 / this.outsidePx);
    const qty = Math.max(1, Math.floor(most * (0.1 + this.random() * 0.6)));
    if (!mayWait) return order({ customer, market: SPOT, side, type: MARKET, qty });

    const distance = (this.random() * this.random() * 0.012 + 0.0001) * this.outsidePx;
    const type = this.random() < 0.4 ? POST : LIMIT;
    const px = clampPx(this.outsidePx + (isSelling ? distance : -distance));
    this.orderIds[customer] = exchange.seq + 1;
    return order({ customer, market: SPOT, side, type, px, qty });
  }
}

const clampPx = (px) => Math.max(MIN_PX, Math.min(MAX_PX, Math.round(px)));
