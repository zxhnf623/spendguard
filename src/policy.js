// SpendGuard policy engine — pure functions, no I/O, fully unit-tested.
// All amounts are handled in stroops (1 XLM = 10^7 stroops) as BigInt
// to avoid floating-point money bugs.

export const STROOPS_PER_XLM = 10_000_000n;

/** Parse an XLM decimal string like "2.5" into stroops (BigInt). Throws on junk. */
export function xlmToStroops(value) {
  const s = String(value).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) throw new Error(`invalid XLM amount: ${value}`);
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0"));
}

/** Format stroops (BigInt) back to a trimmed XLM decimal string. */
export function stroopsToXlm(stroops) {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const frac = String(abs % STROOPS_PER_XLM).padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/**
 * A policy is plain data:
 * {
 *   perTxLimitXlm: "20",        // hard cap per payment
 *   dailyBudgetXlm: "100",      // hard cap per UTC day
 *   approvalThresholdXlm: "5",  // above this, a human must approve
 *   whitelist: ["G..."],        // if non-empty, only these destinations
 *   frozen: false               // emergency kill switch
 * }
 */
export function createPolicy(overrides = {}) {
  return {
    perTxLimitXlm: "20",
    dailyBudgetXlm: "100",
    approvalThresholdXlm: "5",
    whitelist: [],
    frozen: false,
    ...overrides,
  };
}

/**
 * Evaluate one payment request.
 * request: { to: string, amountXlm: string }
 * state:   { spentTodayStroops: BigInt }
 * Returns { decision: "approved" | "needs_approval" | "denied", reasons: string[] }
 * Boundary rule: exactly at a limit is allowed; one stroop over is not.
 */
export function evaluate(policy, state, request) {
  const reasons = [];
  let amount;
  try {
    amount = xlmToStroops(request.amountXlm);
  } catch {
    return { decision: "denied", reasons: [`invalid amount: ${request.amountXlm}`] };
  }
  if (amount <= 0n) return { decision: "denied", reasons: ["amount must be positive"] };
  if (!request.to || typeof request.to !== "string") {
    return { decision: "denied", reasons: ["missing destination"] };
  }
  if (policy.frozen) {
    return { decision: "denied", reasons: ["wallet is frozen by emergency kill switch"] };
  }
  if (policy.whitelist.length > 0 && !policy.whitelist.includes(request.to)) {
    return { decision: "denied", reasons: [`destination ${request.to} is not on the whitelist`] };
  }
  const perTx = xlmToStroops(policy.perTxLimitXlm);
  if (amount > perTx) {
    return {
      decision: "denied",
      reasons: [`${request.amountXlm} XLM exceeds per-transaction limit ${policy.perTxLimitXlm} XLM`],
    };
  }
  const daily = xlmToStroops(policy.dailyBudgetXlm);
  if (state.spentTodayStroops + amount > daily) {
    return {
      decision: "denied",
      reasons: [
        `daily budget exceeded: spent ${stroopsToXlm(state.spentTodayStroops)} + ${request.amountXlm} > ${policy.dailyBudgetXlm} XLM`,
      ],
    };
  }
  const threshold = xlmToStroops(policy.approvalThresholdXlm);
  if (amount > threshold) {
    reasons.push(
      `${request.amountXlm} XLM is above the human-approval threshold ${policy.approvalThresholdXlm} XLM`
    );
    return { decision: "needs_approval", reasons };
  }
  reasons.push("within per-transaction limit, daily budget and whitelist");
  return { decision: "approved", reasons };
}
