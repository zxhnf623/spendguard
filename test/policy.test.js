import { test } from "node:test";
import assert from "node:assert/strict";
import { createPolicy, evaluate, xlmToStroops, stroopsToXlm } from "../src/policy.js";

const ALICE = "GALICEWHITELISTEDXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";
const MALLORY = "GMALLORYNOTLISTEDXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX";
const policy = createPolicy({
  perTxLimitXlm: "20",
  dailyBudgetXlm: "100",
  approvalThresholdXlm: "5",
  whitelist: [ALICE],
});
const fresh = { spentTodayStroops: 0n };

test("small whitelisted payment is auto-approved", () => {
  const r = evaluate(policy, fresh, { to: ALICE, amountXlm: "2" });
  assert.equal(r.decision, "approved");
});

test("exactly at approval threshold is auto-approved, one stroop over needs a human", () => {
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "5" }).decision, "approved");
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "5.0000001" }).decision, "needs_approval");
});

test("exactly at per-transaction limit passes policy, over is denied", () => {
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "20" }).decision, "needs_approval");
  const r = evaluate(policy, fresh, { to: ALICE, amountXlm: "20.0000001" });
  assert.equal(r.decision, "denied");
  assert.match(r.reasons[0], /per-transaction limit/);
});

test("daily budget: exactly filling it is allowed, exceeding is denied", () => {
  const spent = { spentTodayStroops: xlmToStroops("98") };
  assert.equal(evaluate(policy, spent, { to: ALICE, amountXlm: "2" }).decision, "approved");
  const r = evaluate(policy, spent, { to: ALICE, amountXlm: "2.0000001" });
  assert.equal(r.decision, "denied");
  assert.match(r.reasons[0], /daily budget/);
});

test("non-whitelisted destination is denied even for tiny amounts", () => {
  const r = evaluate(policy, fresh, { to: MALLORY, amountXlm: "0.1" });
  assert.equal(r.decision, "denied");
  assert.match(r.reasons[0], /whitelist/);
});

test("empty whitelist means any destination may be paid", () => {
  const open = createPolicy({ whitelist: [] });
  assert.equal(evaluate(open, fresh, { to: MALLORY, amountXlm: "1" }).decision, "approved");
});

test("frozen wallet denies everything, including whitelisted small payments", () => {
  const frozen = createPolicy({ ...policy, frozen: true });
  const r = evaluate(frozen, fresh, { to: ALICE, amountXlm: "1" });
  assert.equal(r.decision, "denied");
  assert.match(r.reasons[0], /frozen/);
});

test("zero, negative and junk amounts are denied", () => {
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "0" }).decision, "denied");
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "-1" }).decision, "denied");
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "abc" }).decision, "denied");
  assert.equal(evaluate(policy, fresh, { to: ALICE, amountXlm: "1.12345678" }).decision, "denied");
});

test("stroop conversion round-trips exactly", () => {
  for (const v of ["0.0000001", "1", "2.5", "123456.7654321"]) {
    assert.equal(stroopsToXlm(xlmToStroops(v)), v);
  }
});
