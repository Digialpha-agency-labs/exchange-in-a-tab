// The same exchange once more, written to be obvious and not quick: BigInt, plain objects, and a search
// through all open orders for every single trade. It shares no code with src/core/ and repeats the constants
// instead of importing them. If the two ever differ, one is wrong. The same team wrote both, so this finds
// slips in the code, and not a rule that both misunderstand.
const abs = (x) => (x < 0n ? -x : x);
const min = (a, b) => (a < b ? a : b);
const roundedUp = (above, below) => (above > 0n ? (above + below - 1n) / below : above / below);
const partsPerMillion = (value, rate) => value * rate / 1000000n;

export class SecondExchange {
  constructor(users) {
    this.seq = 0;
    this.mark = 0n;
    this.orders = [];
    this.fees = 0n;
    this.fund = 0n;
    this.clearing = 0n;
    this.closed = 0;
    this.fundMayGive = 0n;
    this.people = Array.from({ length: users }, () => (
      { cash: 0n, hold: 0n, coin: 0n, coinHold: 0n, margin: 0n, size: 0n, cost: 0n }
    ));
  }

  // ---- what is set aside for a waiting order ----
  reserve(order, qty) {
    if (order.market === 'spot' && order.side === 'sell') return qty;
    const value = order.price * qty;
    const price = order.market === 'spot' ? value : value / order.lev;
    return price + partsPerMillion(value, 200n);
  }

  reservedFor(order, qty) {
    return this.reserve(order, order.qty) - this.reserve(order, order.qty - qty);
  }

  pocket(order) {
    return order.market === 'spot' && order.side === 'sell' ? ['coin', 'coinHold'] : ['cash', 'hold'];
  }

  release(order, qty) {
    const [free, held] = this.pocket(order);
    const person = this.people[order.user];
    const back = this.reservedFor(order, qty);
    person[held] -= back;
    person[free] += back;
    order.qty -= qty;
    if (order.qty === 0n) this.orders = this.orders.filter((other) => other !== order);
  }

  // For going back a few commands.
  copy() {
    const { people, orders, ...numbers } = this;
    const each = (list) => list.map((one) => ({ ...one }));
    return { ...numbers, people: each(people), orders: each(orders) };
  }

  restore(copy) {
    Object.assign(this, copy);
  }

  // ---- simple commands ----
  deposit(user, isCoin, amount) {
    if (user === 'fund') this.fund += amount;
    else this.people[user][isCoin ? 'coin' : 'cash'] += amount;
  }

  withdraw(user, isCoin, amount) {
    const person = this.people[user];
    const kind = isCoin ? 'coin' : 'cash';
    if (person[kind] >= amount) person[kind] -= amount;
  }

  cancel(user, id) {
    const order = this.orders.find((other) => other.id === id && other.user === user);
    if (order) this.release(order, order.qty);
  }

  setMark(price) {
    this.mark = price;
    this.sweep();
  }

  // ---- orders ----
  best(market, side) {
    const isBetter = side === 'buy' ? (a, b) => a.price > b.price : (a, b) => a.price < b.price;
    let best;
    for (const order of this.orders) { // the oldest first, so among equal prices the oldest stays
      if (order.market !== market || order.side !== side) continue;
      if (!best || isBetter(order, best)) best = order;
    }
    return best;
  }

  order(user, market, side, type, lev, price, qty) {
    if (market === 'perp' && this.mark === 0n) return;
    if (type === 'market') price = side === 'buy' ? 10000000n : 1000n;
    const willing = () => {
      const order = this.best(market, side === 'buy' ? 'sell' : 'buy');
      if (!order) return null;
      const isGoodEnough = side === 'buy' ? order.price <= price : order.price >= price;
      return isGoodEnough ? order : null;
    };
    if (type === 'post' && willing()) return;

    while (qty > 0n) {
      const maker = willing();
      if (!maker) break;
      if (maker.user === user) {
        this.release(maker, maker.qty);
        continue;
      }
      const traded = min(qty, maker.qty);
      const whoFailed = market === 'spot'
        ? this.spot(user, side, maker, traded)
        : this.perp(user, side, maker, traded, lev);
      if (whoFailed === 'taker') return;
      if (whoFailed === 'maker') this.release(maker, maker.qty);
      else qty -= traded;
    }
    if (qty === 0n || type === 'market' || type === 'ioc') return;

    const order = { id: this.seq, user, market, side, lev, price, qty };
    const [free, held] = this.pocket(order);
    const needed = this.reserve(order, qty);
    const person = this.people[user];
    if (person[free] < needed) return;
    person[free] -= needed;
    person[held] += needed;
    this.orders.push(order);
  }

  spot(user, side, makerOrder, qty) {
    const taker = this.people[user];
    const maker = this.people[makerOrder.user];
    const value = makerOrder.price * qty;
    const takerFee = partsPerMillion(value, 500n);
    const makerFee = partsPerMillion(value, 200n);
    const canPay = side === 'buy' ? taker.cash >= value + takerFee : taker.coin >= qty;
    if (!canPay) return 'taker';

    this.release(makerOrder, qty);
    const [buyer, seller] = side === 'buy' ? [taker, maker] : [maker, taker];
    buyer.cash -= value;
    buyer.coin += qty;
    seller.cash += value;
    seller.coin -= qty;
    taker.cash -= takerFee;
    maker.cash -= makerFee;
    this.fees += takerFee + makerFee;
  }

  perp(user, side, makerOrder, qty, lev) {
    const signed = side === 'buy' ? qty : -qty;
    const { price } = makerOrder;
    const freed = this.reservedFor(makerOrder, qty);
    const maker = this.fill(makerOrder.user, -signed, price, makerOrder.lev, 200n, freed);
    if (!maker) return 'maker';
    const taker = this.fill(user, signed, price, lev, 500n, 0n);
    if (!taker) return 'taker';
    this.people[user] = taker.person;
    this.people[makerOrder.user] = maker.person;
    this.fees += taker.fee + maker.fee;
    this.clearing -= taker.result + maker.result;
    this.release(makerOrder, qty);
  }

  // ---- one side of a perpetual trade ----

  // The person after buying (qty > 0) or selling (qty < 0), or null if they cannot carry it.
  fill(user, qty, price, lev, feeRate, freed) {
    const after = this.trade(this.people[user], qty, price, lev);
    if (!after) return null;
    const { person, result } = after;
    const fee = partsPerMillion(abs(qty) * price, feeRate);
    person.cash -= fee;
    if (person.cash + freed < 0n || abs(person.size) > 1000000n || !this.healthy(person)) return null;
    return { person, result, fee };
  }

  trade(before, qty, price, lev) {
    const person = { ...before };
    let result = 0n;
    const isAgainst = person.size !== 0n && (person.size > 0n) !== (qty > 0n);
    if (isAgainst) {
      const closing = min(abs(qty), abs(person.size));
      const signed = qty > 0n ? closing : -closing;
      const part = this.part(person, closing, price);
      const back = part.margin + part.result;
      result = part.result;
      person.cost -= part.cost;
      person.size += signed;
      person.margin += part.result;
      if (back > 0n) {
        person.margin -= back;
        person.cash += back;
      }
      if (person.margin < 0n) return null;
      qty -= signed;
    }
    if (qty !== 0n) {
      const lossNow = (price - this.mark) * qty;
      const put = abs(qty) * price / lev + (lossNow > 0n ? lossNow : 0n);
      person.cash -= put;
      person.margin += put;
      person.size += qty;
      person.cost += qty * price;
    }
    return { person, result };
  }

  // What leaves with a closed part. The cost is rounded up, the margin down.
  part(person, qty, price) {
    const cost = roundedUp(person.cost * qty, abs(person.size));
    const margin = person.margin * qty / abs(person.size);
    const signed = person.size > 0n ? qty : -qty;
    return { cost, margin, result: signed * price - cost };
  }

  // What is left of the margin has to be at least a fortieth of the position's value.
  healthy(person) {
    if (person.size === 0n) return true;
    const left = person.margin + person.size * this.mark - person.cost;
    return left >= abs(person.size) * this.mark / 40n;
  }

  // ---- closing out ----
  sweep() {
    this.fundMayGive = this.fund / 10n; // for this price change, for everybody together
    for (let user = 0; user < this.people.length; user++) {
      if (!this.healthy(this.people[user])) this.liquidate(user);
    }
  }

  liquidate(user) {
    this.closed++;
    const own = this.orders.filter((order) => order.user === user && order.market === 'perp');
    for (const order of own) this.release(order, order.qty);
    this.sellOut(user);
    if (this.people[user].size !== 0n) this.cutWinners(user);
  }

  sellOut(user) {
    const person = this.people[user];
    const isLong = person.size > 0n;
    while (person.size !== 0n) {
      const order = this.best('perp', isLong ? 'buy' : 'sell');
      if (!order) return;
      const qty = min(abs(person.size), order.qty);
      const signed = isLong ? qty : -qty;
      const maker = this.fill(order.user, signed, order.price, order.lev, 200n, this.reservedFor(order, qty));
      if (!maker) {
        this.release(order, order.qty);
        continue;
      }
      const part = this.part(person, qty, order.price);
      const left = part.margin + part.result;
      if (left < 0n) {
        const worse = isLong ? this.mark - order.price : order.price - this.mark;
        if (100n * worse > this.mark || -left > this.fundMayGive) return;
        this.fundMayGive += left;
      }

      this.clearing -= part.result;
      person.margin -= part.margin;
      person.cost -= part.cost;
      person.size -= signed;
      if (left < 0n) {
        this.fund += left;
      } else {
        const fee = min(left, partsPerMillion(qty * order.price, 5000n));
        this.fund += fee;
        person.cash += left - fee;
      }
      this.people[order.user] = maker.person;
      this.fees += maker.fee;
      this.clearing -= maker.result;
      this.release(order, qty);
    }
  }

  // The rest goes to the winners at the price that uses up the margin.
  cutWinners(user) {
    const loser = this.people[user];
    const isLong = loser.size > 0n;
    const qty = abs(loser.size);
    const spare = isLong ? loser.cost - loser.margin : loser.margin - loser.cost;
    let price = spare / qty;
    if (isLong) price = spare > 0n ? (spare + qty - 1n) / qty : 0n; // rounded up
    if (price < 1n) price = 1n;
    price = min(price, 10000000n);

    const result = loser.size * price - loser.cost;
    this.clearing -= result;
    this.fund += loser.margin + result;
    loser.margin = 0n;
    loser.size = 0n;
    loser.cost = 0n;

    const winners = this.people
      .map((person, number) => ({ person, number, gain: person.size * this.mark - person.cost }))
      .filter(({ person }) => (isLong ? person.size < 0n : person.size > 0n))
      .sort((a, b) => {
        if (a.gain === b.gain) return a.number - b.number;
        return a.gain > b.gain ? -1 : 1;
      });
    let needed = qty;
    for (const { person } of winners) {
      const cut = min(needed, abs(person.size));
      if (cut === 0n) break;
      const part = this.part(person, cut, price);
      const left = part.margin + part.result;
      this.clearing -= part.result;
      person.cost -= part.cost;
      person.size += isLong ? cut : -cut;
      if (left >= 0n) {
        person.margin -= part.margin;
        person.cash += left;
      } else {
        person.margin += part.result;
      }
      needed -= cut;
    }
  }

  // ---- funding ----
  funding(rate) {
    if (this.mark === 0n) return;
    const payers = this.people.filter((person) => person.size * rate > 0n);
    const receivers = this.people.filter((person) => person.size * rate < 0n);
    let pot = 0n;
    let payingSize = 0n;
    for (const person of payers) {
      const payment = min(person.margin, partsPerMillion(abs(person.size) * this.mark, abs(rate)));
      person.margin -= payment;
      pot += payment;
      payingSize += abs(person.size);
    }
    let left = pot;
    for (const person of receivers) {
      const share = pot * abs(person.size) / payingSize;
      person.margin += share;
      left -= share;
    }
    this.fund += left;
    this.sweep();
  }
}
