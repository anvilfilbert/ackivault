import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { loadEvidence } from "../src/evidence-data.js";
import { createEvidenceServer, listen } from "../src/http.js";
import { decodeCall, type Call } from "../src/receipts.js";
import { hostStatus } from "./http-request.js";

const directory: string = process.env.ACKIVAULT_EVIDENCE_DIR ?? "";
assert.notEqual(directory, "", "ACKIVAULT_EVIDENCE_DIR must identify actual CI receipts");
const commit = "3c48efcfb940b67bdbab12341e39d270359e0d3c";
const runUrl = "https://github.com/anvilfilbert/ackivault/actions/runs/38255694080";

test("saved native evidence has recipient delivery but no inferred balance or mutable routes", async (): Promise<void> => {
  const snapshot = await loadEvidence(directory, commit, runUrl);
  assert.deepEqual(snapshot.activity.map((entry): number => entry.statusCode), [0, 0, 1024, 1012, 0, 1018, 0]);
  assert.equal(snapshot.source.kind, "evidence");
  assert.equal(snapshot.vault?.spent, "15");
  assert.equal(snapshot.vault?.revoked, true);
  assert.deepEqual(snapshot.delivery, { received: "17", count: "2" });
  assert.equal(snapshot.balance, null);
  assert.deepEqual(snapshot.availableActions, []);
  const server = createEvidenceServer(snapshot);
  const port = await listen(server, 0);
  const origin = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await fetch(`${origin}/api/snapshot`)).status, 200);
    assert.equal(await hostStatus(`${origin}/api/snapshot`, "untrusted.invalid"), 403);
    assert.equal((await fetch(`${origin}/api/action`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: '{"action":"fund"}' })).status, 404);
    assert.equal((await fetch(`${origin}/`)).status, 200);
    assert.equal((await fetch(`${origin}/app.js`)).status, 200);
  } finally {
    await new Promise<void>((resolve, reject): void => { server.close((error): void => { if (error) reject(error); else resolve(); }); });
  }
});

async function readCall(name: string): Promise<Call> {
  return decodeCall(await readFile(path.join(directory, `${name}.json`), "utf8"));
}

test("mixed or inconsistent saved receipts cannot produce a successful journey", async (): Promise<void> => {
  const pay = await readCall("pay");
  const overCap = await readCall("over-cap");
  const revoke = await readCall("revoke");
  const revokedPay = await readCall("revoked-pay");
  const withdraw = await readCall("withdraw");
  const paid = await readCall("recipient-after-pay");
  const withdrawn = await readCall("recipient-after-withdraw");
  const cases: [string, Call, RegExp][] = [
    ["recipient-after-withdraw", paid, /duplicate|height/i],
    ["over-cap", pay, /status 1024/],
    ["wrong-key", { ...await readCall("wrong-key"), method: "ackivault.revoke" }, /ackivault.pay/],
    ["deposit", { ...await readCall("deposit"), events: [] }, /vault acceptance/],
    ["over-cap", { ...overCap, receipt: { ...overCap.receipt, message_id: pay.receipt.message_id } }, /duplicate/i],
    ["over-cap", { ...overCap, receipt: { ...overCap.receipt, height: paid.receipt.height } }, /height/i],
    ["over-cap", { ...overCap, raw_state: revoke.raw_state }, /over-cap.*state/i],
    ["revoked-pay", { ...revokedPay, raw_state: pay.raw_state }, /revoked-pay.*state/i],
    ["pay", { ...pay, events: [pay.events[0]!.slice(0, 304), pay.events[1]!] }, /pay.*event/i],
    ["pay", { ...pay, events: [pay.events[0]!, withdraw.events[1]!] }, /pay.*event/i],
    ["revoke", { ...revoke, events: [revoke.events[0]!.slice(0, -16) + "0400000000000000"] }, /revoke.*event/i],
    ["withdraw", { ...withdraw, events: pay.events }, /withdraw.*event/i],
    ["withdraw", { ...withdraw, raw_state: revoke.raw_state, raw_executor_output: revoke.raw_executor_output }, /withdraw.*state/i],
    ["recipient-after-pay", { ...withdrawn, receipt: paid.receipt }, /Delivery mismatch/],
    ["recipient-after-withdraw", { ...paid, receipt: withdrawn.receipt }, /Delivery mismatch/],
  ];
  const temporary = await mkdtemp(path.join(tmpdir(), "ackivault-evidence-"));
  try {
    for (const file of await readdir(directory)) {
      if (file.endsWith(".json")) await copyFile(path.join(directory, file), path.join(temporary, file));
    }
    for (const [name, replacement, reason] of cases) {
      const file = `${name}.json`;
      await writeFile(path.join(temporary, file), JSON.stringify(replacement));
      await assert.rejects(loadEvidence(temporary, commit, runUrl), reason, file);
      await copyFile(path.join(directory, file), path.join(temporary, file));
    }
  } finally {
    await rm(temporary, { recursive: true });
  }
});
