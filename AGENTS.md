# AGENTS.md — instructions for judges and coding agents

SpendGuard: budget guardrails for Stellar AI agents. Policy decides,
Stellar executes, every decision is hash-chain audited.

## Verify it yourself (fastest path)

```bash
npm install
npm test          # 14 unit tests, no network needed
npm run demo      # end-to-end on Stellar testnet, prints real tx hashes
npm start         # dashboard at http://localhost:4173
```

- `npm run demo` creates testnet keypairs on first run (secrets in `./.env`,
  mode 600, gitignored), funds them via Friendbot, then runs: auto-approved
  payment, whitelist denial, human-approval hold + approve + pay,
  per-transaction-limit denial. Each executed payment prints its hash,
  explorer link and Horizon verification (ledger + successful flag).
- Re-running the demo within 10 minutes holds the first payment as a
  possible duplicate — that is intended behavior. Delete `data/` for a
  clean slate.
- Dashboard: simulate agent requests (whitelisted / stranger / custom),
  approve or reject held payments, freeze/unfreeze the wallet, watch the
  audit log. State refreshes every 5 seconds.

## Where things live

- `src/policy.js` — pure policy engine (per-tx limit, daily budget,
  whitelist, approval threshold, freeze). BigInt stroops, boundary-exact.
- `src/guard.js` — `requestPayment` / `approve` / `reject` / `setFrozen`.
- `src/stellar.js` — official `@stellar/stellar-sdk`, Friendbot, payments
  with double-pay-safe submit retries, Horizon REST verification.
- `src/audit.js` — append-only hash-chained JSONL audit log.
- `test/policy.test.js`, `test/guard.test.js` — the test suite.

## Rules for agents modifying this repo

- Never commit `.env` or anything under `data/`; never print secret keys.
- Policy decisions must stay pure and unit-tested; add a test for any new
  rule, including its exact boundary.
- Denied payments must never reach the chain; executed payments must always
  be audited with their transaction hash.
- Testnet only unless a human explicitly configures mainnet.
