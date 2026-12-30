import type { Message, Proposal, Action } from './domain.js';

export interface Proposer { propose(input: Message): Proposal }

export const heuristic: Proposer = {
  propose({ body, account }) {
    const suggest = (action: Action, why: string, confidence = 0.94): Proposal => ({
      action, confidence, rationale: why + ' Account is ' + account.daysPastDue + ' days past due.'
    });
    if (/complaint|complain|harassment/i.test(body))
      return suggest({ type: 'complaint' }, 'Complaint language requires specialist review.');
    if (/dispute|duplicate/i.test(body))
      return suggest({ type: 'dispute' }, 'A transaction was challenged.');
    if (/waiv/i.test(body)) {
      const amount = body.match(/\$(\d+)(?:\.(\d{1,2}))?(?![\d.,])/);
      if (amount) return suggest({
        type: 'waiver', cents: Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0'))
      }, 'Explicit fee request. Prior waivers: ' + account.priorWaivers + '.');
    }
    if (/payment plan/i.test(body)) {
      const term = body.match(/\b(\d+)\s+months?\b/i);
      if (term) return suggest({ type: 'plan', months: Number(term[1]) },
        'Requested a fixed term. Prior plans: ' + account.priorPlans + '.');
    }
    if (/hardship/i.test(body)) return suggest({ type: 'hardship' }, 'Explicit request for hardship support.');
    if (/payoff/i.test(body) && account.balanceCents > 0)
      return suggest({ type: 'payoff' }, 'Payoff requested on an outstanding balance.');
    return suggest({ type: 'documents' }, 'Request supporting information before changing the account.', 0.65);
  }
};
