// A cancelled order gives back twice what it held. The same thing happens when two cancels race for one
// order.
import { CASH, CASH_HELD, COINS, COINS_HELD, accountOf } from '../core/rules.js';
import { NOT_FOUND, OK, SPOT, SELL } from '../core/commands.js';
import { RULE_MONEY, RULE_COINS } from '../core/audit.js';

export default {
  id: 2,
  caughtBy: [RULE_MONEY, RULE_COINS],
  en: { title: 'A cancelled order pays back twice', effect: 'money from nowhere' },
  fa: { title: 'سفارش لغوشده دو بار پول پس بدهد', effect: 'پولی که از هیچ‌جا آمده' },

  breaks: (Exchange) => class extends Exchange {
    cancelOrder(customer, orderId) {
      const { book } = this;
      const place = book.placeOf(orderId);
      if (!book.isOwnedBy(place, customer)) return NOT_FOUND;
      const holdsCoins = book.marketAt(place) === SPOT && book.sideAt(place) === SELL;
      const held = accountOf(customer, holdsCoins ? COINS_HELD : CASH_HELD);
      const free = accountOf(customer, holdsCoins ? COINS : CASH);
      const amount = this.heldFor(place, book.qtyAt(place));
      this.write(held, free, amount, 2 * amount, 'released');
      book.remove(place);
      return OK;
    }
  },
};
