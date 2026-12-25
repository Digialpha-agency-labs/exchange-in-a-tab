# How does an exchange know that no money is missing?

![A price falling through the customers' positions, with the sum of all accounts still at zero](docs/crash.png)

It adds up every account after every command and subtracts what customers paid in. The answer has to be zero.
**Exchange in a Tab** is a whole exchange in one HTML file that does this sum after each command, and that you can run backwards.

**[Open it in your browser](https://digialpha-agency-labs.github.io/exchange-in-a-tab/)** ([فارسی](https://digialpha-agency-labs.github.io/exchange-in-a-tab/fa.html)). Or download the folder and open `index.html`. No server, no account, no install, no network.

## Start here

Reading the code? Open [`src/core/exchange.js`](src/core/exchange.js). It is every movement of money, from top to bottom, with the reason for each rule.

The core knows nothing about the page. It runs anywhere JavaScript does, without a single dependency:

```js
import { Exchange } from './src/core/exchange.js';
import { COIN, SELL, BUY, deposit, order } from './src/core/commands.js';
import { TRADES } from './src/core/rules.js';

const exchange = new Exchange();
exchange.apply(...deposit(1, 500, COIN)); // customer 1 brings 0.500 TAB
exchange.apply(...deposit(2, 100_000_000)); // customer 2 brings 1,000 dollars
exchange.apply(...order({ customer: 1, side: SELL, px: 100_000, qty: 500 })); // at 1,000 dollars each
exchange.apply(...order({ customer: 2, side: BUY, px: 100_000, qty: 500 }));

console.log('trades:', exchange.totals[TRADES]); // trades: 1
console.log('broken rules:', exchange.check()); // broken rules: 0
```

## Four things to try

1. **Drop the price by a third.** Every dot is a customer, drawn at the price where the exchange closes them out. The line falls through them,
   and a bar shows who paid: their own margin, the insurance fund, or the customers who were winning.
2. **Drag the slider back.** Balances, positions and order books go back to exactly what they were. Press the button again from there, or don't: it is a different future.
3. **Plant a bug.** One rule breaks, for example a fee that rounds up on one side only. The exchange stops at the first wrong command, off by a hundred-thousandth of a dollar per fill, and shows the posting that did it.
4. **Plant the bug that the zero does not see.** The seller's money goes to somebody else. The number stays 0.00000 and all seven rules hold.
   Then press "Compare every account with a second exchange".

![The sum is still zero, and the second exchange shows whose money is with whom](docs/wrong-customer.png)

A zero does not prove that the right person has the money. A sum cannot tell whose money it is adding up. That takes a second set of books:
the page carries a second exchange, as simple as possible and without any of the first one's code, that can run the same commands from the
first one on and compare every account. The same team wrote both, so it finds slips in the code and not a rule that both misunderstand.

![The exchange stopped at a command that made 0.00001 dollars from nothing](docs/bug.png)

"Copy link to this moment" makes an address with the seed and what you did. The other browser computes the whole exchange again and compares fingerprints.
A link reaches the first 3,000,000 commands and has room for about a thousand things you did. Beyond that the page says so and copies nothing.

## What is in it

- Two order books, spot and perpetual, by price and then time. Limit, market, immediate-or-cancel, post-only, cancel. You cannot trade with yourself.
- Isolated margin up to 20 times, mark price, funding, liquidation, insurance fund, auto-deleveraging.
- A double-entry ledger. Pause, and read what any command moved from which account to which.
- Seven rules checked after every command: money, coins, positions, profits, no customer, fee account or insurance fund below zero, no crossed book, nobody open who should be closed.
  At each snapshot also: money on hold equals what the open orders need.
- A second exchange in `src/second/`, that finds what no sum can show. It shares no code with `src/core/` and repeats the constants instead of importing them.

## When somebody is closed out

A position is closed when less than a fortieth of its value is left. All of it is closed at once, in this order:

1. **The order book, on the customer's own margin.** The position is sold to the best bids, down to the price at which the margin is used up
   (the bankruptcy price). What is left of the margin goes back to the customer, minus a closing fee of 0.5% for the insurance fund.
2. **The order book, with help from the insurance fund.** Below the bankruptcy price the sale goes on only if the bid is at most 1% worse than
   the mark price, and if everything the fund pays because of this one price change stays within a tenth of what was in it.
   The first bid that fails one of the two ends the selling.
3. **The winners.** What is still open is closed at the bankruptcy price against the customers with the largest gains (auto-deleveraging).

Why the two limits: without them, three friends can empty the fund. One is closed out, one has the other side, and one waits with a bid far below the
market. With them a low bid gets nothing, and even with a real jump in the price one price change costs the fund a tenth at most, however many
accounts work together. `test/attacks.test.js` tries it 36,200 ways.
As long as the price moves in steps of 1.4% or less, the fund pays nothing at all: positions are closed with 2.5% left, and the sale may cost 1% at most.

What it costs: the winners are cut short earlier, sometimes while there is still money in the fund. They are cut at a price that is
still better for them than the last mark price, so they lose a part of what this price change gave them and nothing they had before.

What it does not stop: many price jumps, one after the other, can each take a tenth. And two friends on both sides of a jump that is larger than the
margin can still leave the loss to strangers who were winning. An example: they hold 200 TAB long and short, worth 160,000 dollars, at 20 times
leverage, and the price jumps down by 20%. Together they gain 24,000 dollars, and a stranger who had been winning for longer on a short of the same size
gets 8,000 of the 32,000 dollars that this jump should have given him. All of the loss beyond the margin lands on him because the largest gain in dollars is cut first,
and the friend who has only just opened is never reached. The stranger keeps what he had before the jump. `test/attacks.test.js` works it out.
That comes with leverage; exchanges answer it with higher margins for large positions, which this one does not have. The mark price comes from outside, so nobody can move it by trading here.

When a part of a position is closed, the cost that leaves with it is rounded up and the margin down (as signed amounts: a short has a negative cost).
So rounding never weakens the part that stays.

## Results, and how to repeat them

Measured on 2026-12-23 on a server with an AMD EPYC-Rome processor, Node 24, one thread.

| What | Result | Repeat it |
|---|---|---|
| Engine against the second exchange, deliberately simple and written with BigInt (`src/second/`) | same balances and positions after every one of 240,000 random commands, with 117,525 trades and 6,895 liquidations | `node --test` |
| Same commands, same fingerprint; jump anywhere; go back and do nothing | identical state each time | `node --test` |
| Four planted bugs that break a rule, three seeds each | each caught by the right rule; one command earlier the state is clean | `node --test` |
| The fifth, which breaks none, three seeds | no rule sees it in 8,000 commands with a crash; the second exchange names the first wrong command | `node --test` |
| Three accounts against the insurance fund, 36,200 combinations of size, bid and price change | never more than a tenth of the fund; nothing without a jump in the price | `node --test` |
| Invented customers, matching and all seven checks, 2 million commands | 386,000 to 502,000 commands a second in three runs as pasted into the page, 229,000 to 269,000 as separate modules | `node tools/bench.mjs` |
| Matching, risk and ledger alone, same commands | 2.0 to 2.1 million commands a second | `node tools/bench.mjs` |
| Slider: jump to a random command among 2 million | median 2 ms, slowest of 300 between 7 and 34 ms | `node tools/bench.mjs` |

The mix is 71% orders, 27% cancels, 2% price updates, and 42 trades per 100 commands. This is an engine in memory without network or disk,
so do not compare it with the figure of a production exchange. The page shows the speed on your own machine.

`node tools/build.mjs` puts `src/` into `index.html` and `fa.html`. There are no dependencies.

| Folder | What is in it |
|---|---|
| `src/core/` | the exchange: rules, commands, order book, money, checks. Knows nothing of the rest |
| `src/bugs/` | planted bugs, one file each |
| `src/second/` | the second exchange, and the comparison of every account |
| `src/market/` | invented customers, the tape with its snapshots, the Worker |
| `src/page/` | what you see, and all texts in `en.js` and `fa.js` |

## Add your own

A planted bug is one small file: the exchange with one method replaced. Save this as `src/bugs/lost-closing-fee.js`:

```javascript
import { RULE_MONEY } from '../core/audit.js';

export default {
  id: 6,
  caughtBy: [RULE_MONEY],
  en: { title: 'The closing fee never arrives', effect: 'it leaves the margin and lands nowhere' },

  breaks: (Exchange) => class extends Exchange {
    write(from, to, left, arrived, reason) {
      super.write(from, to, left, reason === 'closing fee' ? 0 : arrived, reason);
    }
  },
};
```

Run `node tools/build.mjs` and it is in the menu on both pages. Run `node --test` and it is already being tested, on three
different markets, each with a crash in it: the audit has to catch it with a rule you named, and one command earlier everything has to be right.
There is no list to add it to. If no rule can see your bug, name `RULE_SECOND`: then the test wants the audit to stay quiet and the second
exchange to find it. `src/bugs/wrong-customer.js` is one of those.

## What it does not do

- It is a demonstration. No network, no login, no saving, no real market. Coin, customers and money are invented, and nothing here is financial advice.
- The mark price comes from an invented outside market, not from the trades on this exchange.
- The seven rules do not find a payment that is wrong but adds up. The comparison with the second exchange does, but it runs when you press the button, not after every command, and it cannot see a mistake in a rule that both of them follow.
- The invented market never charges funding. The exchange can do it, and the comparison with the second exchange covers it, but no invented customer sends the command.
- One coin, isolated margin only, one position per customer, no stop orders, no reduce-only orders, no withdrawals to anywhere.
- When you would trade with yourself, your older order is taken out and the new one goes on. There is no other choice.
- An order that runs out of money on the way keeps the fills it already has; it is not all or nothing.
- A waiting perpetual order is dropped, without notice, if its owner can no longer carry the position when somebody wants to trade with it.
- Funding takes at most the margin of a position. What is missing then does not come out of the customer's free money, and the other side gets less.
- Margin and leverage limits are the same for every size of position; exchanges ask for more margin on large ones. A position is always closed as a whole.
- Fees round down, so a trade worth less than two cents pays no taker fee. A winner who is cut short pays no fee and gets no notice.
- A customer closed out against the winners loses the whole margin, also where a part of it might have been saved.
- The tape ends at ten million commands (120 MB).

## Similar work

Their public pages were read on 2026-12-22; none of them was run.

- [SimTigerBeetle](https://sim.tigerbeetle.com/): the TigerBeetle financial database, compiled to WebAssembly, in the browser.
- [nodejs-order-book](https://github.com/fasenderos/nodejs-order-book): a limit order book library for Node.js with self-trade prevention, snapshots and a journal.
- [exchange-core](https://github.com/exchange-core/exchange-core): a Java matching engine with risk control, accounting, journaling and snapshots, built for speed.

Made by Ali Habibolahi at [Digi Alpha](https://digialpha.agency), a team that builds [crypto exchange software](https://digialpha.agency/en/white-label-crypto-exchange/), payment gateways and banking software. [How our real exchange is built](https://digialpha.agency/en/exchange-tech/).
