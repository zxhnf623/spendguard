// Stellar testnet integration via the official SDK.
// Secrets live only in ./.env (mode 600, gitignored) and are never logged.
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import * as StellarSdk from "@stellar/stellar-sdk";

export const HORIZON_URL = process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = process.env.FRIENDBOT_URL || "https://friendbot.stellar.org";
export const EXPLORER_TX = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

const server = new StellarSdk.Horizon.Server(HORIZON_URL);

function readEnv(path) {
  const out = {};
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].trim();
    }
  }
  return out;
}

function writeEnv(path, values) {
  const body = Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
  writeFileSync(path, body, { mode: 0o600 });
  chmodSync(path, 0o600);
}

async function friendbotFund(publicKey) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
      if (res.ok) return true;
      const text = await res.text();
      if (text.includes("already") || res.status === 400) {
        // Account may already exist/funded; verify via Horizon instead of failing.
        try { await server.loadAccount(publicKey); return true; } catch { /* retry */ }
      }
    } catch { /* network hiccup: retry */ }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  return false;
}

/**
 * Load the agent wallet + demo recipient from .env, creating and
 * Friendbot-funding them on first run. Returns public keys only.
 */
export async function ensureAccounts(envPath = ".env") {
  const env = readEnv(envPath);
  let changed = false;
  if (!env.SPENDGUARD_SECRET) {
    env.SPENDGUARD_SECRET = StellarSdk.Keypair.random().secret();
    changed = true;
  }
  if (!env.SPENDGUARD_RECIPIENT_SECRET) {
    env.SPENDGUARD_RECIPIENT_SECRET = StellarSdk.Keypair.random().secret();
    changed = true;
  }
  if (changed) writeEnv(envPath, env);

  const wallet = StellarSdk.Keypair.fromSecret(env.SPENDGUARD_SECRET);
  const recipient = StellarSdk.Keypair.fromSecret(env.SPENDGUARD_RECIPIENT_SECRET);
  for (const kp of [wallet, recipient]) {
    try {
      await server.loadAccount(kp.publicKey());
    } catch {
      const ok = await friendbotFund(kp.publicKey());
      if (!ok) throw new Error(`Friendbot could not fund ${kp.publicKey()}`);
    }
  }
  return { wallet, recipient };
}

export async function getBalanceXlm(publicKey) {
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native ? native.balance : "0";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadAccountWithRetry(publicKey) {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await server.loadAccount(publicKey);
    } catch (err) {
      lastErr = err;
      await sleep(1500 * attempt);
    }
  }
  throw lastErr;
}

/** Send a real XLM payment on testnet. Returns the transaction hash. */
export async function sendPayment(walletKeypair, destination, amountXlm, memo = "SpendGuard") {
  const account = await loadAccountWithRetry(walletKeypair.publicKey());
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  })
    .addOperation(
      StellarSdk.Operation.payment({
        destination,
        asset: StellarSdk.Asset.native(),
        amount: String(amountXlm),
      })
    )
    .addMemo(StellarSdk.Memo.text(memo.slice(0, 28)))
    .setTimeout(120)
    .build();
  tx.sign(walletKeypair);
  const hash = tx.hash().toString("hex");
  // Submit with retries. Re-submitting the *same signed envelope* is safe:
  // it has one hash and one sequence number, so it can only land once.
  // If a submit fails at the network layer, check Horizon for the hash
  // before retrying, so a landed payment is never duplicated.
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const result = await server.submitTransaction(tx);
      return result.hash;
    } catch (err) {
      lastErr = err;
      const landed = await verifyTx(hash);
      if (landed && landed.successful) return hash;
      const codes = err?.response?.data?.extras?.result_codes;
      if (codes) throw err; // deterministic rejection (bad seq, underfunded, …)
      await sleep(2000 * attempt);
    }
  }
  throw lastErr;
}

/** Verify a transaction exists on Horizon (REST). Returns summary or null. */
export async function verifyTx(hash) {
  try {
    const res = await fetch(`${HORIZON_URL}/transactions/${hash}`);
    if (!res.ok) return null;
    const tx = await res.json();
    return { hash: tx.hash, ledger: tx.ledger, successful: tx.successful, createdAt: tx.created_at };
  } catch {
    return null;
  }
}
