// The order book: who is waiting, at which price, in which order.
//
// Best price first, and at the same price the older order first. There are four queues, two sides on two
// markets.
//
// All orders live in one array of whole numbers, seven per order, and each knows its neighbours at the same
// price. The reason is the slider, not the matching: a snapshot has to be a plain copy (tools/bench.mjs
// prints what it costs).
import { MAX_ORDERS } from './rules.js';
import { BUY, SELL } from './commands.js';

const ID = 0;
const OWNER = 1;
const KIND = 2; // queue and leverage in one number
const PX = 3;
const LEFT = 4; // quantity still waiting
const NEXT = 5; // the younger neighbour at the same price
const PREVIOUS = 6; // the older one
const FIELDS = 7;

const NOBODY = -1;
const QUEUES = 4;

export const queueOf = (market, side) => market * 2 + side;

export class OrderBook {
  constructor() {
    this.orders = new Int32Array(MAX_ORDERS * FIELDS);
    this.used = 0; // places in the array that have ever been taken
    this.free = NOBODY; // first of the places that were given back
    this.placeOfId = new Map();

    // One price level per place, worst price first, so that the best is at the end and leaves without
    // moving the others.
    const perQueue = () => Array.from({ length: QUEUES }, () => new Int32Array(MAX_ORDERS));
    this.levelPx = perQueue();
    this.oldest = perQueue();
    this.youngest = perQueue();
    this.levels = [0, 0, 0, 0];
  }

  // ---- reading; `place` is where an order starts in the array ----
  ownerAt(place) { return this.orders[place + OWNER]; }
  pxAt(place) { return this.orders[place + PX]; }
  qtyAt(place) { return this.orders[place + LEFT]; }
  marketAt(place) { return this.orders[place + KIND] >> 1 & 1; }
  sideAt(place) { return this.orders[place + KIND] & 1; }
  leverageAt(place) { return this.orders[place + KIND] >> 2; }

  get count() { return this.placeOfId.size; }
  get isFull() { return this.free === NOBODY && this.used >= MAX_ORDERS; }

  placeOf(id) { return this.placeOfId.get(id) ?? NOBODY; }
  isOwnedBy(place, customer) { return place !== NOBODY && this.ownerAt(place) === customer; }

  // The price an order waits at, 0 if it is gone.
  pxOf(id) {
    const place = this.placeOf(id);
    return place === NOBODY ? 0 : this.pxAt(place);
  }

  hasOrders(queue) { return this.levels[queue] > 0; }
  bestPx(queue) { return this.levelPx[queue][this.levels[queue] - 1]; }
  bestOrder(queue) { return this.oldest[queue][this.levels[queue] - 1]; }

  // Is somebody in this queue willing to trade at px or better?
  reaches(queue, px) {
    if (!this.hasOrders(queue)) return false;
    const best = this.bestPx(queue);
    return sideOfQueue(queue) === SELL ? best <= px : best >= px;
  }

  // A buyer who pays at least what a seller asks should have traded, not waited.
  isCrossed(market) {
    const bids = queueOf(market, BUY);
    return this.hasOrders(bids) && this.reaches(queueOf(market, SELL), this.bestPx(bids));
  }

  // ---- changing ----
  add(id, customer, market, side, leverage, px, qty) {
    const { orders } = this;
    const queue = queueOf(market, side);
    const place = this.takePlace();
    orders[place + ID] = id;
    orders[place + OWNER] = customer;
    orders[place + KIND] = queue | leverage << 2;
    orders[place + PX] = px;
    orders[place + LEFT] = qty;
    orders[place + NEXT] = NOBODY;
    this.placeOfId.set(id, place);

    const level = this.findLevel(queue, px);
    if (level < this.levels[queue] && this.levelPx[queue][level] === px) {
      const last = this.youngest[queue][level];
      orders[place + PREVIOUS] = last;
      orders[last + NEXT] = place;
      this.youngest[queue][level] = place;
    } else {
      orders[place + PREVIOUS] = NOBODY;
      this.openLevel(queue, level, px, place);
    }
  }

  // Takes a quantity off an order. An order with nothing left is gone.
  reduce(place, qty) {
    if (qty === this.qtyAt(place)) this.remove(place);
    else this.orders[place + LEFT] -= qty;
  }

  remove(place) {
    const { orders } = this;
    const older = orders[place + PREVIOUS];
    const younger = orders[place + NEXT];
    if (older === NOBODY || younger === NOBODY) this.leaveEndOfLevel(place, older, younger);
    if (older !== NOBODY) orders[older + NEXT] = younger;
    if (younger !== NOBODY) orders[younger + PREVIOUS] = older;

    this.placeOfId.delete(orders[place + ID]);
    orders[place + ID] = 0;
    orders[place + NEXT] = this.free;
    this.free = place;
  }

  leaveEndOfLevel(place, older, younger) {
    const queue = this.orders[place + KIND] & 3;
    const level = this.findLevel(queue, this.pxAt(place));
    if (older === NOBODY && younger === NOBODY) this.closeLevel(queue, level);
    else if (older === NOBODY) this.oldest[queue][level] = younger;
    else this.youngest[queue][level] = older;
  }

  takePlace() {
    if (this.free === NOBODY) return this.used++ * FIELDS;
    const place = this.free;
    this.free = this.orders[place + NEXT];
    return place;
  }

  // Where a price is, or where it would have to go. Bids rise towards the end, asks fall.
  findLevel(queue, px) {
    const prices = this.levelPx[queue];
    const rising = sideOfQueue(queue) === BUY;
    let low = 0;
    let high = this.levels[queue];
    while (low < high) {
      const middle = low + high >> 1;
      const isWorse = rising ? prices[middle] < px : prices[middle] > px;
      if (isWorse) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  openLevel(queue, level, px, place) {
    const count = this.levels[queue]++;
    for (const list of [this.levelPx[queue], this.oldest[queue], this.youngest[queue]]) {
      list.copyWithin(level + 1, level, count);
    }
    this.levelPx[queue][level] = px;
    this.oldest[queue][level] = place;
    this.youngest[queue][level] = place;
  }

  closeLevel(queue, level) {
    const count = this.levels[queue]--;
    for (const list of [this.levelPx[queue], this.oldest[queue], this.youngest[queue]]) {
      list.copyWithin(level, level + 1, count);
    }
  }

  // ---- going through it ----

  // Every order of one queue, best price first, older first: visit(id, customer, px, qty, leverage).
  walk(market, side, visit) {
    const { orders } = this;
    const queue = queueOf(market, side);
    for (let level = this.levels[queue] - 1; level >= 0; level--) {
      for (let place = this.oldest[queue][level]; place !== NOBODY; place = orders[place + NEXT]) {
        const id = orders[place + ID];
        visit(id, this.ownerAt(place), this.pxAt(place), this.qtyAt(place), this.leverageAt(place));
      }
    }
  }

  // The best price levels as [price, quantity], for the screen.
  depth(market, side, rows) {
    const queue = queueOf(market, side);
    const list = [];
    for (let level = this.levels[queue] - 1; level >= 0 && list.length < rows; level--) {
      let qty = 0;
      for (let place = this.oldest[queue][level]; place !== NOBODY; place = this.orders[place + NEXT]) {
        qty += this.qtyAt(place);
      }
      list.push([this.levelPx[queue][level], qty]);
    }
    return list;
  }

  // The places of all orders one customer has on one market.
  placesOf(customer, market) {
    const places = [];
    for (let place = 0; place < this.used * FIELDS; place += FIELDS) {
      const isOpen = this.orders[place + ID] !== 0;
      if (isOpen && this.ownerAt(place) === customer && this.marketAt(place) === market) places.push(place);
    }
    return places;
  }

  // ---- snapshots ----
  snapshot() {
    const cut = (lists) => lists.map((list, queue) => list.slice(0, this.levels[queue]));
    return {
      orders: this.orders.slice(0, this.used * FIELDS),
      free: this.free,
      levelPx: cut(this.levelPx),
      oldest: cut(this.oldest),
      youngest: cut(this.youngest),
    };
  }

  restore(saved) {
    this.orders.set(saved.orders);
    this.used = saved.orders.length / FIELDS;
    this.free = saved.free;
    for (let queue = 0; queue < QUEUES; queue++) {
      this.levelPx[queue].set(saved.levelPx[queue]);
      this.oldest[queue].set(saved.oldest[queue]);
      this.youngest[queue].set(saved.youngest[queue]);
      this.levels[queue] = saved.levelPx[queue].length;
    }
    this.placeOfId.clear();
    for (let place = 0; place < saved.orders.length; place += FIELDS) {
      const id = saved.orders[place + ID];
      if (id !== 0) this.placeOfId.set(id, place);
    }
  }
}

const sideOfQueue = (queue) => queue & 1;
