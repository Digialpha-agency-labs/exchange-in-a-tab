// The buyer pays the right price, and it arrives at the customer next to the seller. Not a cent is lost, so
// every sum stays right and no rule of the audit breaks. Only the comparison with the second exchange sees
// it.
import { ACCOUNTS_EACH, FEES } from '../core/rules.js';
import { RULE_SECOND } from '../core/audit.js';

export default {
  id: 5,
  caughtBy: [RULE_SECOND],
  en: { title: "The seller's money goes to somebody else", effect: 'the zero does not notice' },
  fa: { title: 'پول فروشنده به حساب یک نفر دیگر برود', effect: 'صفر متوجه این یکی نمی‌شود' },

  breaks: (Exchange) => class extends Exchange {
    move(from, to, amount, reason) {
      const isPrice = reason === 'price';
      super.move(from, isPrice ? (to + ACCOUNTS_EACH) % FEES : to, amount, reason);
    }
  },
};
