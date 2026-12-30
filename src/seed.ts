import type { Message } from './domain.js';

function sample(id: number, subject: string, body: string, balanceCents: number,
  daysPastDue: number, priorPlans = 0, daysSinceWaiver: number | null = null): Message {
  return {
    id: 'M-' + id, subject, body,
    account: { id: 'LN-' + (81000 + id), balanceCents, daysPastDue, priorPlans,
      priorWaivers: daysSinceWaiver === null ? 0 : 1, daysSinceWaiver }
  };
}

export const samples = [
  sample(101, 'Late fee waiver', 'My direct deposit arrived a day late. Could you waive the $35 late fee this once?', 246050, 9, 0, 132),
  sample(102, 'Reduced working hours', 'My hours were cut this month. Can I apply for hardship relief while I look for a second job?', 859020, 34, 1),
  sample(103, 'Installment options', 'Can you put me on a payment plan for 6 months? I can start next Friday.', 375000, 21),
  sample(104, 'Payment posted twice', 'I want to dispute a duplicate payment. Both withdrawals cleared on Friday.', 124090, 0),
  sample(105, 'Closing my loan', 'What is my payoff amount today? I would like to close the loan.', 98632, 0),
  sample(106, 'Repeated collection calls', 'Please log a formal complaint. I keep getting calls after confirming my payment.', 422100, 19),
  sample(107, 'Another late fee', 'Could you waive the $60 late fee? I received help last month too.', 156080, 12, 1, 28),
  sample(108, 'Income documentation', 'What documents should I provide to verify my new income?', 634500, 5),
  sample(109, 'Longer repayment period', 'Could I get a payment plan for 18 months?', 1000000, 45, 2),
  sample(110, 'Temporary relief', 'I need hardship relief after losing my job.', 712300, 95)
];
