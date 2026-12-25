// The page: it draws the frames that src/market/host.js sends, and sends back what the visitor does.
// It never works anything out about money. What is on the screen is what the exchange said.
const $ = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);

const BOOK_ROWS = 7;
const MAX_POSTINGS = 200;
const WATCH_WINDOW = 18_000; // commands in the big picture
const RULE_COINS = 2;
const RULE_POSITIONS = 3;
const RULE_CROSSED = 6;
const RULE_SECOND = 9;

const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
let isCalm = lessMotion.matches;

let shown = null; // the frame on the screen
let market = 1; // 1 perpetual, 0 spot
let windowSize = WATCH_WINDOW;
let line = null;
let isDragging = false;
let wantedSeq = null; // where the slider was moved to, not yet asked for

// Writing only what changed keeps the selection of a visitor who is copying a number.
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
const say = (text) => setText($('say'), text);

// ---- the exchange, in a Worker; or on this page if the browser refuses one from a file ----
const engineCode = $('engine').textContent;
let send;

function startHere() {
  const later = (callback, ms) => setTimeout(callback, ms);
  const post = (message) => setTimeout(() => receive(message));
  const start = new Function('post', 'later', engineCode + '\nreturn createHost(post, later, BUGS);');
  send = start(post, later);
}

function startInWorker() {
  const file = new Blob([engineCode + '\nstartWorker(self, BUGS);'], { type: 'text/javascript' });
  const worker = new Worker(URL.createObjectURL(file));
  let isAlive = false;
  const unanswered = []; // if the Worker never starts, these go to the other one
  worker.onmessage = (event) => {
    isAlive = true;
    unanswered.length = 0;
    receive(event.data);
  };
  worker.onerror = () => {
    if (isAlive) return;
    startHere();
    unanswered.filter((message) => message.type !== 'frame').forEach((message) => send(message));
    askForFrame();
  };
  send = (message) => {
    if (!isAlive) unanswered.push(message);
    worker.postMessage(message);
  };
}

try {
  startInWorker();
} catch {
  startHere();
}

function receive(message) {
  switch (message.type) {
    case 'frame':
      show(message);
      requestAnimationFrame(askForFrame);
      break;
    case 'busy':
      if (message.label) say(W.rebuilding(T.percent(message.part)));
      requestAnimationFrame(askForFrame);
      break;
    case 'ordered': setText($('told'), W.orderAnswers[message.result] ?? W.orderRefused); break;
    case 'link': shareLink(message); break;
    case 'loaded': say(linkAnswer(message)); break;
    case 'verify':
      say(verifyAnswer(message));
      setText($('proof'), verifyAnswer(message));
      break;
    case 'compare':
      say(compareAnswer(message));
      setText($('compared'), compareAnswer(message));
      break;
  }
}

function askForFrame() {
  if (wantedSeq !== null) {
    send({ type: 'seek', seq: wantedSeq });
    wantedSeq = null;
  }
  const isRushing = shown && shown.direction !== 0 && shown.speed !== 'watch';
  const target = isRushing ? Math.max(WATCH_WINDOW, Math.min(2e6, shown.perSecond * 15)) : WATCH_WINDOW;
  windowSize += (target - windowSize) * (isCalm ? 1 : 0.08);
  send({ type: 'frame', market, window: windowSize, wantLine: !line });
}

function shareLink({ link, isTooFar, most }) {
  if (!link) {
    say(isTooFar ? W.linkTooFar(T.count(most)) : W.linkTooLong);
    return;
  }
  history.replaceState(null, '', '#' + link);
  const isInBar = () => say(W.linkInBar);
  if (!navigator.clipboard) isInBar();
  else navigator.clipboard.writeText(location.href).then(() => say(W.linkCopied), isInBar);
}

function linkAnswer({ isSame, seq }) {
  if (isSame === null) return W.linkDamaged;
  return isSame ? W.linkRebuilt(T.count(seq)) : W.linkDiffers;
}

function verifyAnswer({ part, end, ms, same, of }) {
  if (part !== undefined) return W.replaying(T.percent(part));
  return W.replayed(T.count(end), (ms / 1000).toFixed(2), same, of);
}

function compareAnswer({ part, seq, accounts, found, ms }) {
  if (part !== undefined) return W.comparing(T.percent(part));
  if (found.length > 0) return W.comparedWrong(T.count(seq));
  return W.comparedEqual(T.count(accounts), T.count(seq), (ms / 1000).toFixed(2));
}

// ---- drawing one frame ----
const SLOW_MS = 250; // texts that nobody can read faster
let slowShownAt = -Infinity;

function show(frame) {
  const isNewPlace = !shown || shown.seq !== frame.seq || frame.line;
  shown = frame;
  if (frame.line) line = frame.line;
  chart.draw(frame, windowSize, isCalm);
  if (isNewPlace) drawLine(line, frame);

  showZero(frame);
  showAlarm(frame);
  showTime(frame);
  showPostings(frame);
  if (frame.isFull) say(W.tapeFull);

  const now = performance.now();
  if (frame.direction !== 0 && now - slowShownAt < SLOW_MS) return;
  slowShownAt = now;
  showPace(frame);
  showBook(frame);
  showVisitor(frame);
  showWhoPaid(frame);
  showStory(frame);
}

// The number this page is about. If a rule about something else than money breaks, that number is the one
// to show.
function showZero(frame) {
  const rule = frame.fault?.rule;
  const isAboutCoins = rule === RULE_COINS;
  const showsCoins = isAboutCoins || rule === RULE_POSITIONS;
  const zero = showsCoins ? plain.coins(frame.fault.difference) : plain.exact(frame.money - frame.moneyIn);
  const [everything, paidIn] = isAboutCoins
    ? [plain.coinsNamed(frame.coins), plain.coinsNamed(frame.coinsIn)]
    : [plain.exact(frame.money), plain.exact(frame.moneyIn)];
  setText($('big'), zero);
  setText($('small'), zero);
  setText($('sum'), everything);
  setText($('paid'), paidIn);
  setText($('checks'), checksText(rule));
  document.body.classList.toggle('bad', Boolean(rule));
  document.body.classList.toggle('unsure', frame.hasUnnoticedBug);
  $('unnoticed').hidden = !frame.hasUnnoticedBug;
}

function checksText(rule) {
  if (!rule) return W.allRulesHold;
  if (rule === RULE_POSITIONS) return W.onlyPositionsWrong;
  if (rule === RULE_CROSSED) return W.onlyBookWrong;
  if (rule === RULE_SECOND) return W.onlyOwnerWrong;
  return W.stopped;
}

function showAlarm({ fault, command, postings }) {
  $('alarm').hidden = !fault;
  if (!fault) return;
  const [title, explain] = W.rules[fault.rule];
  setText($('alarm-title'), W.wrongCommand(T.count(fault.seq), title));
  setText($('alarm-text'), [
    explain(fault.difference),
    W.commandWas(describeCommand(command)),
    crookedText(postings) ?? W.rightBefore,
  ].join(' '));
}

function crookedText(postings) {
  const crooked = postings?.find(({ left, arrived }) => left !== arrived);
  if (!crooked) return null;
  const amount = holdsCoins(crooked.from) ? T.coinsNamed : T.exact;
  const { from, to, left, arrived } = crooked;
  return W.crooked(accountName(from), amount(left), capitalised(accountName(to)), amount(arrived));
}

function showTime(frame) {
  const slider = $('time');
  slider.max = frame.head;
  if (!isDragging && wantedSeq === null) slider.value = frame.seq;
  const spoken = W.slider(T.count(frame.seq), T.count(frame.head), T.price(frame.markPx));
  slider.setAttribute('aria-valuetext', spoken);
  setText($('seq'), plain.count(frame.seq));
  setText($('digest'), frame.fingerprint);
}

function showPace(frame) {
  setText($('rate'), paceText(frame));
  $('back').setAttribute('aria-pressed', frame.direction < 0);
  $('fwd').setAttribute('aria-pressed', frame.direction > 0);
  // Not `disabled`: that would throw a keyboard user back to the top of the page.
  $('stop').setAttribute('aria-disabled', frame.direction === 0);
  $('live').setAttribute('aria-disabled', frame.atHead);
  for (const button of all('[data-do=link]')) button.setAttribute('aria-disabled', !frame.canShare);
  for (const button of all('[data-speed]')) {
    button.setAttribute('aria-pressed', button.dataset.speed === frame.speed);
  }
  $('chart').setAttribute('aria-label', W.chart(T.price(frame.markPx), T.count(chart.dots.length)));
}

function paceText({ direction, perSecond, atHead, head }) {
  if (direction === 0) return atHead ? W.paused : W.ofAll(T.count(head));
  if (!perSecond) return '';
  return W.pace(T.count(Math.round(perSecond)), direction < 0, !atHead);
}

function showBook({ asks, bids, lastPx }) {
  const most = Math.max(1, ...[...asks, ...bids].map(([, qty]) => qty));
  // The best ask stands at the bottom, next to the bids.
  const fromTheTop = Array.from({ length: BOOK_ROWS }, (_, row) => asks[BOOK_ROWS - 1 - row]);
  fillBook($('asks'), fromTheTop, most);
  fillBook($('bids'), bids, most);
  setText($('last'), lastPx ? plain.price(lastPx) : '');
}

function fillBook(body, levels, most) {
  while (body.rows.length < BOOK_ROWS) {
    const row = body.insertRow();
    row.insertCell();
    row.insertCell();
  }
  [...body.rows].forEach((row, index) => {
    const [px, qty] = levels[index] ?? [];
    setText(row.cells[0], px ? plain.price(px) : '');
    setText(row.cells[1], px ? plain.coins(qty) : '');
    row.style.setProperty('--w', px ? qty / most * 100 + '%' : '0');
  });
}

function showWhoPaid({ figures, shock }) {
  const { closed, marginLost, fundPaid, winnersPaid } = figures;
  const total = Math.max(1, marginLost + fundPaid + winnersPaid);
  const [ownBar, fundBar, winnersBar] = $('bar').children;
  ownBar.style.width = marginLost / total * 100 + '%';
  fundBar.style.width = fundPaid / total * 100 + '%';
  winnersBar.style.width = winnersPaid / total * 100 + '%';
  setText($('own'), plain.dollars(marginLost));
  setText($('fund'), plain.dollars(fundPaid));
  setText($('win'), plain.dollars(winnersPaid));
  const since = shock ? (shock.isRaise ? 'raise' : 'drop') : 'start';
  setText($('paid-title'), W.closedSince(closed, since, Boolean(shock?.outcome)));
}

// What just happened, to whom and why, for somebody who has never seen an exchange from the inside.
let toldAt = -1;
function showStory(frame) {
  const text = storyText(frame);
  setText($('story'), text);
  const { shock } = frame;
  if (shock?.outcome && toldAt !== shock.at) { // read out once, not with every frame
    toldAt = shock.at;
    setText($('told-once'), text);
  }
}

function storyText({ shock, sizes, figures }) {
  if (!shock) {
    const open = sizes.filter((size, customer) => customer > LAST_MAKER && size !== 0).length;
    return W.storyBefore(open);
  }
  const { outcome, isRaise } = shock;
  if (!outcome) return W.storyDuring(isRaise, figures.closed);
  const isWorthTelling = (amount) => amount >= MONEY_UNITS / 2; // it would read "$0"
  return W.storyAfter({
    isRaise,
    from: T.price(shock.fromPx),
    to: T.price(outcome.px),
    closed: outcome.closed,
    marginLost: T.dollars(outcome.marginLost),
    fundPaid: isWorthTelling(outcome.fundPaid) ? T.dollars(outcome.fundPaid) : null,
    fundLeft: T.dollars(outcome.fundLeft),
    winners: isWorthTelling(outcome.winnersPaid) ? outcome.winnersCut : 0,
    winnersPaid: T.dollars(outcome.winnersPaid),
    visitorClosed: outcome.visitorClosed,
  });
}

let postingsShown = '';
function showPostings(frame) {
  const { postings, command } = frame;
  const key = postings ? frame.seq + frame.fingerprint : 'moving';
  if (key === postingsShown) return;
  postingsShown = key;
  $('posts').replaceChildren();
  if (!postings) {
    setText($('cmd'), W.ledger);
    setText($('post-note'), W.pauseFirst);
    return;
  }
  setText($('cmd'), command ? describeCommand(command) : W.nothingYet);
  // The one that does not add up comes first: on a small screen the end of the list is out of sight.
  const isCrooked = ({ left, arrived }) => left !== arrived;
  const wrongFirst = [...postings.filter(isCrooked), ...postings.filter((posting) => !isCrooked(posting))];
  wrongFirst.slice(0, MAX_POSTINGS).forEach(addPosting);
  setText($('post-note'), postingsNote(frame));
}

function addPosting({ from, to, left, arrived, reason }) {
  const amount = holdsCoins(from) || holdsCoins(to) ? T.coinsNamed : T.exact;
  const row = $('posts').insertRow();
  const cells = [
    accountName(from),
    W.arrow + ' ' + accountName(to),
    left === arrived ? amount(left) : W.leftArrived(amount(left), amount(arrived)),
    W.reasons[reason] ?? reason,
  ];
  for (const text of cells) row.insertCell().textContent = text;
  if (left !== arrived) row.className = 'off';
}

function postingsNote({ postings, command, result }) {
  if (postings.length > MAX_POSTINGS) return W.morePostings(T.count(postings.length - MAX_POSTINGS));
  if (postings.length > 0 || !command) return '';
  return W.whyNothingMoved[result] ?? W.noMoneyMoved;
}

function showVisitor({ sizes, costs, markPx, visitor }) {
  const size = sizes[0];
  const profit = size * markPx - costs[0];
  const worth = T.dollars(visitor.cash + visitor.margin + profit);
  const coins = T.coinsNamed(visitor.coins);
  const text = size === 0
    ? W.noPosition(worth, coins)
    : W.position(size > 0, T.coinsNamed(size), profit < 0, T.dollars(Math.abs(profit)), worth, coins);
  setText($('mine'), text);
  $('flat').disabled = size === 0;
}

// ---- controls ----

// What a replay or a comparison said is about the commands that were there then. When those are thrown away,
// the answer goes too.
function forgetAnswers() {
  setText($('proof'), '');
  setText($('compared'), '');
}
function forgetIfFutureChanges() {
  if (!shown.atHead) forgetAnswers();
}

function moveMarket(isRaise) {
  forgetIfFutureChanges();
  say(shown.atHead ? '' : W.newFuture);
  send({ type: 'shock', isRaise });
}
$('drop').onclick = () => moveMarket(false);
$('raise').onclick = () => moveMarket(true);

function openBugs(isOpen) {
  $('bugs').hidden = !isOpen;
  $('plant').setAttribute('aria-expanded', isOpen);
}
$('plant').onclick = () => openBugs($('bugs').hidden);
document.addEventListener('click', (event) => {
  if (!event.target.closest('.pop')) openBugs(false);
});
for (const button of all('[data-bug]')) {
  button.onclick = () => {
    openBugs(false);
    $('plant').focus();
    forgetIfFutureChanges();
    say(W.bugIn);
    send({ type: 'plant', id: Number(button.dataset.bug) });
  };
}
$('fix').onclick = () => {
  $('plant').focus();
  forgetAnswers();
  say(W.bugOut);
  send({ type: 'removeBug' });
};
$('before').onclick = () => {
  $('time').focus();
  send({ type: 'seek', seq: shown.seq - 1 });
};

$('back').onclick = () => send({ type: 'play', direction: -1 });
$('fwd').onclick = () => send({ type: 'play', direction: 1 });
$('stop').onclick = () => send({ type: 'play', direction: 0 });
$('live').onclick = () => send({ type: 'live' });
for (const button of all('[data-do]')) button.onclick = () => send({ type: button.dataset.do });
for (const button of all('[data-speed]')) {
  button.onclick = () => send({ type: 'speed', speed: button.dataset.speed });
}
for (const button of all('[data-market]')) {
  button.onclick = () => {
    market = Number(button.dataset.market);
    slowShownAt = -Infinity;
    $('levl').hidden = market === 0;
    for (const other of all('[data-market]')) other.setAttribute('aria-pressed', other === button);
  };
}

const slider = $('time');
slider.addEventListener('input', () => { wantedSeq = Number(slider.value); });
slider.addEventListener('pointerdown', () => { isDragging = true; });
for (const end of ['pointerup', 'pointercancel', 'blur']) {
  slider.addEventListener(end, () => { isDragging = false; });
}

function placeOrder(orderMarket, side, qty) {
  setText($('told'), '');
  forgetIfFutureChanges();
  send({ type: 'order', market: orderMarket, side, qty, leverage: Number($('lev').value) });
}
$('trade').onsubmit = (event) => {
  event.preventDefault();
  const qty = Math.round(Number($('qty').value) * COIN_UNITS);
  const isAllowed = qty >= 1 && qty <= 1_000_000;
  if (isAllowed) placeOrder(market, Number(event.submitter?.value ?? 0), qty);
  else setText($('told'), W.qtyLimits);
};
$('flat').onclick = () => {
  const size = shown.sizes[0];
  if (size !== 0) placeOrder(1, size > 0 ? 1 : 0, Math.abs(size));
};

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('bugs').hidden) {
    openBugs(false);
    $('plant').focus();
  }
  const usesSpaceItself = 'button,input:not([type=range]),select,a,.post';
  if (event.key === ' ' && !event.target.closest(usesSpaceItself)) {
    event.preventDefault();
    send({ type: 'play', direction: shown.direction === 0 ? 1 : 0 });
  }
});

// ---- who is this dot? ----
const picture = $('chart').parentElement;
picture.addEventListener('pointermove', (event) => {
  const box = picture.getBoundingClientRect();
  const dot = chart.dotNear(event.clientX - box.left, event.clientY - box.top);
  const tip = $('tip');
  tip.hidden = !dot;
  if (!dot) return;
  const { customer, limit } = dot;
  const size = shown.sizes[customer];
  const margin = T.dollars(shown.margins[customer]);
  tip.textContent = W.tip(W.who(customer), size > 0, T.coinsNamed(size), margin, T.price(limit));
  tip.style.left = Math.min(dot.x + 14, box.width - 236) + 'px';
  tip.style.top = Math.max(0, Math.min(dot.y - 20, box.height - 60)) + 'px';
});
picture.addEventListener('pointerleave', () => { $('tip').hidden = true; });

// ---- what the browser changes ----
addEventListener('resize', () => drawLine(line, shown));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  readColours();
  drawLine(line, shown);
});
lessMotion.addEventListener('change', () => {
  isCalm = lessMotion.matches;
  send({ type: 'still', still: isCalm });
});
new IntersectionObserver(([zero]) => {
  document.body.classList.toggle('away', !zero.isIntersecting);
}).observe($('zero'));
addEventListener('hashchange', openLink);
$('lang').addEventListener('click', ({ currentTarget }) => { // the other language opens at the same moment
  currentTarget.href = currentTarget.getAttribute('href').split('#')[0] + location.hash;
});

function openLink() {
  forgetAnswers();
  send({ type: 'load', link: location.hash.slice(1), still: isCalm });
}

// ---- start: the first picture came with the page, the exchange behind it is worked out now ----
const hasLink = location.hash.length > 1;
readColours();
show({ ...FIRST, direction: isCalm || hasLink ? 0 : 1 });
if (hasLink) openLink();
else send({ type: 'restart', seed: 1, still: isCalm });
if (isCalm && !hasLink) say(W.pausedForCalm);
askForFrame();
