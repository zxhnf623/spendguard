# SpendGuard — budget guardrails for Stellar AI agents

**Agents can pay now. SpendGuard makes sure they can't pay *wrong*.**

## Demo (80 seconds, real testnet payments)

[![SpendGuard dashboard — 7 XLM held for human approval](docs/screenshots/02-pending-approval.png)](docs/demo.mp4)

**[▶ Watch the demo video](docs/demo.mp4)** (English narration + captions) —
recorded live against the dashboard on Stellar testnet: a 2 XLM payment auto-approved and paid
([tx `d438a2ef…645a34`](https://stellar.expert/explorer/testnet/tx/d438a2ef1601a768a768af774a08a1046714126353c1b74bfc72ee0579645a34)),
a 7 XLM payment held for a human, approved, re-checked and paid
([tx `0dc0a904…c6a90d2`](https://stellar.expert/explorer/testnet/tx/0dc0a90434a1f4bb8be604bebe0c82019bd85d47d5ad0b16c448bb057c6a90d2)),
a stranger payee and a 50 XLM over-limit payment denied, an identical repeat
held as a possible duplicate, and the emergency freeze stopping everything —
each decision in the hash-chained audit log.

| Dashboard & policy | Held for human approval |
|---|---|
| ![Dashboard with policy limits](docs/screenshots/01-dashboard.png) | ![7 XLM pending human approval](docs/screenshots/02-pending-approval.png) |
| **Human approved & paid** | **Denied / duplicate held** |
| ![Human-approved payment executed](docs/screenshots/03-human-approved.png) | ![Stranger and over-limit denied, duplicate held](docs/screenshots/04-denied-and-duplicate.png) |
| **Emergency freeze & audit log** | |
| ![Frozen wallet and audit log](docs/screenshots/05-frozen-audit-log.png) | |

Stellar shipped agent payments (x402 / MPP) in 2026, so an AI agent can hold a
wallet and pay for APIs, data and services by itself. But nobody sane hands an
agent an unrestricted wallet: one prompt injection, one retry loop, one
hallucinated invoice and the money is gone.

SpendGuard is the policy layer between the agent and its Stellar wallet:

- **Per-transaction limit** — no single payment above a hard cap.
- **Daily budget** — total outflow per UTC day is capped, computed from the
  audit log of actually-executed payments.
- **Payee whitelist** — the agent can only pay addresses you approved.
- **Human-approval threshold** — bigger payments are held in a queue until a
  human clicks approve (policy is re-checked at approval time).
- **Duplicate guard** — an identical payment executed minutes ago is held for
  human confirmation instead of double-paying (the classic agent retry loop).
- **Emergency freeze** — one click stops all payments, including held ones.
- **Hash-chained audit log** — every decision (approved, denied, held,
  executed, with transaction hash) is appended to a tamper-evident log.

Approved payments are **real Stellar transactions** submitted through the
official `@stellar/stellar-sdk`. Denied payments never touch the chain, and
the agent always gets a machine-readable reason it can react to.

## Who it is for

- Teams giving AI agents a Stellar wallet for x402/MPP-style purchases.
- Anyone who wants agent autonomy with a budget, an allowlist and an audit
  trail — instead of either "no wallet" or "unlimited wallet".

## How to run

Requires Node.js 20+. One command for the full end-to-end demo
(creates and Friendbot-funds testnet accounts on first run, sets a policy,
then runs auto-approved, denied, duplicate-held and human-approved payments):

```bash
npm install && npm run demo
```

Dashboard (budget, policy, pending approvals with approve/reject buttons,
freeze switch, audit log with explorer links):

```bash
npm start        # http://localhost:4173
```

Tests (policy boundaries, duplicate guard, freeze, audit hash chain):

```bash
npm test         # 14 tests, node:test, no network needed
```

No environment variables are required. On first run the demo creates
testnet keypairs and stores the secrets in `./.env` (mode 600, gitignored).
Delete `.env` and `data/` to start completely fresh. Optional overrides:
`HORIZON_URL`, `FRIENDBOT_URL`, `PORT`.

## Verified on Stellar testnet

Agent wallet: `GBAFI4NTNLLVZM257XJD3JZJSGKM4EETCGS6F6XEGOHZQAKYQBV6MSYM`
Whitelisted demo payee: `GDXEFCEKBQZZQ7BQA4EQXLTOTZ66JJ7DH6HPHLSAEIVEH6VUBOFXX46N`

| Scenario | Result | Transaction |
|---|---|---|
| 2 XLM to whitelisted payee (demo recording, 2026-12-25) | auto-approved by policy, paid | [`d438a2ef…5a34`](https://stellar.expert/explorer/testnet/tx/d438a2ef1601a768a768af774a08a1046714126353c1b74bfc72ee0579645a34) |
| 7 XLM to whitelisted payee (demo recording, 2026-12-25) | held → human approved → paid | [`0dc0a904…90d2`](https://stellar.expert/explorer/testnet/tx/0dc0a90434a1f4bb8be604bebe0c82019bd85d47d5ad0b16c448bb057c6a90d2) |
| 2 XLM to whitelisted payee (under threshold) | auto-approved by policy, paid | [`881c1eab…e1b7`](https://stellar.expert/explorer/testnet/tx/881c1eaba5d8ce886cc2479a5527dba6c8450d77402307809e4cede5a332e1b7) (ledger 6421406) |
| 7 XLM to whitelisted payee (above 5 XLM threshold) | held → human approved → paid | [`4afd98ab…b1dc`](https://stellar.expert/explorer/testnet/tx/4afd98ab79fde2447a2690e58afd2b733ce2778a53d6c4dfc53f0850ded6b1dc) (ledger 6421407) |
| 1 XLM to non-whitelisted address | denied, no transaction | — |
| 50 XLM (over 20 XLM per-tx limit) | denied, no transaction | — |
| Repeat of the identical 2 XLM payment minutes later | held as possible duplicate | — |

Note: re-running `npm run demo` within 10 minutes will show the 2 XLM
payment being held by the duplicate guard — that is the guard working.
Wait 10 minutes or delete `data/audit.jsonl` for a clean run.

## Architecture

```
AI agent ──requestPayment(to, amount, purpose)──▶ SpendGuard
                                                    │
                              policy engine (pure, unit-tested, stroop-exact)
                              ├─ denied ───────────▶ reason returned, audited
                              ├─ needs approval ───▶ human queue (dashboard)
                              └─ approved ─────────▶ Stellar SDK payment
                                                    │
                              hash-chained audit log (JSONL) ◀── every decision
```

- `src/policy.js` — pure policy engine. Amounts are BigInt stroops, so
  "exactly at the limit" vs "one stroop over" is exact, never float-fuzzy.
- `src/guard.js` — orchestration: evaluate → hold/deny/execute, duplicate
  guard, approval re-check, freeze.
- `src/stellar.js` — official SDK integration: Friendbot funding, payments
  with safe submit retries (same signed envelope, hash-checked before
  retrying, so a network hiccup can never double-pay), Horizon verification.
- `src/audit.js` — append-only, hash-chained audit log; daily spend is
  derived from executed entries only.
- `src/server.js` + `public/index.html` — zero-build dashboard (node:http).
- `scripts/demo.js` — the one-command end-to-end proof.
- `test/` — 14 tests covering limit boundaries, whitelist, freeze, daily
  budget, duplicate holding, approval-time re-check and chain tampering.

## Honest status

Working today: everything above, on **testnet**, with native XLM payments.
Not done yet (roadmap, not mocked): mainnet configuration, non-native assets
(USDC etc.), Soroban smart-account policy enforcement (today the policy runs
in the agent's process — a compromised process could bypass it; moving the
rules into a smart account is the production path), multi-approver quorums,
and x402/MPP protocol adapters (the `requestPayment` API is the seam they
plug into).

## License

MIT
