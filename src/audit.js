// Append-only audit log: every policy decision is recorded, approved or not.
// Stored as JSON Lines in data/audit.jsonl (gitignored runtime state).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { xlmToStroops } from "./policy.js";

function entryHash(prevHash, entryWithoutHash) {
  return createHash("sha256")
    .update(prevHash + JSON.stringify(entryWithoutHash))
    .digest("hex");
}

export class AuditLog {
  constructor(path) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.entries = [];
    if (existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (line.trim()) {
          try { this.entries.push(JSON.parse(line)); } catch { /* skip torn line */ }
        }
      }
    }
  }

  record(entry) {
    // Hash-chain each entry to the previous one: tampering with or
    // deleting any past decision breaks verification of everything after it.
    const prevHash = this.entries.length ? this.entries[this.entries.length - 1].hash || "genesis" : "genesis";
    const base = { ts: new Date().toISOString(), ...entry, prevHash };
    const full = { ...base, hash: entryHash(prevHash, base) };
    this.entries.push(full);
    appendFileSync(this.path, JSON.stringify(full) + "\n");
    return full;
  }

  /** Recompute the hash chain. Returns { ok, checked, brokenAt? }. */
  verifyChain() {
    let prevHash = "genesis";
    for (let i = 0; i < this.entries.length; i++) {
      const { hash, ...base } = this.entries[i];
      if (!hash) continue; // legacy entry written before chaining existed
      if (base.prevHash !== prevHash || entryHash(prevHash, base) !== hash) {
        return { ok: false, checked: i, brokenAt: i };
      }
      prevHash = hash;
    }
    return { ok: true, checked: this.entries.length };
  }

  /** Most recent executed payment matching destination+amount+purpose, if any. */
  findRecentDuplicate({ to, amountXlm, purpose = "" }, windowMs = 10 * 60 * 1000, now = Date.now()) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (now - Date.parse(e.ts) > windowMs) break;
      if (e.event === "executed" && e.to === to && e.amountXlm === amountXlm && (e.purpose || "") === purpose) {
        return e;
      }
    }
    return null;
  }

  /** Stroops actually paid out (executed) during the current UTC day. */
  spentTodayStroops(now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    let total = 0n;
    for (const e of this.entries) {
      if (e.event === "executed" && e.ts.startsWith(day)) {
        total += xlmToStroops(e.amountXlm);
      }
    }
    return total;
  }

  recent(limit = 50) {
    return this.entries.slice(-limit).reverse();
  }
}
