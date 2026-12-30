import { DatabaseSync } from 'node:sqlite';
import type { Case, Entry, Payload, Message, Review, Action } from './domain.js';
import { samples } from './seed.js';
import { decide } from './policy.js';
import { heuristic, type Proposer } from './proposer.js';

export class Problem extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function effect(action: Action, balance: number): string {
  const money = (cents: number) => '$' + (cents / 100).toFixed(2);
  switch (action.type) {
    case 'waiver': return 'Fee waived. New balance: ' + money(balance - action.cents);
    case 'plan': return 'Enrolled in a ' + action.months + '-month plan';
    case 'hardship': return 'Hardship assistance activated';
    case 'payoff': return 'Payoff quote issued: ' + money(balance);
    case 'documents': return 'Supporting documents requested';
    case 'complaint': return 'Escalated to complaints specialist';
    case 'dispute': return 'Referred to payment investigations';
  }
}

export class Ledger {
  private db: DatabaseSync;
  constructor(path: string, private proposer: Proposer = heuristic) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS events(
        seq INTEGER PRIMARY KEY, messageId TEXT NOT NULL, accountId TEXT NOT NULL,
        at TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
        UNIQUE(messageId,kind)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS action_key ON events(json_extract(payload,'$.key'))
        WHERE kind='executed';
      CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON events
        BEGIN SELECT RAISE(ABORT,'append only'); END;
      CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON events
        BEGIN SELECT RAISE(ABORT,'append only'); END;
    `);
    this.atomic(() => {
      for (const m of samples) {
        if (!this.history(m.id).length) this.append(m, { kind: 'message', data: m });
      }
    });
  }

  close() { this.db.close(); }

  private atomic<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = work();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private append(m: Message, event: Payload) {
    this.db.prepare('INSERT INTO events(messageId,accountId,at,kind,payload) VALUES(?,?,?,?,?)')
      .run(m.id, m.account.id, new Date().toISOString(), event.kind, JSON.stringify(event.data));
  }

  history(messageId: string | null = null, accountId: string | null = null): Entry[] {
    return this.db.prepare(`SELECT * FROM events WHERE (? IS NULL OR messageId=?)
      AND (? IS NULL OR accountId=?) ORDER BY seq`).all(messageId, messageId, accountId, accountId)
      .map(({payload, ...row}) => ({ ...row, data: JSON.parse(String(payload)) } as Entry));
  }

  list() {
    return this.db.prepare("SELECT messageId FROM events WHERE kind='message' ORDER BY seq")
      .all().map(row => this.get(String(row.messageId)));
  }

  get(id: string): Case {
    const [first, ...rest] = this.history(id);
    if (first?.kind !== 'message') throw new Problem(404, 'Message not found');
    const c: Case = { ...first.data, key: id + ':v1', status: 'new' };
    for (const event of rest) {
      switch (event.kind) {
        case 'proposal': c.proposal = event.data; break;
        case 'policy': c.decision = event.data; c.status = 'pending'; break;
        case 'human': c.review = event.data; break;
        case 'executed': c.receipt = event.data; c.status = 'executed'; break;
        case 'closed': c.status = c.review ? 'rejected' : 'denied'; break;
      }
    }
    return c;
  }

  propose(id: string) {
    return this.atomic(() => {
      const c = this.get(id);
      if (c.proposal) return c;
      const proposal = this.proposer.propose(structuredClone(c));
      const decision = decide(c, proposal.action);
      this.append(c, { kind: 'proposal', data: proposal });
      this.append(c, { kind: 'policy', data: decision });
      if (decision.outcome === 'denied')
        this.append(c, { kind: 'closed', data: { reason: 'Policy blocked proposal' } });
      if (decision.outcome === 'allowed') this.execute(id);
      return this.get(id);
    });
  }

  review(id: string, key: string, input: Review) {
    return this.atomic(() => {
      const c = this.get(id);
      if (key !== c.key) throw new Problem(409, 'Wrong action key');
      if (typeof input.operator !== 'string' || !input.operator.trim() ||
          typeof input.reason !== 'string' || !input.reason.trim() ||
          !['approve', 'reject'].includes(input.verdict))
        throw new Problem(400, 'Operator, verdict and reason required');
      const review = { operator: input.operator.trim(), reason: input.reason.trim(), verdict: input.verdict };
      if (c.review && JSON.stringify(c.review) === JSON.stringify(review)) return c;
      if (c.status !== 'pending' || c.decision?.outcome !== 'needs-human' || c.review)
        throw new Problem(409, 'Not awaiting review');
      this.append(c, { kind: 'human', data: review });
      if (review.verdict === 'approve') this.execute(id);
      else this.append(c, { kind: 'closed', data: { reason: review.reason } });
      return this.get(id);
    });
  }

  // Only reachable in a write transaction. The receipt itself is the simulated effect.
  private execute(id: string) {
    const c = this.get(id);
    if (c.receipt) return;
    if (!c.proposal || !c.decision || c.status !== 'pending' ||
        JSON.stringify(decide(c, c.proposal.action)) !== JSON.stringify(c.decision) ||
        c.decision.outcome === 'denied' ||
        (c.decision.outcome === 'needs-human' && c.review?.verdict !== 'approve'))
      throw new Problem(409, 'Missing approval or stale policy');
    this.append(c, { kind: 'executed', data: {
      key: c.key, effect: effect(c.proposal.action, c.account.balanceCents)
    } });
  }
}
