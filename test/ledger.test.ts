import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import { app } from '../src/http.js';
import type { Case, Entry } from '../src/domain.js';

const approval = { verdict: 'approve', operator: 'operator-1', reason: 'Reviewed synthetic file' } as const;

test('every financial effect has an ordered policy and human record', t => {
  const db = new Ledger(':memory:');
  t.after(() => db.close());
  for (const c of db.list()) {
    const proposed = db.propose(c.id);
    if (['M-101', 'M-102', 'M-103'].includes(c.id)) {
      assert.equal(proposed.status, 'pending');
      assert.equal(proposed.receipt, undefined);
      assert.equal(db.review(c.id, c.key, approval).status, 'executed');
    }
  }
  const effects = db.list().filter(c => c.receipt);
  assert.equal(effects.length, 7);
  for (const c of effects) {
    const log = db.history(c.id);
    const financial = ['waiver', 'plan', 'hardship'].includes(c.proposal!.action.type);
    assert.deepEqual(log.map(e => e.kind), financial ?
      ['message', 'proposal', 'policy', 'human', 'executed'] :
      ['message', 'proposal', 'policy', 'executed']);
    assert.equal(c.decision!.outcome, financial ? 'needs-human' : 'allowed');
    assert.ok(c.decision!.rules.length);
    if (financial) assert.deepEqual(c.review, approval);
    assert.equal(c.receipt!.key, c.key);
  }
  assert.match(db.get('M-106').receipt!.effect, /Escalated/);
  assert.match(db.get('M-104').receipt!.effect, /investigations/);
  assert.match(db.get('M-105').receipt!.effect, /986\.32/);
  assert.match(db.get('M-108').receipt!.effect, /documents/);
});

test('denial, missing reason, incorrect key and conflicting review cannot execute', t => {
  const db = new Ledger(':memory:');
  t.after(() => db.close());
  for (const id of ['M-107', 'M-109', 'M-110']) {
    const c = db.propose(id);
    assert.equal(c.status, 'denied');
    assert.throws(() => db.review(id, c.key, approval));
    assert.equal(db.history(id).at(-1)?.kind, 'closed');
  }
  assert.throws(() => db.review('M-101', 'M-101:v1', approval));
  const c = db.propose('M-101');
  assert.throws(() => db.review(c.id, 'other', approval));
  assert.throws(() => db.review(c.id, c.key, { ...approval, reason: ' ' }));
  assert.equal(db.history(c.id).length, 3);
  const reject = { ...approval, verdict: 'reject' } as const;
  assert.equal(db.review(c.id, c.key, reject).status, 'rejected');
  assert.equal(db.review(c.id, c.key, reject).status, 'rejected');
  assert.throws(() => db.review(c.id, c.key, approval));
  assert.equal(db.get(c.id).receipt, undefined);
});

test('append-only triggers, durable replay and unique action key after restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'borrowerops-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.sqlite');
  const first = new Ledger(file);
  const safe = first.propose('M-105');
  const c = first.propose('M-102');
  const result = first.review(c.id, c.key, approval);
  first.close();
  const raw = new DatabaseSync(file);
  assert.throws(() => raw.exec('DELETE FROM events'), /append only/);
  assert.throws(() => raw.exec("UPDATE events SET kind='x'"), /append only/);
  assert.throws(() => raw.exec(`INSERT INTO events(messageId,accountId,at,kind,payload)
    SELECT 'other',accountId,at,kind,payload FROM events WHERE kind='executed' LIMIT 1`), /UNIQUE/);
  raw.close();
  const reopened = new Ledger(file);
  assert.deepEqual(reopened.propose(safe.id), safe);
  assert.deepEqual(reopened.review(c.id, c.key, approval), result);
  assert.equal(reopened.history().filter(e => e.kind === 'executed').length, 2);
  reopened.close();
});

test('HTTP contract: concurrent approvals, account isolation, JSON export and errors', async t => {
  const db = new Ledger(':memory:');
  const server = app(db).listen(0, '127.0.0.1');
  t.after(() => { server.close(); db.close(); });
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const get = (path: string, body?: object) => fetch('http://127.0.0.1:' + addr.port + path,
    body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  for (const path of ['/', '/style.css', '/console.js', '/api/policy', '/api/inbox', '/api/inbox/M-103'])
    assert.equal((await get(path)).status, 200);
  const base = '/api/inbox/M-103/';
  const c = await (await get(base + 'propose', {})).json() as Case;
  const body = { ...approval, key: c.key };
  assert.equal((await get(base + 'approve', { ...body, reason: '' })).status, 400);
  const replies = await Promise.all(Array.from({ length: 8 }, () => get(base + 'approve', body)));
  for (const reply of replies) assert.equal(reply.status, 200);
  assert.equal((await get(base + 'reject', body)).status, 409);
  const audit = await get('/api/audit?accountId=' + c.account.id + '&download');
  assert.match(audit.headers.get('content-disposition')!, /attachment/);
  const events = await audit.json() as Entry[];
  assert.equal(events.length, 5);
  assert.ok(events.every(e => e.accountId === c.account.id));
  assert.equal(events.filter(e => e.kind === 'executed').length, 1);
  assert.equal((await get('/api/audit')).status, 400);
  assert.equal((await get('/api/inbox/M-999')).status, 404);
});
