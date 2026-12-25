// The fee is paid rounded down and booked rounded up. Off by 0.00001 dollars, and only when it does not
// divide evenly.
import { CASH, FEES, MAKER_FEE, accountOf, feeOn } from '../core/rules.js';
import { RULE_MONEY } from '../core/audit.js';

export default {
  id: 1,
  caughtBy: [RULE_MONEY],
  en: { title: 'Fees round up on one side only', effect: '0.00001 too much in the fee account' },
  fa: { title: 'کارمزد فقط در یک طرف رو به بالا گرد شود', effect: 'یک صدهزارم دلار اضافه در حساب کارمزد' },

  breaks: (Exchange) => class extends Exchange {
    payFee(customer, value, rate) {
      if (rate === MAKER_FEE) {
        super.payFee(customer, value, rate);
        return;
      }
      const roundedDown = feeOn(value, rate);
      const roundedUp = Math.ceil(value * rate / 1_000_000);
      this.write(accountOf(customer, CASH), FEES, roundedDown, roundedUp, 'fee');
    }
  },
};
