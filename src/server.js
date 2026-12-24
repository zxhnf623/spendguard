// Zero-build dashboard server (node:http only).
// Run: npm start   →   http://localhost:4173
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { ensureAccounts, getBalanceXlm } from "./stellar.js";
import { createPolicy } from "./policy.js";
import { SpendGuard } from "./guard.js";

const PORT = Number(process.env.PORT || 4173);
const { wallet, recipient } = await ensureAccounts();
const guard = new SpendGuard({
  wallet,
  policy: createPolicy({ whitelist: [recipient.publicKey()] }),
});

const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

function json(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(page);
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      return json(res, 200, {
        ...guard.state(),
        balanceXlm: await getBalanceXlm(guard.publicKey),
        demoRecipient: recipient.publicKey(),
      });
    }
    if (req.method === "POST" && url.pathname === "/api/request") {
      const body = await readBody(req);
      return json(res, 200, await guard.requestPayment(body));
    }
    if (req.method === "POST" && url.pathname === "/api/approve") {
      const { id } = await readBody(req);
      return json(res, 200, await guard.approve(id));
    }
    if (req.method === "POST" && url.pathname === "/api/reject") {
      const { id } = await readBody(req);
      return json(res, 200, guard.reject(id));
    }
    if (req.method === "POST" && url.pathname === "/api/freeze") {
      const { frozen } = await readBody(req);
      return json(res, 200, { frozen: guard.setFrozen(frozen) });
    }
    if (req.method === "POST" && url.pathname === "/api/policy") {
      const body = await readBody(req);
      return json(res, 200, { policy: guard.updatePolicy(body) });
    }
    return json(res, 404, { error: "not found" });
  } catch (err) {
    return json(res, 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, () => {
  console.log(`SpendGuard dashboard: http://localhost:${PORT}`);
  console.log(`Agent wallet (testnet): ${guard.publicKey}`);
  console.log(`Whitelisted demo recipient: ${recipient.publicKey()}`);
});
