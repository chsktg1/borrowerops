import type { Action, Message, Decision, Rule } from './domain.js';

export const policy = Object.freeze({
  version: 'demo-1', maxWaiverCents: 5000, cooldownDays: 90,
  maxPlanMonths: 12, hardshipMinDays: 15, hardshipMaxDays: 90
});

// The policy sees the original message, not just the proposed intent.
export function decide({ body, account: a }: Message, action: Action): Decision {
  const rules: Rule[] = [];
  function check(id: string, ok: boolean, evidence: string) {
    rules.push({ id, result: ok ? 'pass' : 'block', evidence });
  }
  const complaint = /complaint|complain|harassment/i.test(body);
  const dispute = /dispute|duplicate/i.test(body);
  check('COMPLAINT_ROUTE', !complaint || action.type === 'complaint',
    complaint ? 'Complaint detected: only complaint routing permitted' : 'No complaint marker');
  if (!complaint && dispute)
    check('DISPUTE_ROUTE', action.type === 'dispute', 'Dispute detected: route to investigations');
  switch (action.type) {
    case 'waiver': {
      check('WAIVER_AMOUNT', Number.isSafeInteger(action.cents) && action.cents > 0 &&
        action.cents <= policy.maxWaiverCents, action.cents + ' cents; permitted 1 to ' + policy.maxWaiverCents);
      check('WAIVER_BALANCE', action.cents <= a.balanceCents, 'Balance: ' + a.balanceCents + ' cents');
      check('WAIVER_COOLDOWN', a.priorWaivers === 0 ||
        (a.daysSinceWaiver !== null && a.daysSinceWaiver >= policy.cooldownDays),
        a.priorWaivers === 0 ? 'First waiver' : String(a.daysSinceWaiver) + ' days since waiver; minimum ' + policy.cooldownDays);
      break;
    }
    case 'plan':
      check('PLAN_TERM', Number.isSafeInteger(action.months) && action.months >= 1 &&
        action.months <= policy.maxPlanMonths, action.months + ' months; permitted 1 to ' + policy.maxPlanMonths);
      break;
    case 'hardship':
      check('HARDSHIP_WINDOW', a.daysPastDue >= policy.hardshipMinDays && a.daysPastDue <= policy.hardshipMaxDays,
        a.daysPastDue + ' days past due; permitted ' + policy.hardshipMinDays + ' to ' + policy.hardshipMaxDays);
      break;
    case 'complaint':
    case 'dispute':
      rules.push({ id: 'SPECIALIST_ROUTE', result: 'pass', evidence: 'Internal referral only; no account change' });
      break;
    case 'payoff':
    case 'documents':
      rules.push({ id: 'INFORMATION_ONLY', result: 'pass', evidence: 'Simulated information exchange only' });
      break;
    default:
      check('KNOWN_ACTION', false, 'Unsupported proposal');
  }
  const blocked = rules.some(r => r.result === 'block');
  const review = ['waiver', 'plan', 'hardship'].includes(action.type);
  if (!blocked && review) rules.push({ id: 'OPERATOR_REQUIRED', result: 'review', evidence: 'Account change requires approval' });
  return { version: policy.version, outcome: blocked ? 'denied' : review ? 'needs-human' : 'allowed', rules };
}
