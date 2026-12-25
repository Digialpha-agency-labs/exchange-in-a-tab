// The money of a trade moves correctly, but only the taker's new position is written down.
import { RULE_POSITIONS } from '../core/audit.js';

export default {
  id: 3,
  caughtBy: [RULE_POSITIONS],
  en: { title: 'Only one side of a trade is written down', effect: "somebody's position is lost" },
  fa: { title: 'فقط یک طرف معامله ثبت شود', effect: 'پوزیشن یک نفر گم می‌شود' },

  breaks: (Exchange) => class extends Exchange {
    settleMaker(place, qty, plan) {
      const maker = this.book.ownerAt(place);
      const size = this.sizes[maker];
      const cost = this.costs[maker];
      super.settleMaker(place, qty, plan);
      this.sizes[maker] = size;
      this.costs[maker] = cost;
    }
  },
};
