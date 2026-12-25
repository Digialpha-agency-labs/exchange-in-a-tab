// START HERE. A whole exchange: a ledger, two markets, margin, and what happens when somebody cannot pay.
//
// It has no clock and no chance in it. The same commands always lead to the same state, and that is why it
// can be run backwards: go to an older snapshot and run forward again. Nothing in this folder knows that
// there is a page.
//
//   rules.js        units, limits, fees and account numbers
//   commands.js     the seven things that can happen
//   book.js         who is waiting to trade
//   exchange.js     this file: every movement of money
//   audit.js        the checks after each command
//   fingerprint.js  one short text that stands for the whole state
import {
  CUSTOMERS, ACCOUNTS, TOTALS, CASH, CASH_HELD, COINS, MARGIN, FEES, FUND, CLEARING, OUTSIDE, FUND_ID,
  SEQ, MARK_PX, BUG, MONEY_IN, COINS_IN, TRADES, VOLUME, CLOSED, MARGIN_LOST, FUND_PAID, WINNERS_PAID, CUTS,
  LAST_PX, FUNDING_RATE, FUNDING_PAID, MIN_PX, MAX_PX, MAX_QTY, MAX_POSITION, MAX_MONEY, MAX_COINS,
  MAX_LEVERAGE, MAX_FUNDING_RATE, MAKER_FEE, TAKER_FEE, CLOSING_FEE, FUND_SHARE, CLOSING_BAND,
  accountOf, divideDown, shareOf, shareRoundedUp, feeOn, isWeak, closingPrice,
} from './rules.js';
import {
  DEPOSIT, WITHDRAW, ORDER, CANCEL, MARK, FUNDING, PLANT, SPOT, PERP, BUY, SELL, MARKET, IOC, POST, COIN,
  OK, BAD_INPUT, NO_FUNDS, WOULD_CROSS, NOT_FOUND, BOOK_FULL, UNFILLED,
  operationIn, customerIn, marketIn, sideIn, typeIn, leverageIn, amountIn,
} from './commands.js';
import { OrderBook, queueOf } from './book.js';
import { Audit } from './audit.js';
import { fingerprint } from './fingerprint.js';

// What can become of one fill. The maker is the one whose order was waiting, the taker the one who came.
const FILLED = 0;
const MAKER_CANNOT_PAY = 1;
const TAKER_CANNOT_PAY = 2;

export class Exchange {
  // bugs: planted bugs that the PLANT command may switch on, see src/bugs/. An honest exchange has none.
  constructor(bugs = []) {
    // All numbers of the state share one buffer, so that a snapshot is one copy.
    this.numbers = new Float64Array(ACCOUNTS + 6 * CUSTOMERS + TOTALS);
    let start = 0;
    const next = (length) => this.numbers.subarray(start, start += length);
    this.balances = next(ACCOUNTS);
    this.sizes = next(CUSTOMERS); // perpetual position: above zero is long, below zero is short
    this.costs = next(CUSTOMERS); // what the position was bought for, with the same sign
    this.closedAt = next(CUSTOMERS); // the command that last closed this customer out
    this.closedPx = next(CUSTOMERS); // and the price that did it
    this.cutAt = next(CUSTOMERS); // the command that last cut this winner short
    this.paidIn = next(CUSTOMERS);
    this.totals = next(TOTALS);

    this.book = new OrderBook();
    this.audit = new Audit(this);
    this.fundAllowance = 0; // what the fund may still pay in this command
    this.postings = null; // set to [] to collect what the last command moved
    this.bugs = bugs;
    this.plantedId = 0;
  }

  get seq() { return this.totals[SEQ]; }
  get markPx() { return this.totals[MARK_PX]; }

  // ---- 1. The ledger ----

  // Money and coins move only from one account to another. This is the whole secret of the zero on the page:
  // what leaves one place arrives in another, so the sum cannot change.
  move(from, to, amount, reason) {
    this.write(from, to, amount, amount, reason);
  }

  // The two amounts are always equal. They are separate only so that a planted bug can make them differ.
  write(from, to, left, arrived, reason) {
    if (left === 0 && arrived === 0) return;
    if (from !== OUTSIDE) this.balances[from] -= left;
    if (to !== OUTSIDE) this.balances[to] += arrived;
    if (this.postings) this.postings.push({ from, to, left, arrived, reason });
  }

  // ---- 2. Commands ----

  apply(word, a = 0, b = 0) {
    this.totals[SEQ]++;
    if (this.postings) this.postings.length = 0;
    if (!isWhole(a) || !isWhole(b)) return BAD_INPUT;
    const customer = customerIn(word);
    switch (operationIn(word)) {
      case ORDER:
        return this.placeOrder(customer, marketIn(word), sideIn(word), typeIn(word), leverageIn(word), a, b);
      case CANCEL: return this.cancelOrder(customer, b);
      case MARK: return this.setMarkPrice(a);
      case DEPOSIT: return this.payIn(customer, marketIn(word), amountIn(a, b));
      case WITHDRAW: return this.payOut(customer, marketIn(word), amountIn(a, b));
      case FUNDING: return this.chargeFunding(a);
      case PLANT: return this.plant(a);
      default: return BAD_INPUT;
    }
  }

  payIn(customer, asset, amount) {
    const { totals } = this;
    const isCoin = asset === COIN;
    const isFund = customer === FUND_ID && !isCoin;
    const total = isCoin ? COINS_IN : MONEY_IN;
    if (customer >= CUSTOMERS && !isFund) return BAD_INPUT;
    if (amount <= 0 || totals[total] + amount > (isCoin ? MAX_COINS : MAX_MONEY)) return BAD_INPUT;
    const account = isFund ? FUND : accountOf(customer, isCoin ? COINS : CASH);
    this.move(OUTSIDE, account, amount, 'deposit');
    totals[total] += amount;
    if (!isFund && !isCoin) this.paidIn[customer] += amount;
    return OK;
  }

  payOut(customer, asset, amount) {
    if (customer >= CUSTOMERS || amount <= 0) return BAD_INPUT;
    const isCoin = asset === COIN;
    const account = accountOf(customer, isCoin ? COINS : CASH);
    if (this.balances[account] < amount) return NO_FUNDS;
    this.move(account, OUTSIDE, amount, 'withdrawal');
    this.totals[isCoin ? COINS_IN : MONEY_IN] -= amount;
    if (!isCoin) this.paidIn[customer] -= amount;
    return OK;
  }

  setMarkPrice(px) {
    if (px < MIN_PX || px > MAX_PX) return BAD_INPUT;
    this.totals[MARK_PX] = px;
    this.closeWeakPositions();
    return OK;
  }

  // ---- 3. Orders ----

  placeOrder(customer, market, side, type, leverage, px, qty) {
    if (customer >= CUSTOMERS || qty < 1 || qty > MAX_QTY) return BAD_INPUT;
    if (market === PERP && (leverage < 1 || leverage > MAX_LEVERAGE || this.markPx === 0)) return BAD_INPUT;
    if (type === MARKET) px = side === BUY ? MAX_PX : MIN_PX; // any price will do
    if (px < MIN_PX || px > MAX_PX) return BAD_INPUT;

    let left = qty;
    if (type === POST) {
      if (this.wouldTradeNow(market, side, px)) return WOULD_CROSS;
    } else {
      const traded = this.match(customer, market, side, leverage, px, qty);
      if (traded === null) return NO_FUNDS;
      left -= traded;
    }
    if (left === 0) return OK;
    if (type === MARKET || type === IOC) return left < qty ? OK : UNFILLED;
    return this.letWait(customer, market, side, leverage, px, left);
  }

  wouldTradeNow(market, side, px) {
    return this.book.reaches(queueOf(market, opposite(side)), px);
  }

  // Trades against the best waiting orders, at their prices, until the quantity or the willing orders run
  // out. Returns the traded quantity, or null when the taker ran out of money on the way.
  match(taker, market, side, leverage, px, qty) {
    const { book } = this;
    const queue = queueOf(market, opposite(side));
    let left = qty;
    while (left > 0 && book.reaches(queue, px)) {
      const place = book.bestOrder(queue);
      if (book.ownerAt(place) === taker) {
        this.dropOrder(place); // nobody trades with themselves: the older order goes
        continue;
      }
      const fillQty = Math.min(left, book.qtyAt(place));
      const outcome = market === SPOT
        ? this.fillSpot(taker, side, place, fillQty)
        : this.fillPerp(taker, side, leverage, place, fillQty);
      if (outcome === TAKER_CANNOT_PAY) return null;
      if (outcome === MAKER_CANNOT_PAY) this.dropOrder(place);
      else left -= fillQty;
    }
    return qty - left;
  }

  letWait(customer, market, side, leverage, px, qty) {
    const free = accountOf(customer, assetPaidWith(market, side));
    const amount = this.amountToHold(market, side, leverage, px, qty);
    if (this.balances[free] < amount) return NO_FUNDS;
    if (this.book.isFull) return BOOK_FULL;
    this.move(free, heldPartOf(free), amount, 'hold');
    this.book.add(this.seq, customer, market, side, leverage, px, qty);
    return OK;
  }

  // A waiting order sets its money aside, so that it can be paid for whenever somebody takes it.
  // Fees and margin round down, so the parts of an order never need more than was held for the whole.
  amountToHold(market, side, leverage, px, qty) {
    if (market === SPOT && side === SELL) return qty;
    const value = px * qty;
    const price = market === SPOT ? value : divideDown(value, leverage);
    return price + feeOn(value, MAKER_FEE);
  }

  cancelOrder(customer, orderId) {
    const place = this.book.placeOf(orderId);
    if (!this.book.isOwnedBy(place, customer)) return NOT_FOUND;
    this.dropOrder(place);
    return OK;
  }

  dropOrder(place) {
    this.release(place, this.book.qtyAt(place));
  }

  // Takes a quantity off a waiting order and frees what was held for it.
  release(place, qty) {
    const { book } = this;
    const free = accountOf(book.ownerAt(place), assetPaidWith(book.marketAt(place), book.sideAt(place)));
    this.move(heldPartOf(free), free, this.heldFor(place, qty), 'released');
    book.reduce(place, qty);
  }

  // Counted as "before minus after", so that whatever the rounding does, the parts add up to what was held.
  heldFor(place, qty) {
    const { book } = this;
    const amount = (someQty) => this.amountToHold(
      book.marketAt(place), book.sideAt(place), book.leverageAt(place), book.pxAt(place), someQty,
    );
    const before = book.qtyAt(place);
    return amount(before) - amount(before - qty);
  }

  // ---- 4. Fees ----

  payFee(customer, value, rate) {
    this.move(accountOf(customer, CASH), FEES, feeOn(value, rate), 'fee');
  }

  recordTrade(market, px, qty) {
    this.totals[TRADES]++;
    this.totals[VOLUME] += px * qty;
    this.totals[LAST_PX + market] = px;
  }

  // ---- 5. Spot: money against coins ----

  fillSpot(taker, side, place, qty) {
    const maker = this.book.ownerAt(place);
    const px = this.book.pxAt(place);
    const value = px * qty;

    const canPay = side === BUY
      ? this.balances[accountOf(taker, CASH)] >= value + feeOn(value, TAKER_FEE)
      : this.balances[accountOf(taker, COINS)] >= qty;
    if (!canPay) return TAKER_CANNOT_PAY;

    // The maker set this aside when the order was placed, so the maker can always pay.
    this.release(place, qty);
    const buyer = side === BUY ? taker : maker;
    const seller = side === BUY ? maker : taker;
    this.move(accountOf(buyer, CASH), accountOf(seller, CASH), value, 'price');
    this.move(accountOf(seller, COINS), accountOf(buyer, COINS), qty, 'coins');
    this.payFee(taker, value, TAKER_FEE);
    this.payFee(maker, value, MAKER_FEE);
    this.recordTrade(SPOT, px, qty);
    return FILLED;
  }

  // ---- 6. Perpetuals: a bet on the price, secured by margin ----

  // Both sides are worked out before anything is written, so that a trade happens completely or not at all.
  fillPerp(taker, side, leverage, place, qty) {
    const px = this.book.pxAt(place);
    const direction = side === BUY ? 1 : -1;
    const makerPlan = this.planMaker(place, -direction, qty);
    if (!makerPlan) return MAKER_CANNOT_PAY;
    const takerPlan = this.planFill(taker, direction, qty, px, leverage, TAKER_FEE, 0);
    if (!takerPlan) return TAKER_CANNOT_PAY;
    this.settle(taker, takerPlan);
    this.settleMaker(place, qty, makerPlan);
    this.recordTrade(PERP, px, qty);
    return FILLED;
  }

  planMaker(place, direction, qty) {
    const { book } = this;
    const released = this.heldFor(place, qty);
    return this.planFill(
      book.ownerAt(place), direction, qty, book.pxAt(place), book.leverageAt(place), MAKER_FEE, released,
    );
  }

  // What a fill would do to one customer. direction is 1 for buying and -1 for selling; `released` is money
  // that becomes free with this fill. Returns null if the customer could not carry the result.
  planFill(customer, direction, qty, px, leverage, feeRate, released) {
    const value = qty * px;
    let size = this.sizes[customer];
    let cost = this.costs[customer];
    let margin = this.balances[accountOf(customer, MARGIN)];
    let profit = 0;
    let marginBack = 0;
    let marginAdded = 0;
    let opening = qty;

    if (size * direction < 0) { // against the position they have: this closes some of it first
      const closing = Math.min(qty, Math.abs(size));
      const share = this.shareOfPosition(customer, closing, px);
      profit = share.profit;
      marginBack = Math.max(0, share.margin + profit);
      margin += profit - marginBack;
      if (margin < 0) return null;
      size += direction * closing;
      cost -= share.cost;
      opening -= closing;
    }
    if (opening > 0) {
      const openingValue = opening * px;
      // Whoever buys above the mark price has lost the difference already, so it is paid up front.
      const lostAtOnce = Math.max(0, direction * (px - this.markPx) * opening);
      marginAdded = divideDown(openingValue, leverage) + lostAtOnce;
      margin += marginAdded;
      size += direction * opening;
      cost += direction * openingValue;
    }

    const cash = this.balances[accountOf(customer, CASH)] + released + marginBack;
    if (cash < marginAdded + feeOn(value, feeRate)) return null;
    if (Math.abs(size) > MAX_POSITION) return null;
    if (isWeak(size, cost, margin, this.markPx)) return null;
    return { size, cost, profit, marginBack, marginAdded, value, feeRate };
  }

  // The part of a position that closes at px: what it cost, the margin behind it, and what it won or lost.
  // Every rounding here is in favour of the part that stays open: the closed part takes along a little more
  // of the cost and a little less of the margin. So a position that was strong enough before a cut is strong
  // enough after it.
  shareOfPosition(customer, qty, px) {
    const size = this.sizes[customer];
    const allCost = this.costs[customer];
    const allMargin = this.balances[accountOf(customer, MARGIN)];
    const whole = Math.abs(size);
    // The last part takes everything that is left, also what rounding left behind.
    const isAll = qty === whole;
    if (isAll) return { cost: allCost, margin: allMargin, profit: size * px - allCost };
    const cost = size > 0 ? shareRoundedUp(allCost, qty, whole) : -shareOf(-allCost, qty, whole);
    return { cost, margin: shareOf(allMargin, qty, whole), profit: Math.sign(size) * qty * px - cost };
  }

  settle(customer, plan) {
    const cash = accountOf(customer, CASH);
    const margin = accountOf(customer, MARGIN);
    this.bookProfit(customer, plan.profit);
    this.move(margin, cash, plan.marginBack, 'margin back');
    this.move(cash, margin, plan.marginAdded, 'margin');
    this.payFee(customer, plan.value, plan.feeRate);
    this.sizes[customer] = plan.size;
    this.costs[customer] = plan.cost;
  }

  settleMaker(place, qty, plan) {
    const maker = this.book.ownerAt(place);
    this.release(place, qty);
    this.settle(maker, plan);
  }

  // Winners are paid from the clearing account and losers pay into it. It can be below zero for as long as
  // the losers have not closed yet. What it lacks is then exactly the profit that is still open, which is
  // rule 4 of the audit.
  bookProfit(customer, profit, reason = 'profit') {
    const margin = accountOf(customer, MARGIN);
    if (profit > 0) this.move(CLEARING, margin, profit, reason);
    else this.move(margin, CLEARING, -profit, 'loss');
  }

  // ---- 7. When somebody cannot carry the loss ----

  // Who pays, in this order: the customer's own margin, the insurance fund, the customers who are winning.

  closeWeakPositions() {
    const { balances, sizes, costs } = this;
    this.fundAllowance = divideDown(balances[FUND], FUND_SHARE);
    for (let customer = 0; customer < CUSTOMERS; customer++) {
      const margin = balances[accountOf(customer, MARGIN)];
      if (isWeak(sizes[customer], costs[customer], margin, this.markPx)) this.liquidate(customer);
    }
  }

  liquidate(customer) {
    const { totals, sizes } = this;
    for (const place of this.book.placesOf(customer, PERP)) this.dropOrder(place);

    const marginBefore = this.balances[accountOf(customer, MARGIN)];
    this.closedPx[customer] = closingPrice(sizes[customer], this.costs[customer], marginBefore);
    this.closedAt[customer] = this.seq;

    const returned = this.closeInTheBook(customer);
    if (sizes[customer] !== 0) this.closeAgainstWinners(customer);

    totals[CLOSED]++;
    totals[MARGIN_LOST] += Math.max(0, marginBefore - returned);
  }

  // First the position is sold to whoever is waiting in the book. The price at which the margin is just used
  // up is called the bankruptcy price. Down to there the customer pays. Below it the insurance fund would
  // have to add the difference, so the sale goes on only if mayFundPay agrees. Whatever is not sold here is
  // left for closeAgainstWinners. Returns what the customer got back.
  closeInTheBook(customer) {
    const { book, sizes } = this;
    const isLong = sizes[customer] > 0;
    const queue = queueOf(PERP, isLong ? BUY : SELL);
    const makerDirection = isLong ? 1 : -1; // the maker takes over what the customer gives up
    let returned = 0;

    while (sizes[customer] !== 0 && book.hasOrders(queue)) {
      const place = book.bestOrder(queue);
      const px = book.pxAt(place);
      const qty = Math.min(Math.abs(sizes[customer]), book.qtyAt(place));
      const makerPlan = this.planMaker(place, makerDirection, qty);
      if (!makerPlan) {
        this.dropOrder(place);
        continue;
      }
      const share = this.shareOfPosition(customer, qty, px);
      const missing = -(share.margin + share.profit);
      if (missing > 0 && !this.mayFundPay(missing, isLong ? this.markPx - px : px - this.markPx)) break;

      this.bookProfit(customer, share.profit);
      if (missing > 0) this.payFromFund(customer, missing);
      else returned += this.returnMargin(customer, -missing, px * qty);
      sizes[customer] -= makerDirection * qty;
      this.costs[customer] -= share.cost;
      this.settleMaker(place, qty, makerPlan);
      this.recordTrade(PERP, px, qty);
    }
    return returned;
  }

  // Without these two limits three friends could empty the fund: one is closed out, one has the other side,
  // and one waits in the book with a bid far below the market. The fund pays when the market itself has
  // jumped past a customer's margin, not because somebody bids low. And one price change never takes more
  // than a tenth of the fund, however many accounts work together.
  mayFundPay(amount, worseThanMark) {
    return worseThanMark * CLOSING_BAND <= this.markPx && amount <= this.fundAllowance;
  }

  payFromFund(customer, amount) {
    this.fundAllowance -= amount;
    this.move(FUND, accountOf(customer, MARGIN), amount, 'fund pays');
    this.totals[FUND_PAID] += amount;
  }

  // The fee for being closed out goes to the fund, because the fund is what pays when the next one falls
  // too far.
  returnMargin(customer, amount, value) {
    const margin = accountOf(customer, MARGIN);
    const fee = Math.min(amount, feeOn(value, CLOSING_FEE));
    this.move(margin, FUND, fee, 'closing fee');
    this.move(margin, accountOf(customer, CASH), amount - fee, 'margin back');
    return amount - fee;
  }

  // Nobody is left to trade with at a price that the margin or the fund may pay for. The rest closes against
  // the customers with the largest gains, at the loser's bankruptcy price. The loser was healthy at the last
  // mark price, so the bankruptcy price is better for the winners than that one was: they lose a part of what
  // this price change gave them and nothing of what they had before. Exchanges call this auto-deleveraging.
  closeAgainstWinners(loser) {
    const size = this.sizes[loser];
    const cost = this.costs[loser];
    const margin = accountOf(loser, MARGIN);
    const qty = Math.abs(size);

    // Rounded so that the loser never ends below zero. The crumbs of the rounding go to the fund.
    const exactPx = (cost - this.balances[margin]) / size;
    const px = clamp(size > 0 ? Math.ceil(exactPx) : Math.floor(exactPx), 1, MAX_PX);
    this.bookProfit(loser, size * px - cost);
    this.move(margin, FUND, this.balances[margin], 'rest to fund');
    this.sizes[loser] = 0;
    this.costs[loser] = 0;

    let left = qty;
    for (const winner of this.winnersAgainst(size)) {
      if (left === 0) break;
      const cut = Math.min(left, Math.abs(this.sizes[winner]));
      this.cutShort(winner, cut, px);
      left -= cut;
    }
    this.totals[TRADES]++;
    this.totals[VOLUME] += px * qty;
  }

  // Everybody on the other side, largest open gain first. Equal gains go by customer number, so that a
  // replay agrees.
  winnersAgainst(size) {
    const gain = (customer) => this.sizes[customer] * this.markPx - this.costs[customer];
    const others = [];
    for (let customer = 0; customer < CUSTOMERS; customer++) {
      if (this.sizes[customer] * size < 0) others.push({ customer, gain: gain(customer) });
    }
    others.sort((a, b) => b.gain - a.gain || a.customer - b.customer);
    return others.map((other) => other.customer);
  }

  cutShort(winner, qty, px) {
    const direction = Math.sign(this.sizes[winner]);
    const share = this.shareOfPosition(winner, qty, px);
    this.bookProfit(winner, share.profit, 'profit, cut short');
    const back = Math.max(0, share.margin + share.profit);
    this.move(accountOf(winner, MARGIN), accountOf(winner, CASH), back, 'margin back');
    this.sizes[winner] -= direction * qty;
    this.costs[winner] -= share.cost;
    this.cutAt[winner] = this.seq;
    this.totals[CUTS]++;
    // What they would have had at the market price, and did not get.
    this.totals[WINNERS_PAID] += Math.max(0, direction * (this.markPx - px) * qty);
  }

  // ---- 8. Funding ----

  // Now and then one side of the market pays the other, which keeps the bets near the outside price. A rate
  // above zero means that longs pay shorts. Only what was really collected is handed out, and the crumbs go
  // to the fund.
  chargeFunding(rate) {
    const { balances, sizes, markPx } = this;
    if (rate === 0 || Math.abs(rate) > MAX_FUNDING_RATE || markPx === 0) return BAD_INPUT;

    let collected = 0;
    let payingSize = 0;
    for (let customer = 0; customer < CUSTOMERS; customer++) {
      if (sizes[customer] * rate <= 0) continue;
      const margin = accountOf(customer, MARGIN);
      const size = Math.abs(sizes[customer]);
      const payment = Math.min(balances[margin], feeOn(size * markPx, Math.abs(rate)));
      this.move(margin, CLEARING, payment, 'funding');
      collected += payment;
      payingSize += size;
    }

    let left = collected;
    for (let customer = 0; customer < CUSTOMERS; customer++) {
      if (sizes[customer] * rate >= 0) continue;
      const payment = shareOf(collected, Math.abs(sizes[customer]), payingSize);
      this.move(CLEARING, accountOf(customer, MARGIN), payment, 'funding');
      left -= payment;
    }
    this.move(CLEARING, FUND, left, 'crumbs');

    this.totals[FUNDING_RATE] = rate;
    this.totals[FUNDING_PAID] += collected;
    this.closeWeakPositions(); // paying may have been too much for somebody
    return OK;
  }

  // ---- 9. Planted bugs ----

  // A planted bug is this same class with one method replaced. Which one is active belongs to the state, so
  // that a rewind to an earlier command also gives back the honest exchange.
  plant(id) {
    if (!this.bugs.some((bug) => bug.id === id)) return BAD_INPUT;
    this.totals[BUG] = id;
    this.followPlantedBug();
    return OK;
  }

  followPlantedBug() {
    const id = this.totals[BUG];
    if (id === this.plantedId) return;
    this.plantedId = id;
    const bug = this.bugs.find((other) => other.id === id);
    Object.setPrototypeOf(this, bug ? bug.breaks(Exchange).prototype : Exchange.prototype);
  }

  // ---- 10. Checking, comparing, going back ----

  // The number of the first broken rule, 0 if everything holds. Details are in exchange.fault.
  check() { return this.audit.run(); }
  checkHolds() { return this.audit.runHolds(); }
  get fault() { return this.audit.fault; }

  fingerprint() { return fingerprint(this); }

  snapshot() {
    return { numbers: this.numbers.slice(), book: this.book.snapshot() };
  }

  restore(saved) {
    this.numbers.set(saved.numbers);
    this.book.restore(saved.book);
    this.audit.fault = null;
    this.followPlantedBug();
  }
}

const opposite = (side) => 1 - side;
// Prices, quantities and rates are whole numbers of 32 bits, on the tape too. Not NaN, not 1000.5.
const isWhole = (number) => (number | 0) === number;
const clamp = (number, low, high) => Math.max(low, Math.min(high, number));

// Selling coins on the spot market takes coins, everything else takes money.
const assetPaidWith = (market, side) => (market === SPOT && side === SELL ? COINS : CASH);
// Coins are held one place further on, just like cash.
const heldPartOf = (account) => account + CASH_HELD - CASH;
