import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SpendGuard } from "../src/guard.js";
import { createPolicy } from "../src/policy.js";

const PAYEE = "GPAYEEXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";
const fakeWallet = { publicKey: () => "GAGENTWALLETXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX" };

function makeGuard() {
  const dir = mkdtempSync(join(tmpdir(), "spendguard-test-"));
  let counter = 0;
  return new SpendGuard({
    wallet: fakeWallet,
    policy: createPolicy({ whitelist: [PAYEE] }),
    auditPath: join(dir, "audit.jsonl"),
    executor: async () => `fakehash${++counter}`,
  });
}

test("approved payment executes and is audited with a verifiable hash chain", async () => {
  const guard = makeGuard();
  const r = await guard.requestPayment({ to: PAYEE, amountXlm: "2", purpose: "api" });
  assert.equal(r.status, "executed");
  assert.equal(guard.spentTodayXlm(), "2");
  assert.equal(guard.audit.verifyChain().ok, true);
});

test("identical repeat payment is held for a human instead of double-paying", async () => {
  const guard = makeGuard();
  await guard.requestPayment({ to: PAYEE, amountXlm: "2", purpose: "api" });
  const again = await guard.requestPayment({ to: PAYEE, amountXlm: "2", purpose: "api" });
  assert.equal(again.status, "pending_approval");
  assert.match(again.reasons[0], /duplicate/);
  const approved = await guard.approve(again.id);
  assert.equal(approved.status, "executed");
  assert.equal(guard.spentTodayXlm(), "4");
});

test("human can reject a held payment and nothing is spent", async () => {
  const guard = makeGuard();
  const held = await guard.requestPayment({ to: PAYEE, amountXlm: "7", purpose: "big" });
  assert.equal(held.status, "pending_approval");
  assert.equal(guard.reject(held.id).status, "rejected");
  assert.equal(guard.spentTodayXlm(), "0");
});

test("freezing after a request is held blocks approval-time execution", async () => {
  const guard = makeGuard();
  const held = await guard.requestPayment({ to: PAYEE, amountXlm: "7", purpose: "big" });
  guard.setFrozen(true);
  const r = await guard.approve(held.id);
  assert.equal(r.status, "denied");
  assert.equal(guard.spentTodayXlm(), "0");
});

test("tampering with a past audit entry breaks chain verification", async () => {
  const guard = makeGuard();
  await guard.requestPayment({ to: PAYEE, amountXlm: "2", purpose: "api" });
  await guard.requestPayment({ to: PAYEE, amountXlm: "3", purpose: "api2" });
  guard.audit.entries[0].amountXlm = "999";
  assert.equal(guard.audit.verifyChain().ok, false);
});
