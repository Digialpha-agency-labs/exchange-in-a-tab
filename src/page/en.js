// The English page: first the text in the HTML, then the sentences the page puts together while it runs.
// The texts of the planted bugs are in src/bugs/, next to the bugs.
import { MAINTENANCE, CLOSING_BAND, FUND_SHARE } from '../core/rules.js';

const oneIn = (number) => `${100 / number}%`;

export const page = {
  lang: 'en',
  dir: 'ltr',
  url: 'https://digialpha-agency-labs.github.io/exchange-in-a-tab/',
  maker: 'Ali Habibolahi',
  other: 'fa.html',
  otherLang: 'fa',
  otherName: 'فارسی',

  h1: 'How does an exchange know that no money is missing?',
  name: 'Exchange in a Tab',
  intro: 'It adds up every account after every command and subtracts what customers paid in. '
    + 'The answer has to be zero.',
  intro2: 'This page is a whole exchange running in your tab, with invented customers and invented money, '
    + 'and it does that sum each time.',
  about: 'Here is a whole exchange in one browser tab that does it, and that you can run backwards.',
  schema: 'A simulated exchange in one browser tab: spot and perpetual order books, liquidation, '
    + 'a double-entry ledger, and a slider that runs it backwards. Invented customers and invented money.',

  bigLabel: 'All accounts minus what was paid in',
  all: 'all accounts',
  minus: 'minus paid in',
  starting: 'Starting',
  before: 'One command earlier',
  fix: 'Take the bug out and go on',
  unnoticed: 'A bug is in, and the zero does not see it',
  unnoticedText: 'All seven rules hold too. No money is missing, but it may be in the wrong account.',
  compare: 'Compare every account with a second exchange',

  fieldLabel: 'Price and customers',
  drop: 'Drop the price by a third',
  raise: 'Raise it by a third',
  plant: 'Plant a bug',
  bugs: 'One rule breaks from the next command on. The check does not know which.',
  chartLabel: 'Price line and one dot per open position',
  up: 'bets on a rise',
  down: 'bets on a fall',
  ringOut: 'closed out',
  ringCut: 'was winning, cut short',
  dots: 'Each dot is a customer, closed out when the price line reaches it.',

  book: 'Order book',
  market: 'Market',
  perp: 'Perpetual',
  spot: 'Spot',
  price: 'Price',

  who: 'Who paid',
  own: 'Their own margin',
  fund: 'The insurance fund',
  win: 'Traders who were winning',

  ledLabel: 'Postings of this command',
  ledger: 'Ledger',

  youLabel: 'Your account',
  you: 'You',
  lev: 'Leverage',
  buy: 'Buy',
  sell: 'Sell',
  close: 'Close',

  time: 'Time',
  back: 'Run backwards',
  pause: 'Pause',
  fwd: 'Run forwards',
  speed: 'Speed',
  watch: 'Watch',
  fast: 'Fast',
  flat: 'Flat out',
  print: 'fingerprint',
  replay: 'Replay everything',
  copy: 'Copy link to this moment',
  live: 'Back to now',
  slider: 'Command number',

  a1: 'How the slider works',
  a1p: 'The exchange keeps no history of its state. '
    + 'It keeps the list of commands: deposits, orders, cancels, prices. '
    + 'Any moment is a snapshot plus the commands after it, '
    + 'so going back is running forward from somewhere earlier. '
    + 'The fingerprint is computed from every balance, position and open order. '
    + 'Come back to the same command and it is the same, '
    + 'and "Replay everything" proves it from the first command on. '
    + 'A link to a moment holds only the seed and what you did; the other browser computes the rest.',
  a2: 'What happens when a customer is closed out',
  a2p: 'A customer with 10 times leverage puts up a tenth of the position as margin. '
    + `When less than ${oneIn(MAINTENANCE)} of the position's value is left, `
    + 'the exchange closes it in the order book. '
    + 'Down to the price where the margin is used up, the customer pays. '
    + 'Beyond that the insurance fund adds the difference, '
    + `but only at prices within ${oneIn(CLOSING_BAND)} of the mark price, `
    + `and never more than ${oneIn(FUND_SHARE)} of the fund for one change of the price. `
    + 'Whatever is still open is closed against the customers with the largest gains, '
    + 'at the price where the loser\'s margin was used up. '
    + 'Real exchanges call this auto-deleveraging. '
    + 'Without the two limits, three friends could empty the fund: one is closed out, one bets against him, '
    + 'and one waits with a very low bid. The limits have a price: winners are cut short more often.',
  a3: 'What is checked after every command',
  a3p: 'Money adds up to what was paid in. So do the coins. Long and short positions cancel out. '
    + 'Profits paid match the positions still open. '
    + 'No customer, not the fee account and not the insurance fund is below zero. '
    + 'No buyer in the book bids more than a seller asks. '
    + 'Nobody who should have been closed out is still open.',
  a3zero: 'A zero does not prove that the right person has the money. '
    + 'If a payment lands in the wrong customer\'s account, the sum is still zero and all seven rules hold. '
    + 'What finds it is a second set of books. This page carries a second exchange that shares no code '
    + 'with the first. It can run the same commands from the first one on and compare every account. '
    + 'The same team wrote both, so it finds slips in the code, and not a rule that both misunderstand.',
  a4: 'What this is not',
  a4p: 'It is a demonstration of matching, risk and bookkeeping. '
    + 'It has no network, no login, no storage and no real market. '
    + 'The coin, the customers and the money are invented. '
    + 'The mark price comes from an invented outside market, not from trades on this exchange. '
    + 'Nothing here is financial advice.',
  by: 'Made by Ali Habibolahi at <a href="https://digialpha.agency">Digi Alpha</a>, '
    + 'a team that builds exchanges, payment gateways and banking software. '
    + '<a href="https://digialpha.agency/en/exchange-tech/">How our real exchange is built</a>',
};
// ---- in the page ----
const plural = (number, one, many) => `${T.count(number)} ${number === 1 ? one : many}`;
const ACCOUNT_KINDS = ['cash', 'cash on hold', 'coins', 'coins on hold', 'margin'];
const ORDER_ENDINGS = { limit: '', market: '', ioc: ', now or never', post: ', post-only' };

export const W = {
  isRightToLeft: false,
  arrow: '→',
  marks: { drop: 'drop', raise: 'raise', bug: 'bug', you: 'you' },

  // names
  who(customer) {
    if (customer === 0) return 'You';
    if (customer === 255) return 'Insurance fund';
    return customer <= 6 ? `Market maker ${customer}` : `Customer ${customer}`;
  },
  account: (customer, kind) => `${W.who(customer)}, ${ACCOUNT_KINDS[kind]}`,
  outside: 'outside',
  house: ['fee account', 'insurance fund', 'profit and loss'],

  // commands
  paidIn: (name, amount) => `${name}: ${amount} paid in`,
  withdrawn: (name, amount) => `${name}: ${amount} withdrawn`,
  cancels: (name, orderId) => `${name} cancels order ${orderId}`,
  newMarkPrice: (px) => `Mark price is now ${px}`,
  funding: (longsPay, rate) => `Funding: ${longsPay ? 'longs pay shorts' : 'shorts pay longs'} ${rate}`,
  bugPlanted: 'A bug is planted',
  order({ name, isSale, qty, isPerpetual, type, px }) {
    const price = type === 'market' ? 'at market' : `at ${px}`;
    const market = isPerpetual ? 'perpetual' : 'spot';
    return `${name} ${isSale ? 'sells' : 'buys'} ${qty} ${market} ${price}${ORDER_ENDINGS[type]}`;
  },

  // the rules, by their number in src/core/audit.js
  rules: {
    1: ['Money does not add up', (difference) => {
      const direction = difference > 0 ? 'more' : 'less';
      const dollars = T.exact(Math.abs(difference));
      return `The accounts hold ${dollars} dollars ${direction} than customers paid in.`;
    }],
    2: ['Coins do not add up', (difference) => {
      const direction = difference > 0 ? 'more' : 'less';
      return `The accounts hold ${T.coinsNamed(difference)} ${direction} than customers paid in.`;
    }],
    3: ['Positions do not cancel out', (size) => {
      const side = size > 0 ? 'long' : 'short';
      return `${T.coinsNamed(size)} of ${side} positions have nobody on the other side.`;
    }],
    4: ['Profits do not match positions', (difference) => `Off by ${T.exact(difference)} dollars.`],
    5: ['An account is below zero', (account) => `${accountName(account)}.`],
    6: ['The order book is crossed', (market) => `On the ${market ? 'perpetual' : 'spot'} market somebody `
      + 'bids at least as much as somebody else asks, and they did not trade.'],
    7: ['Somebody should have been closed out', (customer) =>
      `${W.who(customer)} is past the limit and still open.`],
    8: ['Money on hold does not match the open orders', () => ''],
    9: ['The second exchange has something else in its books', (found) =>
      `${describeDifferences(found)} The sum of all accounts is still right.`],
  },
  allRulesHold: 'All seven rules hold after this command',
  stopped: 'Stopped at the first wrong command',
  onlyPositionsWrong: 'The money is right, but this many TAB have only one side',
  onlyBookWrong: 'The money is right, but the order book is not',
  onlyOwnerWrong: 'The sum is right and all seven rules hold. The money is in the wrong place',
  dollarsNamed: (amount) => `${amount} dollars`,
  otherAmount: (name, amount, isMore) => `${name}: ${amount} ${isMore ? 'too much' : 'too little'}.`,
  otherPosition: (name, here, there) => `${name}: position ${here} here, ${there} there.`,
  wrongCommand: (seq, rule) => `Command ${seq} is wrong. ${rule}.`,
  commandWas: (command) => `The command was: ${command}.`,
  crooked: (from, left, to, arrived) => `${from}: ${left} left. ${to}: ${arrived} arrived.`,
  rightBefore: 'One command earlier everything was right.',

  // time
  slider: (seq, head, px) => `Command ${seq} of ${head}, price ${px}`,
  chart: (px, open) => `Price ${px}. ${open} open positions in view.`,
  paused: 'paused',
  ofAll: (head) => `of ${head}`,
  pace(perSecond, isBackwards, isReplay) {
    const ending = isBackwards ? ', backwards' : isReplay ? ', replaying' : '';
    return `${perSecond} commands a second${ending}`;
  },

  // what happened
  closedSince(count, since, isOver) {
    const start = { start: 'the start', drop: 'the drop', raise: 'the raise' }[since];
    const when = `${isOver ? 'in' : 'since'} ${start}`;
    return `${plural(count, 'position', 'positions')} closed out ${when}: who paid`;
  },
  storyBefore: (open) => `${plural(open, 'customer has a position', 'customers have positions')} open on `
    + 'margin. The margin is what each of them can lose on it. '
    + 'Drop the price and see whose runs out first, and who pays when it is not enough.',
  storyDuring(isRaise, closed) {
    const bet = isRaise ? 'a fall' : 'a rise';
    const has = closed === 1 ? 'does' : 'do';
    const them = closed === 1 ? 'it' : 'them';
    return `The price is ${isRaise ? 'rising' : 'falling'}. `
      + `So far ${plural(closed, 'position that bet', 'positions that bet')} on ${bet} ${has} not have `
      + `enough margin left, and the exchange has closed ${them}.`;
  },
  storyAfter({
    isRaise, from, to, closed, marginLost, fundPaid, fundLeft, winners, winnersPaid, visitorClosed,
  }) {
    const sentences = [`The price ${isRaise ? 'rose' : 'fell'} from ${from} to ${to}.`];
    if (closed === 0) return sentences.concat('Nobody had to be closed out.').join(' ');
    sentences.push(
      `${plural(closed, 'position', 'positions')} that bet on ${isRaise ? 'a fall' : 'a rise'} could not `
      + `carry the loss. The exchange closed them, and ${marginLost} of margin was gone.`,
    );
    if (fundPaid) {
      sentences.push('Where the margin was not enough, '
        + `the insurance fund paid the missing ${fundPaid} and had ${fundLeft} left.`);
    }
    if (winners > 0) {
      sentences.push(`Where no ${isRaise ? 'seller' : 'buyer'} was left within the price limit, `
        + `or the fund had given its tenth, the winners were next: ${plural(winners, 'trader', 'traders')} in profit had positions cut short, `
        + `for ${winnersPaid} less than the market price.`);
    }
    if (visitorClosed) sentences.push('One of the closed positions was yours.');
    return sentences.join(' ');
  },

  // the ledger
  ledger: 'Ledger',
  reasons: {}, // the exchange already writes them in English
  pauseFirst: 'Pause, or drag the slider, to read what a command did to the accounts. '
    + 'The arrow keys move the slider by one command.',
  nothingYet: 'Nothing has happened yet',
  leftArrived: (left, arrived) => `${left} left, ${arrived} arrived`,
  morePostings: (count) => `and ${count} more postings`,
  noMoneyMoved: 'No money moved.',
  whyNothingMoved: { // by the results in src/core/commands.js
    2: 'Refused: not enough free money.',
    3: 'Refused: it would have traded at once, and post-only orders must not.',
    4: 'Nothing to cancel: that order is already gone.',
    6: 'Nobody to trade with.',
  },

  // the visitor's account
  position(isLong, qty, isLosing, amount, worth, coins) {
    const state = isLosing ? 'losing' : 'winning';
    return `${isLong ? 'Long' : 'Short'} ${qty}, ${state} ${amount}. Worth ${worth} and ${coins}.`;
  },
  noPosition: (worth, coins) => `${worth} and ${coins}. No open position.`,
  orderAnswers: {
    0: 'Done.',
    2: 'Not enough free money or margin for all of it.',
    6: 'Nobody to trade with.',
  },
  orderRefused: 'The exchange refused the order.',
  qtyLimits: 'Between 0.001 and 1,000 TAB.',
  tip: (name, isLong, qty, margin, px) =>
    `${name}: ${isLong ? 'long' : 'short'} ${qty}, ${margin} margin, closed out at ${px}`,

  // links and proof
  linkCopied: 'Link copied. It holds the seed and what you did; the other browser computes the rest.',
  linkInBar: 'The link is in the address bar.',
  linkTooFar: (most) => `This moment cannot be shared. A link reaches the first ${most} commands.`,
  linkTooLong: 'This moment cannot be shared: you did too many things for one link.',
  linkDamaged: 'This link is damaged or holds something that this page cannot do, so this is a new exchange.',
  linkRebuilt: (seq) => `Rebuilt command ${seq} from the link. The fingerprint is the same.`,
  linkDiffers: 'Rebuilt, but the fingerprint differs from the one in the link.',
  rebuilding: (percent) => `Rebuilding that moment: ${percent}`,
  replaying: (percent) => `Replaying from command 1: ${percent}`,
  replayed: (count, seconds, same, of) =>
    `${count} commands replayed in ${seconds} s. ${same} of ${of} fingerprints are the same.`,

  comparing: (percent) => `Comparing with the second exchange: ${percent}`,
  comparedEqual: (accounts, seq, seconds) =>
    `All ${accounts} accounts are the same in both exchanges, over ${seq} commands. It took ${seconds} s.`,
  comparedWrong: (seq) => `Command ${seq} is the first one after which the two exchanges differ.`,

  // short notes
  tapeFull: 'The tape is full: ten million commands. Go back and start another future, or start again.',
  newFuture: 'A different future starts here.',
  bugIn: 'Bug planted.',
  bugOut: 'Back to before the bug, and on without it.',
  pausedForCalm: 'Paused, because your system asks for less motion.',
};
