// A post-only order that should be refused goes into the book anyway, above the best offer.
import { RULE_CROSSED } from '../core/audit.js';

export default {
  id: 4,
  caughtBy: [RULE_CROSSED],
  en: { title: 'An order may rest above the best offer', effect: 'buyers and sellers who should have met' },
  fa: {
    title: 'سفارش خرید بالاتر از بهترین فروش در صف بماند',
    effect: 'خریدار و فروشنده‌ای که باید معامله می‌کردند',
  },

  breaks: (Exchange) => class extends Exchange {
    wouldTradeNow() {
      return false;
    }
  },
};
