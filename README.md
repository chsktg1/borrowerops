# borrowerops

A local loan-servicing workbench for synthetic cases. The proposer recommends an action, policy determines whether it can proceed, and an operator must justify every consequential decision. A SQLite event log powers both the queue and the compliance view.

**No live borrower data, model service, credentials, outbound messaging or production integrations.** This is an engineering demonstration, not a set of lending or legal requirements.

## Run locally

Use Node.js 22.16+ and npm. The Node runtime supplies SQLite and HTTP; TypeScript and Node declarations are development dependencies only. Node 22.16 prints an experimental SQLite warning.

```sh
npm ci
npm run build
npm test
npm start
```

Open http://127.0.0.1:3000 once the service is running. The build compiles the browser and server TypeScript. Tests run the compiled files, so rebuild after edits. Use `PORT=4000 npm start` for another port. The default `demo.sqlite` persists across starts. Use `BORROWEROPS_DB=:memory: npm start` for a disposable session or select a new file path for a fresh persistent demo.

## Three-minute walkthrough

1. Open **Approvals**. M-101 requests a $35 waiver, below the $50 cap and 132 days after the previous waiver. Enter a synthetic reason and approve. The receipt shows a simulated balance of $2,425.50. M-102 offers a second review for demonstrating rejection.
2. Open **Inbox** and select M-107. Both the amount and the cooldown fail. There is no override button. M-109 and M-110 demonstrate term and hardship denials after you run the proposer.
3. Run M-103 for a six-month plan. Compare that pending state with M-105 (simulated quote), M-106 (complaint escalation), M-104 (run to refer a dispute) and M-108 (run to request documents).
4. Select M-101 and open **Compliance**. Expand events to see original inputs, rationale, numeric evidence, operator reason and receipt. Export JSON for that loan. Sequence numbers are global, so gaps in one loan's history are normal.

A fresh server seeds ten messages and processes five through the same workflow used by the API. It never seeds human approvals. The console filters locally and refreshes on navigation or after writes. Use Refresh to see changes from another tab.

## Architecture

```text
Browser console / curl
  -> Node HTTP routes (src/http.ts)
  -> Ledger (src/ledger.ts)  <->  SQLite events
       |-> Proposer.propose(message with account snapshot)
       |-> decide(message, proposed action)
       |-> allowed: execute | denied: close | needs-human: wait
       |-> review: reject and close, or approve and recheck before execution
```

- **Domain:** `src/domain.ts` models action and event variants as discriminated unions. Monetary values are integer cents. Each fixture represents one immutable account snapshot and one message.
- **Proposer:** `src/proposer.ts` matches phrases, extracts explicit amounts or months, and uses account context. Missing terms fall back to a document request. Confidence values are heuristic labels, not calibrated probabilities; policy never reads them. There is no LLM. A replacement implements `Proposer` and can be injected into `Ledger`. For a remote model, move inference outside the synchronous SQLite transaction, validate its structured output at runtime, retain model and prompt versions, then commit only against the same account revision. Never give the model a write tool.
- **Policy:** `src/policy.ts` is pure. Rules report stable identifiers, pass/block/review results and evidence. All applicable blocks are retained. A block wins over review; approval cannot rescue a denial. Policy version and evidence are stored, not reconstructed for display.
- **Execution:** a simulated effect is the durable receipt, not a second account database or a real send. The original snapshot stays unchanged. Before writing, the service reloads the case and re-evaluates policy. A changed result fails closed and rolls back the review. The demo has no migration or re-proposal flow for stale cases.
- **Audit:** `BEGIN IMMEDIATE` serializes writes. Proposal, policy and automatic execution or denial commit together. A human decision and its receipt or closure also commit together. SQLite triggers reject updates and deletes; unique indexes enforce one event per stage per message and one executed receipt per action key. Projections come from ordered events. This protects against ordinary application mistakes, not an administrator who controls the file.

## Demo policy (demo-1)

| Request | Deterministic test | If eligible |
| --- | --- | --- |
| Fee waiver | 1–5,000 cents, no more than balance; first waiver or at least 90 days since prior waiver | Human review |
| Payment plan | Whole months from 1 through 12 | Human review |
| Hardship | 15 through 90 days past due, inclusive | Human review |
| Complaint | Complaint language takes precedence over all other intents | Automatic internal escalation only |
| Dispute | Dispute language, unless a complaint takes precedence | Automatic investigation referral only |
| Payoff or documents | Informational only, subject to routing guards | Simulated automatic response |

A prior waiver with unknown timing blocks another waiver. Prior plan count is context, not a denial criterion. The policy checks complaint and dispute markers independently of the proposer and blocks incompatible actions. Automatic referrals never resolve a complaint, settle a dispute or change loan terms. Unknown action types are blocked.

## HTTP examples

Run against a fresh session, independently of the walkthrough. POSTs require JSON. The server chooses the immutable action key (`messageId:v1`) and action parameters; clients cannot submit a replacement amount, policy or approval status.

```sh
base=http://127.0.0.1:3000/api
curl "$base/inbox"
curl "$base/inbox/M-103"
curl "$base/policy"
curl -H 'Content-Type: application/json' -d '{}' "$base/inbox/M-103/propose"

curl -H 'Content-Type: application/json' \
  -d '{"key":"M-103:v1","operator":"demo-1","reason":"Verified the requested six-month term"}' \
  "$base/inbox/M-103/approve"

curl -H 'Content-Type: application/json' \
  -d '{"key":"M-102:v1","operator":"demo-2","reason":"Synthetic income documents incomplete"}' \
  "$base/inbox/M-102/reject"

curl "$base/audit?accountId=LN-81103"
curl -o plan-audit.json "$base/audit?accountId=LN-81103&download"
```

Inbox responses include status, account snapshot, key and any proposal, decision, review and receipt. Filter `status === 'pending'` for the approval queue. Audit returns an ordered JSON array. Repeating propose returns current state. Repeating the same verdict, trimmed operator and reason with the same key returns the existing result. Wrong keys, changed reviews and invalid transitions return 409. Missing reasons or operators return 400; unknown messages return 404. There is no standalone execution endpoint.

## Interview discussion

- **Why not let confidence authorize actions?** A confidently wrong extraction can violate a limit. The policy input excludes confidence, and even an eligible financial change requires human review. Each limit is checked at and beyond its boundary, and complaint language outranks every other intent.
- **What happens on a retry?** Concurrent approvals carrying the same action key converge on a single receipt, reopening the database replays identical state, and SQLite triggers reject edits or deletes against the event log, so the order of evidence behind each financial effect stays intact. For real side effects, add a transactional outbox, downstream idempotency keys and reconciliation rather than claiming exactly-once network delivery.
- **What would you measure?** Track missed complaint escalations, incorrect automatic routes, extraction errors, operator overrides and time to resolution on separately labeled cases. The fixtures do not establish accuracy.
- **What is deliberately missing?** No real telephony, CRM, payment rail, interest accrual, document delivery, authenticated identity, role separation or regulatory validation. Payoff equals the synthetic balance. The operator ID is self-reported. Keyword matching misses paraphrases and negation. This loopback-only demo is not hardened for real data. Production would require identity controls, data minimization, retention policy, independent audit storage, legal review and fresh account state at execution.

