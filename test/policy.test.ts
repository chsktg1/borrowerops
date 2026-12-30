import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../src/policy.js';
import { samples } from '../src/seed.js';
import { heuristic } from '../src/proposer.js';
import type { Action, Account } from '../src/domain.js';

function evaluate(action: Action, fields: Partial<Account> = {}) {
  return decide({ ...samples[0], account: { ...samples[0].account, ...fields } }, action);
}

for (const cents of [-1, 0, 0.5, 1, 5000, 5001]) {
  test('waiver cents ' + cents, () => {
    const d = evaluate({ type: 'waiver', cents });
    assert.equal(d.outcome, [1, 5000].includes(cents) ? 'needs-human' : 'denied');
    assert.equal(d.rules[2].id, 'WAIVER_BALANCE');
  });
}
for (const months of [0, 1, 1.5, 12, 13]) {
  test('plan months ' + months, () => {
    assert.equal(evaluate({ type: 'plan', months }).outcome,
      [1, 12].includes(months) ? 'needs-human' : 'denied');
  });
}
for (const daysPastDue of [14, 15, 90, 91]) {
  test('hardship DPD ' + daysPastDue, () => {
    assert.equal(evaluate({ type: 'hardship' }, { daysPastDue }).outcome,
      [15, 90].includes(daysPastDue) ? 'needs-human' : 'denied');
  });
}
for (const daysSinceWaiver of [null, 89, 90, 91]) {
  test('cooldown ' + daysSinceWaiver, () => {
    assert.equal(evaluate({ type: 'waiver', cents: 5000 }, { daysSinceWaiver }).outcome,
      daysSinceWaiver === null || daysSinceWaiver === 89 ? 'denied' : 'needs-human');
  });
}
test('first waiver and balance cap', () => {
  const a = { priorWaivers: 0, daysSinceWaiver: null, balanceCents: 1500 };
  assert.equal(evaluate({ type: 'waiver', cents: 1500 }, a).outcome, 'needs-human');
  assert.equal(evaluate({ type: 'waiver', cents: 1501 }, a).outcome, 'denied');
});
test('all failing rules reported, no approval override', () => {
  const m = samples[6];
  const d = decide(m, heuristic.propose(m).action);
  assert.deepEqual(d.rules.filter(r => r.result === 'block').map(r => r.id),
    ['WAIVER_AMOUNT', 'WAIVER_COOLDOWN']);
});
test('complaint beats dispute, payoff and waiver; policy independently blocks wrong route', () => {
  const m = { ...samples[0], body: 'Complaint: dispute payoff and waive $10' };
  assert.equal(heuristic.propose(m).action.type, 'complaint');
  assert.equal(decide(m, { type: 'payoff' }).outcome, 'denied');
  assert.equal(decide(m, { type: 'complaint' }).outcome, 'allowed');
  assert.equal(decide(samples[3], { type: 'documents' }).outcome, 'denied');
});
test('missing amount or term never invents a financial request', () => {
  for (const body of ['Please waive my fee', 'I need a payment plan']) {
    assert.equal(heuristic.propose({ ...samples[0], body }).action.type, 'documents');
  }
});
