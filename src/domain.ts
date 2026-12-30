export type Account = {
  id: string; balanceCents: number; daysPastDue: number;
  priorPlans: number; priorWaivers: number; daysSinceWaiver: number | null;
};
export type Message = { id: string; subject: string; body: string; account: Account };
export type Action =
  | { type: 'waiver'; cents: number }
  | { type: 'plan'; months: number }
  | { type: 'hardship' | 'complaint' | 'dispute' | 'payoff' | 'documents' };
export type Proposal = { action: Action; rationale: string; confidence: number };
export type Rule = { id: string; result: 'pass' | 'block' | 'review'; evidence: string };
export type Decision = {
  version: string; outcome: 'allowed' | 'denied' | 'needs-human'; rules: Rule[];
};
export type Review = { verdict: 'approve' | 'reject'; operator: string; reason: string };
export type Receipt = { key: string; effect: string };
export type Payload =
  | { kind: 'message'; data: Message }
  | { kind: 'proposal'; data: Proposal }
  | { kind: 'policy'; data: Decision }
  | { kind: 'human'; data: Review }
  | { kind: 'executed'; data: Receipt }
  | { kind: 'closed'; data: { reason: string } };
export type Entry = Payload & { seq: number; messageId: string; accountId: string; at: string };
export type Case = Message & {
  key: string; proposal?: Proposal; decision?: Decision; review?: Review; receipt?: Receipt;
  status: 'new' | 'pending' | 'denied' | 'rejected' | 'executed';
};
