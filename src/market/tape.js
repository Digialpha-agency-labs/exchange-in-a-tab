// The tape: every command since the start, and enough snapshots to be at any of them quickly.
//
// No history of the state is kept. A moment is always "the snapshot before it, then the commands after that".
import { Exchange } from '../core/exchange.js';
import {
  MARK_PX, CLOSED, MARGIN_LOST, FUND_PAID, WINNERS_PAID, FUND, MAX_LEVERAGE, MAX_QTY,
} from '../core/rules.js';
import { ORDER, PLANT, MARKET, operationIn, order, readCommand } from '../core/commands.js';
import { RULE_SECOND } from '../core/audit.js';
import { compareBoth } from '../second/compare.js';
import { Crowd, VISITOR } from './crowd.js';

export const MAX_COMMANDS = 10_000_000; // 120 MB
export const POINT_EVERY = 32; // commands between two points of the price line
const MAX_SNAPSHOTS = 400; // when there are more, every second one goes
const CHUNK = 65_536; // commands per block, so that a growing tape never has to be copied
const NUMBERS_EACH = 3;

// Not a command of the exchange: it tells the invented outside market to move. The number is the first of
// the three.
export const SHOCK = 8;
export const SETTLE = 2400; // commands after which the new price has arrived everywhere
export const DROP_STEP = 951; // eight steps of 951/1000 are a third down
export const RAISE_STEP = 1037; // eight steps of 1037/1000 are a third up

const isShock = (act) => act.word === SHOCK;
const isPlant = (act) => !isShock(act) && operationIn(act.word) === PLANT;

// Can the page itself send this? A price move, a planted bug, or a market order of the visitor. Whatever else
// somebody writes into a link, the visitor could not have done it.
function isFromPage({ word, a, b }, bugs) {
  if (word === SHOCK) return (a === DROP_STEP || a === RAISE_STEP) && b === 0;
  if (word === PLANT) return bugs.some((bug) => bug.id === a) && b === 0;
  const { operation, market, side, leverage } = readCommand([word, a, b]);
  if (operation !== ORDER || leverage < 1 || leverage > MAX_LEVERAGE || b < 1 || b > MAX_QTY) return false;
  // Built again from its parts, it must be the same: so nothing else is in it.
  const asSent = order({ customer: VISITOR, market, side, type: MARKET, leverage, qty: b });
  return word === asSent[0] && a === asSent[1];
}

export class Tape {
  // acts: what the visitor did and after which command, as { at, word, a, b }.
  constructor(seed = 1, acts = [], bugs = []) {
    this.seed = seed >>> 0;
    this.bugs = bugs;
    this.exchange = new Exchange(bugs);
    this.crowd = new Crowd(this.seed);
    this.chunks = [];
    this.head = 0; // commands on the tape
    this.acts = acts;
    this.actsDone = 0;
    this.linePx = [];
    this.lineClosed = [];
    this.broken = null; // the fault that stopped the exchange
    this.openShock = null; // the shock whose outcome is still to be written down
    this.spacing = 1024;
    this.snapshots = [];
    this.keepSnapshot();
  }

  get seq() { return this.exchange.seq; }
  get atHead() { return this.seq === this.head; }
  get isFull() { return this.head >= MAX_COMMANDS; }

  // ---- reading and writing the tape ----
  commandAt(seq) {
    const index = seq - 1;
    const chunk = this.chunks[Math.floor(index / CHUNK)];
    const start = index % CHUNK * NUMBERS_EACH;
    return [chunk[start], chunk[start + 1], chunk[start + 2]];
  }

  write(command) {
    const inChunk = this.head % CHUNK;
    const number = Math.floor(this.head / CHUNK);
    if (inChunk === 0) this.chunks[number] ??= new Int32Array(CHUNK * NUMBERS_EACH);
    this.chunks[number].set(command, inChunk * NUMBERS_EACH);
    this.head++;
  }

  run(command) {
    const { exchange } = this;
    this.write(command);
    const result = exchange.apply(command[0], command[1], command[2]);
    if (exchange.check()) {
      this.broken = exchange.fault;
      return result;
    }
    if (this.head % POINT_EVERY === 0) {
      this.linePx.push(exchange.totals[MARK_PX]);
      this.lineClosed.push(exchange.totals[CLOSED]);
    }
    if (this.openShock && this.head === this.openShock.at + SETTLE) this.writeOutcome(this.openShock);
    if (this.head % this.spacing === 0) {
      if (exchange.checkHolds()) this.broken = exchange.fault;
      else this.keepSnapshot();
    }
    return result;
  }

  keepSnapshot() {
    this.snapshots.push({
      seq: this.head,
      exchange: this.exchange.snapshot(),
      crowd: this.crowd.save(),
      fingerprint: this.exchange.fingerprint(),
    });
    if (this.snapshots.length > MAX_SNAPSHOTS) {
      this.spacing *= 2;
      this.snapshots = this.snapshots.filter((snapshot) => snapshot.seq % this.spacing === 0);
    }
  }

  // ---- one more command at the end: the visitor's if one is waiting, otherwise the crowd's ----
  grow() {
    if (this.broken || this.isFull) return false;
    while (this.actsDone < this.acts.length && this.acts[this.actsDone].at === this.head) {
      const act = this.acts[this.actsDone++];
      act.before = this.figures();
      if (!isShock(act)) {
        act.result = this.run([act.word, act.a, act.b]);
        return true;
      }
      this.crowd.shock(act.a);
      this.openShock = act;
    }
    this.run(this.crowd.next(this.exchange));
    return true;
  }

  // What the sentence after a price shock is made of.
  figures() {
    const { totals } = this.exchange;
    return {
      px: totals[MARK_PX],
      closed: totals[CLOSED],
      marginLost: totals[MARGIN_LOST],
      fundPaid: totals[FUND_PAID],
      winnersPaid: totals[WINNERS_PAID],
    };
  }

  // The figures counted from another moment on.
  figuresSince(before) {
    const now = this.figures();
    return {
      px: now.px,
      closed: now.closed - before.closed,
      marginLost: now.marginLost - before.marginLost,
      fundPaid: now.fundPaid - before.fundPaid,
      winnersPaid: now.winnersPaid - before.winnersPaid,
    };
  }

  writeOutcome(shock) {
    const { cutAt, closedAt, balances } = this.exchange;
    shock.outcome = {
      ...this.figuresSince(shock.before),
      fundLeft: balances[FUND],
      winnersCut: cutAt.filter((seq) => seq > shock.at).length, // each one once, however often
      visitorClosed: closedAt[0] > shock.at,
    };
  }

  // ---- moving through time ----
  snapshotBefore(seq) {
    let low = 0;
    let high = this.snapshots.length - 1;
    while (low < high) {
      const middle = low + high + 1 >> 1;
      if (this.snapshots[middle].seq <= seq) low = middle;
      else high = middle - 1;
    }
    return this.snapshots[low];
  }

  // Stand right after command seq. With wantPostings, returns what that command moved between accounts.
  seek(seq, wantPostings = false) {
    const { exchange } = this;
    const target = Math.max(0, Math.min(this.head, seq));
    const showLast = wantPostings && target > 0;
    const quietUntil = showLast ? target - 1 : target;

    const snapshot = this.snapshotBefore(quietUntil);
    const canWalk = !exchange.fault && this.seq <= quietUntil && this.seq >= snapshot.seq;
    if (!canWalk) exchange.restore(snapshot.exchange);
    while (this.seq < quietUntil) this.replayNext();

    let postings = [];
    if (showLast) {
      exchange.postings = postings;
      this.lastResult = this.replayNext();
      exchange.postings = null;
    }
    // Not every fault shows in the check after a command: some came from a snapshot or from the comparison.
    if (!exchange.check() && this.broken && target === this.head) exchange.audit.fault = this.broken;
    return postings;
  }

  replayNext() {
    const [word, a, b] = this.commandAt(this.seq + 1);
    return this.exchange.apply(word, a, b);
  }

  // Throw away everything after seq and stand there, ready for a different future. The crowd is run again
  // from the last snapshot, so that the invented customers too are exactly where they were.
  branch(seq, acts = this.acts.filter((act) => act.at < seq)) {
    const isStillWrong = this.broken?.rule === RULE_SECOND && this.broken.seq <= seq;
    const fault = isStillWrong ? this.broken : null; // the check would not find this one again
    const snapshot = this.snapshotBefore(seq);
    this.exchange.restore(snapshot.exchange);
    this.crowd.restore(snapshot.crowd);
    this.head = snapshot.seq;
    this.broken = null;
    this.acts = acts;
    this.actsDone = acts.filter((act) => act.at < snapshot.seq).length;
    this.openShock = acts.slice(0, this.actsDone).findLast(isShock) ?? null;
    this.snapshots = this.snapshots.filter((other) => other.seq <= snapshot.seq);
    this.linePx.length = Math.floor(snapshot.seq / POINT_EVERY);
    this.lineClosed.length = this.linePx.length;
    while (this.head < seq && this.grow());
    if (!fault) return;
    this.broken = fault;
    this.exchange.audit.fault = fault;
  }

  // The visitor does something here and now. Whatever was on the tape after this moment is gone.
  // Returns the act, or null if the exchange has stopped.
  act([word, a = 0, b = 0]) {
    if (!this.atHead || this.broken) this.branch(this.seq);
    if (this.broken || this.isFull) return null;
    this.acts.length = this.actsDone;
    const act = { at: this.head, word, a, b };
    this.acts.push(act);
    this.grow();
    return act;
  }

  // Back to just before the last planted bug, and on without it.
  removeBug() {
    const plant = this.bugBefore(Infinity);
    if (plant) this.branch(plant.at);
  }

  bugBefore(seq) {
    return this.acts.findLast((act) => isPlant(act) && act.at < seq) ?? null;
  }

  lastShockBefore(seq) {
    return this.acts.findLast((act) => isShock(act) && act.at < seq && act.before) ?? null;
  }

  // ---- proof ----

  // Runs everything again on a new exchange and compares it with every snapshot. Yields now and then, so
  // that a page can show how far it is.
  * verify() {
    const exchange = new Exchange(this.bugs);
    const { snapshots, head } = this;
    let compared = 0;
    let same = 0;
    for (let seq = 0; seq <= head; seq++) {
      if (seq > 0) {
        const [word, a, b] = this.commandAt(seq);
        exchange.apply(word, a, b);
      }
      if (compared < snapshots.length && snapshots[compared].seq === seq) {
        if (exchange.fingerprint() === snapshots[compared].fingerprint) same++;
        compared++;
      }
      if (seq % 2048 === 0) yield { done: seq, end: head };
    }
    return { end: head, same, of: compared, fingerprint: exchange.fingerprint() };
  }

  // Runs everything again on this exchange and on the second one, and compares every account. If they ever
  // differ, the tape ends at the first command after which they do.
  * compare() {
    const result = yield* compareBoth((seq) => this.commandAt(seq), this.head, this.bugs);
    const { seq, found } = result;
    const isNews = found.length > 0 && !(this.broken?.seq <= seq);
    if (isNews) {
      this.broken = { rule: RULE_SECOND, difference: found, seq };
      this.branch(seq);
    }
    return result;
  }

  // ---- links ----

  // A link holds the seed, the moment, its fingerprint and what the visitor did. The other browser computes
  // the rest. Returns null if parseLink would refuse it: a link that does not open must not be handed out.
  link() {
    const text = (number) => number.toString(36);
    const acts = this.acts
      .filter((act) => act.at < this.seq)
      .map((act) => [act.at, act.word, act.a, act.b].map(text).join('_'));
    const link = [text(this.seed), text(this.seq), this.exchange.fingerprint(), acts.join('.')].join('-');
    return Tape.parseLink(link, this.bugs) && link;
  }

  // The text comes from an address, so nothing in it is trusted. Returns null if anything is odd,
  // or if one of the acts is nothing that the page could have sent. bugs: the ones that can be planted here.
  static parseLink(link, bugs = []) {
    const parts = /^([0-9a-z]{1,7})-([0-9a-z]{1,5})-([0-9a-f]{16})-([0-9a-z_.]*)$/.exec(link);
    if (!parts || link.length > MAX_LINK_LENGTH) return null;
    const seed = parseInt(parts[1], 36);
    const seq = parseInt(parts[2], 36);
    if (seed > 0xffffffff || seq > MAX_LINK_COMMANDS) return null;

    const acts = [];
    for (const text of parts[4] ? parts[4].split('.') : []) {
      const numbers = text.split('_').map((number) => parseInt(number, 36));
      const areWhole = numbers.length === 4 && numbers.every((number) => number >= 0 && number < 2 ** 31);
      const [at, word, a, b] = numbers;
      const act = { at, word, a, b };
      const isInOrder = at < seq && at > (acts.at(-1)?.at ?? -1); // each act is followed by a command
      if (!areWhole || !isInOrder || !isFromPage(act, bugs)) return null;
      acts.push(act);
    }
    return { seed, seq, fingerprint: parts[3], acts };
  }
}

export const MAX_LINK_COMMANDS = 3_000_000; // more would keep the other browser busy for too long
const MAX_LINK_LENGTH = 20_000; // characters, room for about a thousand things the visitor did
