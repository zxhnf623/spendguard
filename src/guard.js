// SpendGuard core: an AI agent asks to pay; policy decides; Stellar executes.
import { randomUUID } from "node:crypto";
import { createPolicy, evaluate, stroopsToXlm } from "./policy.js";
import { AuditLog } from "./audit.js";
import { sendPayment, EXPLORER_TX } from "./stellar.js";

export class SpendGuard {
  constructor({ wallet, policy = createPolicy(), auditPath = "data/audit.jsonl", executor = null }) {
    this.wallet = wallet; // StellarSdk.Keypair (secret never leaves this process)
    this.policy = policy;
    this.audit = new AuditLog(auditPath);
    this.pending = new Map(); // id -> request awaiting a human
    // Injectable for tests; defaults to real Stellar testnet payments.
    this.executor = executor || ((to, amountXlm, purpose) => sendPayment(this.wallet, to, amountXlm, purpose));
  }

  get publicKey() {
    return this.wallet.publicKey();
  }

  spentTodayXlm() {
    return stroopsToXlm(this.audit.spentTodayStroops());
  }

  /**
   * The agent-facing API. Returns one of:
   *  { status: "executed", txHash, explorerUrl, reasons }
   *  { status: "pending_approval", id, reasons }
   *  { status: "denied", reasons }
   */
  async requestPayment({ to, amountXlm, purpose = "" }) {
    const verdict = evaluate(
      this.policy,
      { spentTodayStroops: this.audit.spentTodayStroops() },
      { to, amountXlm }
    );
    if (verdict.decision === "denied") {
      this.audit.record({ event: "denied", to, amountXlm, purpose, reasons: verdict.reasons });
      return { status: "denied", reasons: verdict.reasons };
    }
    // Duplicate guard: an identical payment executed minutes ago is the
    // classic agent retry-loop accident. Hold it for a human instead of
    // paying twice, even if policy would auto-approve it.
    const duplicate = this.audit.findRecentDuplicate({ to, amountXlm, purpose });
    if (duplicate && verdict.decision === "approved") {
      const id = randomUUID();
      const reasons = [
        `possible duplicate: identical payment executed at ${duplicate.ts} (tx ${duplicate.txHash?.slice(0, 12)}…); held for human confirmation`,
      ];
      this.pending.set(id, { id, to, amountXlm, purpose, requestedAt: new Date().toISOString() });
      this.audit.record({ event: "pending_approval", id, to, amountXlm, purpose, reasons });
      return { status: "pending_approval", id, reasons };
    }
    if (verdict.decision === "needs_approval") {
      const id = randomUUID();
      this.pending.set(id, { id, to, amountXlm, purpose, requestedAt: new Date().toISOString() });
      this.audit.record({ event: "pending_approval", id, to, amountXlm, purpose, reasons: verdict.reasons });
      return { status: "pending_approval", id, reasons: verdict.reasons };
    }
    return this.#execute({ to, amountXlm, purpose, approvedBy: "policy" });
  }

  /** Human approves a pending request. Policy is re-checked before paying. */
  async approve(id) {
    const req = this.pending.get(id);
    if (!req) return { status: "error", reasons: ["unknown or already-resolved request id"] };
    const verdict = evaluate(
      { ...this.policy, approvalThresholdXlm: this.policy.perTxLimitXlm },
      { spentTodayStroops: this.audit.spentTodayStroops() },
      req
    );
    this.pending.delete(id);
    if (verdict.decision === "denied") {
      this.audit.record({ event: "denied", id, ...req, reasons: verdict.reasons, note: "denied on re-check at approval time" });
      return { status: "denied", reasons: verdict.reasons };
    }
    this.audit.record({ event: "human_approved", id, to: req.to, amountXlm: req.amountXlm });
    return this.#execute({ ...req, approvedBy: "human" });
  }

  reject(id) {
    const req = this.pending.get(id);
    if (!req) return { status: "error", reasons: ["unknown or already-resolved request id"] };
    this.pending.delete(id);
    this.audit.record({ event: "human_rejected", id, to: req.to, amountXlm: req.amountXlm, purpose: req.purpose });
    return { status: "rejected", reasons: ["rejected by human approver"] };
  }

  setFrozen(frozen) {
    this.policy.frozen = Boolean(frozen);
    this.audit.record({ event: frozen ? "frozen" : "unfrozen" });
    return this.policy.frozen;
  }

  updatePolicy(patch) {
    this.policy = createPolicy({ ...this.policy, ...patch });
    this.audit.record({ event: "policy_updated", policy: this.policy });
    return this.policy;
  }

  async #execute({ to, amountXlm, purpose, approvedBy }) {
    try {
      const txHash = await this.executor(to, amountXlm, purpose || "SpendGuard payment");
      this.audit.record({ event: "executed", to, amountXlm, purpose, approvedBy, txHash });
      return { status: "executed", txHash, explorerUrl: EXPLORER_TX(txHash), approvedBy };
    } catch (err) {
      const detail = err?.response?.data?.extras?.result_codes
        ? JSON.stringify(err.response.data.extras.result_codes)
        : String(err.message || err);
      this.audit.record({ event: "execution_failed", to, amountXlm, purpose, approvedBy, error: detail });
      return { status: "execution_failed", reasons: [detail] };
    }
  }

  state() {
    return {
      wallet: this.publicKey,
      policy: this.policy,
      spentTodayXlm: this.spentTodayXlm(),
      pending: [...this.pending.values()],
      auditChain: this.audit.verifyChain(),
      audit: this.audit.recent(50),
    };
  }
}
