// Runs in the Worker: owns the tape, plays it forwards and backwards, and sends the page what it asks to see.
import {
  Tape, SHOCK, SETTLE, DROP_STEP, RAISE_STEP, POINT_EVERY, MAX_LINK_COMMANDS,
} from './tape.js';
import {
  CUSTOMERS, CASH, CASH_HELD, COINS, COINS_HELD, MARGIN, FUND, MARK_PX, LAST_PX, MONEY_IN, COINS_IN,
  accountOf, closingPrice,
} from '../core/rules.js';
import {
  BUY, SELL, MARKET, PLANT, operationIn, order, plantBug, readCommand,
} from '../core/commands.js';
import { VISITOR } from './crowd.js';

const COMMANDS_PER_SECOND = { watch: 900, fast: 20_000, flat: Infinity };
const OPENING_SEQ = 40_000; // the page opens on a market that already has a past
const SLICE_MS = 12; // work this long, then let messages in
const LINE_POINTS = 700;
const CHART_POINTS = 420;
const BOOK_ROWS = 7;
const UNNOTICED_AFTER = 1500; // commands a planted bug has gone uncaught before the page says so
const UNSEEN_MS = 1500; // a page that has not asked for this long is in the background

const NO_FIGURES = { px: 0, closed: 0, marginLost: 0, fundPaid: 0, winnersPaid: 0 };

// post(message) sends to the page. later(callback, ms) is a timer that the caller chooses.
export function createHost(post, later, bugs = []) {
  let tape = new Tape(1, [], bugs);
  let direction = 1; // 1 forwards, -1 backwards, 0 paused
  let speed = 'watch';
  let owed = 0; // commands that are due by the clock and not yet run
  let isStill = false; // the visitor's system asks for less motion
  let isFull = false;
  let lastTick = 0;
  let lastAsked = 0;

  let work = null; // a long computation that has the exchange for itself
  let hidden = null; // its progress, while there is nothing to show
  let waiting = []; // what the visitor did meanwhile

  let postings = [];
  let postingsOf = -1;
  let lineSentAt = 0;
  let lineHead = -1;
  const meter = { count: 0, since: 0, perSecond: 0 };
  const now = () => performance.now();

  // ---- the clock ----
  function tick() {
    const time = now();
    const elapsed = Math.min(100, time - lastTick);
    lastTick = time;
    if (work) work(time + SLICE_MS);
    else if (direction !== 0 && time - lastAsked < UNSEEN_MS) play(elapsed, time + SLICE_MS);
    if (time - meter.since > 500) {
      meter.perSecond = meter.count / (time - meter.since) * 1000;
      meter.count = 0;
      meter.since = time;
    }
    const isHurried = work || (direction !== 0 && speed === 'flat');
    later(tick, isHurried ? 0 : 6);
  }

  function play(elapsed, until) {
    const rate = COMMANDS_PER_SECOND[speed];
    owed = rate === Infinity ? Infinity : Math.min(owed + rate * elapsed / 1000, rate / 5);
    if (direction > 0) {
      const done = advance(Math.floor(owed), until);
      owed -= done;
      meter.count += done;
      return;
    }
    const back = Math.floor(rate === Infinity ? 300 * elapsed : owed);
    owed -= back;
    if (back === 0) return;
    tape.seek(tape.seq - back);
    meter.count += back;
    if (tape.seq === 0) direction = 0;
  }

  // Up to `count` commands forward: first along the tape, then new ones.
  function advance(count, until) {
    let done = 0;
    while (done < count && now() < until) {
      if (!tape.atHead) {
        const step = Math.min(tape.head - tape.seq, count - done, 2000);
        tape.seek(tape.seq + step);
        done += step;
        continue;
      }
      for (let i = 0; i < 64 && done < count && tape.grow(); i++) done++;
      if (tape.broken || tape.isFull) {
        direction = 0;
        isFull = tape.isFull;
        break;
      }
    }
    return done;
  }

  // ---- long computations ----

  // Runs on to command seq without showing anything of the way.
  function runTo(seq, whenDone, label) {
    hidden = { label, part: 0 };
    work = (until) => {
      while (tape.head < seq && now() < until && growSome(seq));
      hidden.part = tape.head / seq;
      if (tape.head < seq && !tape.broken && !tape.isFull) return;
      work = null;
      hidden = null;
      whenDone();
      const messages = waiting;
      waiting = [];
      messages.forEach(receive);
    };
  }

  function growSome(seq) {
    for (let i = 0; i < 50 && tape.head < seq; i++) {
      if (!tape.grow()) return false;
    }
    return true;
  }

  // Works through one of the tape's generators and tells the page how far it is and what came out.
  function workThrough(type, steps, whenDone = () => {}) {
    const start = now();
    const directionBefore = direction;
    direction = 0;
    work = (until) => {
      let step;
      do step = steps.next(); while (!step.done && now() < until);
      if (!step.done) {
        post({ type, part: step.value.done / step.value.end });
        return;
      }
      work = null;
      direction = directionBefore;
      whenDone(step.value);
      post({ type, ...step.value, ms: now() - start });
    };
  }

  const verify = () => workThrough('verify', tape.verify());
  const compare = () => workThrough('compare', tape.compare(), ({ found }) => {
    postingsOf = -1;
    if (found.length > 0) direction = 0;
  });

  // ---- one picture for the page ----

  // The price line between two commands as { seq, px, closed }, where closed counts the positions closed on
  // the way.
  function priceLine(from, to, maxPoints) {
    const first = Math.max(0, Math.ceil(from / POINT_EVERY));
    const end = Math.min(tape.linePx.length, Math.floor(to / POINT_EVERY));
    const step = Math.max(1, (end - first) / maxPoints);
    const points = [];
    for (let exact = first; exact < end; exact += step) {
      const index = Math.floor(exact);
      const last = Math.max(index, Math.min(end, Math.floor(exact + step)) - 1);
      const closedBefore = index > 0 ? tape.lineClosed[index - 1] : 0;
      points.push({
        seq: (index + 1) * POINT_EVERY,
        px: tape.linePx[index],
        closed: tape.lineClosed[last] - closedBefore,
      });
    }
    return points;
  }

  function wholeLine(isWanted) {
    const isNew = tape.head !== lineHead && now() - lineSentAt > 200;
    if (!isNew && !isWanted) return null;
    lineHead = tape.head;
    lineSentAt = now();
    return priceLine(0, tape.head, LINE_POINTS);
  }

  // While paused, the page also shows what the last command moved.
  function currentPostings() {
    if (direction !== 0 || work) {
      postingsOf = -1;
      return null;
    }
    if (postingsOf !== tape.seq) {
      postingsOf = tape.seq;
      postings = tape.seek(tape.seq, true);
    }
    return postings;
  }

  function customers() {
    const { sizes, costs, balances, closedAt, closedPx, cutAt } = tape.exchange;
    const margins = sizes.map((_, customer) => balances[accountOf(customer, MARGIN)]);
    return {
      sizes: sizes.slice(),
      costs: costs.slice(),
      margins,
      limits: sizes.map((size, customer) => closingPrice(size, costs[customer], margins[customer])),
      closedAt: closedAt.slice(),
      closedPx: closedPx.slice(),
      cutAt: cutAt.slice(),
    };
  }

  function visitorAccount() {
    const { balances, paidIn } = tape.exchange;
    const holds = (kind) => balances[accountOf(VISITOR, kind)];
    return {
      cash: holds(CASH) + holds(CASH_HELD),
      coins: holds(COINS) + holds(COINS_HELD),
      margin: holds(MARGIN),
      paidIn: paidIn[VISITOR],
    };
  }

  // Until the new price has arrived everywhere the figures still grow. After that they stay what they were
  // then, or positions closed much later would be counted as part of the shock.
  function shockFigures(seq) {
    const shock = tape.lastShockBefore(seq);
    if (!shock) return { shock: null, figures: tape.figuresSince(NO_FIGURES) };
    const isOver = seq >= shock.at + SETTLE && Boolean(shock.outcome);
    return {
      shock: {
        at: shock.at,
        isRaise: shock.a > 1000,
        fromPx: shock.before.px,
        outcome: isOver ? shock.outcome : null,
      },
      figures: isOver ? shock.outcome : tape.figuresSince(shock.before),
    };
  }

  function hasUnnoticedBug(seq) {
    const bug = tape.bugBefore(seq);
    return Boolean(bug) && !tape.exchange.fault && seq - bug.at > UNNOTICED_AFTER;
  }

  function frame({ market, window, wantLine }) {
    const shownPostings = currentPostings(); // first, because it moves the exchange
    const { exchange, seq, head } = tape;
    const { totals, book, audit } = exchange;
    if (!exchange.fault) exchange.check(); // adds the accounts up again
    return {
      type: 'frame',
      seq,
      head,
      atHead: tape.atHead,
      direction,
      speed,
      isBusy: Boolean(work),
      perSecond: meter.perSecond,
      isFull,
      markPx: totals[MARK_PX],
      lastPx: totals[LAST_PX + market],
      money: audit.money,
      moneyIn: totals[MONEY_IN],
      coins: audit.coins,
      coinsIn: totals[COINS_IN],
      fund: exchange.balances[FUND],
      ...customers(),
      bids: book.depth(market, BUY, BOOK_ROWS),
      asks: book.depth(market, SELL, BOOK_ROWS),
      visitor: visitorAccount(),
      chartLine: priceLine(seq - window, seq, CHART_POINTS),
      line: wholeLine(wantLine),
      acts: tape.acts.filter((act) => act.at <= head).slice(-60).map(actMark),
      ...shockFigures(seq),
      fault: exchange.fault,
      hasUnnoticedBug: hasUnnoticedBug(seq),
      canShare: seq <= MAX_LINK_COMMANDS,
      fingerprint: exchange.fingerprint(),
      command: seq > 0 ? readCommand(tape.commandAt(seq)) : null,
      postings: shownPostings,
      result: tape.lastResult,
    };
  }

  function actMark({ at, word, a }) {
    if (word === SHOCK) return { at, kind: a > 1000 ? 'raise' : 'drop' };
    return { at, kind: operationIn(word) === PLANT ? 'bug' : 'you' };
  }

  // ---- what the visitor can do ----
  function act(command) {
    const done = tape.act(command);
    if (done && !isStill) direction = 1;
    postingsOf = -1;
    return done;
  }

  // With less motion the result is there at once, instead of the movement that leads to it.
  function skipAhead(count) {
    if (!isStill) return;
    direction = 0;
    runTo(tape.head + count, () => { postingsOf = -1; });
  }

  function startAgain(newTape, still) {
    tape = newTape;
    isStill = Boolean(still);
    isFull = false;
    lineHead = -1;
    postingsOf = -1;
  }

  const answers = {
    frame(message) {
      lastAsked = now();
      if (hidden) post({ type: 'busy', ...hidden });
      else post(frame(message));
    },
    still({ still }) {
      isStill = still;
      if (still) direction = 0;
    },
    play(message) {
      const isAtFault = tape.broken && tape.atHead;
      direction = message.direction > 0 && isAtFault ? 0 : message.direction;
      owed = 0;
    },
    speed(message) {
      speed = message.speed;
      owed = 0;
    },
    seek({ seq }) {
      direction = 0;
      tape.seek(seq);
    },
    live() {
      tape.seek(tape.head);
      direction = tape.broken || isStill ? 0 : 1;
    },
    shock({ isRaise }) {
      const done = act([SHOCK, isRaise ? RAISE_STEP : DROP_STEP]);
      if (speed === 'flat') speed = 'watch';
      if (done) skipAhead(SETTLE + 600);
    },
    plant({ id }) {
      if (act(plantBug(id))) skipAhead(5000);
    },
    removeBug() {
      tape.removeBug();
      direction = isStill ? 0 : 1;
    },
    order({ market, side, leverage, qty }) {
      const done = act(order({ customer: VISITOR, market, side, type: MARKET, leverage, qty }));
      post({ type: 'ordered', result: done ? done.result : null });
    },
    link() {
      const most = MAX_LINK_COMMANDS;
      post({ type: 'link', link: tape.link(), isTooFar: tape.seq > most, most });
    },
    verify,
    compare,
    restart({ seed, still }) {
      startAgain(new Tape(seed, [], bugs), still);
      direction = still ? 0 : 1;
      runTo(OPENING_SEQ, () => {});
    },
    load({ link, still }) {
      const wanted = Tape.parseLink(link, bugs);
      if (!wanted) {
        post({ type: 'loaded', isSame: null });
        answers.restart({ seed: 1, still });
        return;
      }
      startAgain(new Tape(wanted.seed, wanted.acts, bugs), still);
      direction = 0;
      runTo(wanted.seq, () => {
        const isSame = tape.exchange.fingerprint() === wanted.fingerprint;
        post({ type: 'loaded', isSame, seq: wanted.seq });
      }, 'load');
    },
  };

  function receive(message) {
    if (work && message.type !== 'frame') {
      if (hidden) waiting.push(message);
      return;
    }
    if (Object.hasOwn(answers, message.type)) answers[message.type](message);
  }

  lastTick = now();
  lastAsked = lastTick;
  meter.since = lastTick;
  tick();
  return receive;
}

// Timers wait at least four milliseconds after a few rounds. A message to oneself does not, so "at once"
// goes that way.
export function startWorker(self, bugs) {
  const channel = new MessageChannel();
  let next = null;
  channel.port1.onmessage = () => {
    const callback = next;
    next = null;
    callback?.();
  };
  const later = (callback, ms) => {
    if (ms > 0) {
      setTimeout(callback, ms);
      return;
    }
    next = callback;
    channel.port2.postMessage(0);
  };
  const receive = createHost((message) => self.postMessage(message), later, bugs);
  self.onmessage = (event) => receive(event.data);
}
