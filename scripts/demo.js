// One-command end-to-end demo on Stellar testnet:
//   npm run demo
// Creates/funds accounts via Friendbot, sets a policy, then runs three
// agent payment requests: auto-approved, denied, and human-approved.
// Approved payments are real testnet transactions; hashes are printed
// and verified against Horizon.
import { ensureAccounts, getBalanceXlm, verifyTx, EXPLORER_TX } from "../src/stellar.js";
import { createPolicy } from "../src/policy.js";
import { SpendGuard } from "../src/guard.js";

const { wallet, recipient } = await ensureAccounts();
const guard = new SpendGuard({
  wallet,
  policy: createPolicy({
    perTxLimitXlm: "20",
    dailyBudgetXlm: "100",
    approvalThresholdXlm: "5",
    whitelist: [recipient.publicKey()],
  }),
});

console.log("Agent wallet:        ", guard.publicKey);
console.log("Whitelisted payee:   ", recipient.publicKey());
console.log("Balance before:      ", await getBalanceXlm(guard.publicKey), "XLM (testnet)");
console.log("Policy: per-tx ≤20 XLM, daily ≤100 XLM, human approval above 5 XLM, whitelist only\n");

async function show(label, result) {
  console.log(`— ${label}: ${result.status}`);
  if (result.reasons) console.log("   ", result.reasons.join("; "));
  if (result.txHash) {
    const v = await verifyTx(result.txHash);
    console.log("    tx:", result.txHash);
    console.log("    explorer:", EXPLORER_TX(result.txHash));
    console.log("    Horizon verification:", v ? `ledger ${v.ledger}, successful=${v.successful}` : "NOT FOUND");
  }
  return result;
}

// 1) Small whitelisted payment → auto-approved by policy, paid on-chain.
await show(
  "Agent pays 2 XLM for API credits (whitelisted, under threshold)",
  await guard.requestPayment({ to: recipient.publicKey(), amountXlm: "2", purpose: "API credits" })
);

// 2) Payment to a stranger → denied by whitelist, no transaction sent.
await show(
  "Agent tries to pay 1 XLM to a non-whitelisted address",
  await guard.requestPayment({ to: "G" + "A".repeat(55), amountXlm: "1", purpose: "unknown payee" })
);

// 3) Larger whitelisted payment → held for a human, then approved and paid.
const pending = await show(
  "Agent requests 7 XLM (above approval threshold)",
  await guard.requestPayment({ to: recipient.publicKey(), amountXlm: "7", purpose: "monthly data subscription" })
);
if (pending.status === "pending_approval") {
  await show("Human approves the 7 XLM request", await guard.approve(pending.id));
}

// 4) Over the per-transaction limit → denied outright.
await show(
  "Agent tries to pay 50 XLM (over per-transaction limit)",
  await guard.requestPayment({ to: recipient.publicKey(), amountXlm: "50", purpose: "too big" })
);

console.log("\nSpent today:", guard.spentTodayXlm(), "XLM");
console.log("Balance after:", await getBalanceXlm(guard.publicKey), "XLM (testnet)");
console.log("\nAudit log (most recent first):");
for (const e of guard.audit.recent(10)) {
  console.log(`  ${e.ts}  ${e.event}${e.amountXlm ? `  ${e.amountXlm} XLM` : ""}${e.txHash ? `  tx=${e.txHash.slice(0, 12)}…` : ""}`);
}
