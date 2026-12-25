import { readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { snapshotSchema, type Activity, type Snapshot } from "./model.js";
import { addressSchema, decodeCall, decodeRecipient, decodeVault, hashSchema, ReceiptError, verifyDelivery, verifyFunding, type Call, type Vault } from "./receipts.js";

type SavedCall = Call & { file: string };
const deployment = z.object({ error: z.literal("funding_required"), address: addressSchema });
const initialization = z.object({ status: z.literal("ok"), identities: z.object({ package_owner: hashSchema, user: hashSchema }) });

async function readCall(directory: string, file: string, method: string, status: number): Promise<SavedCall> {
  const call = decodeCall(await readFile(path.join(directory, file), "utf8"));
  if (call.method !== method || call.statusCode !== status) {
    throw new ReceiptError(`${file}: expected ${method} status ${status}, observed ${call.method} status ${call.statusCode}`);
  }
  return { ...call, file };
}

function verifySequence(calls: readonly SavedCall[]): void {
  const seen = new Set<string>();
  let previousHeight = 0;
  for (const { file, receipt } of calls) {
    if (seen.has(receipt.message_id)) throw new ReceiptError(`${file}: duplicate message ID ${receipt.message_id}`);
    if (receipt.height <= previousHeight) throw new ReceiptError(`${file}: receipt height ${receipt.height} must follow ${previousHeight}`);
    seen.add(receipt.message_id);
    previousHeight = receipt.height;
  }
}

// The pinned stand indexes both the vault's dispatch and the recipient's acceptance.
function verifyEvents(call: SavedCall, expected: readonly [string, string][]): void {
  if (call.events.length !== expected.length) throw new ReceiptError(`${call.file}: expected ${expected.length} events, observed ${call.events.length}`);
  for (const [index, [eventClass, address]] of expected.entries()) {
    const event = call.events[index]!;
    if (event.slice(64, 80) !== eventClass || event.slice(176, 304) !== address.replace(":", "")) {
      throw new ReceiptError(`${call.file}: expected event ${index} of class ${eventClass} from ${address}`);
    }
  }
}

function verifyVault(call: SavedCall, expected: Vault): Vault {
  const vault = decodeVault(call.raw_state);
  if (!isDeepStrictEqual(vault, expected)) throw new ReceiptError(`${call.file}: vault state does not match the fixed stand journey`);
  return vault;
}

function activity(call: SavedCall, identity: string, amount: string | null, time: number): Activity {
  return { action: call.method, identity, amount, time, statusCode: call.statusCode, fee: call.receipt.charged_shells, messageId: call.receipt.message_id, file: call.file };
}

/** Reconcile the fixed scripts/stand-e2e.sh journey before displaying any saved activity. */
export async function loadEvidence(directory: string, commit: string, runUrl: string): Promise<Snapshot> {
  const { identities } = initialization.parse(JSON.parse(await readFile(path.join(directory, "init.json"), "utf8")));
  const { address } = deployment.parse(JSON.parse(await readFile(path.join(directory, "main-funding-required.json"), "utf8")));
  const { address: receiver } = deployment.parse(JSON.parse(await readFile(path.join(directory, "receiver-funding-required.json"), "utf8")));
  const deposit = await readCall(directory, "deposit.json", "stand.forward_deposit", 0);
  const pay = await readCall(directory, "pay.json", "ackivault.pay", 0);
  const paid = await readCall(directory, "recipient-after-pay.json", "stand.snapshot", 0);
  const overCap = await readCall(directory, "over-cap.json", "ackivault.pay", 1024);
  const wrongKey = await readCall(directory, "wrong-key.json", "ackivault.pay", 1012);
  const revoke = await readCall(directory, "revoke.json", "ackivault.revoke", 0);
  const revokedPay = await readCall(directory, "revoked-pay.json", "ackivault.pay", 1018);
  const withdraw = await readCall(directory, "withdraw.json", "ackivault.withdraw", 0);
  const withdrawn = await readCall(directory, "recipient-after-withdraw.json", "stand.snapshot", 0);
  verifySequence([deposit, pay, paid, overCap, wrongKey, revoke, revokedPay, withdraw, withdrawn]);

  verifyFunding(deposit, address);
  verifyEvents(pay, [["c3841027b8f21b57", address], ["259c7df26b8f721b", receiver]]);
  verifyEvents(revoke, [["a11080443204e12d", address]]);
  verifyEvents(withdraw, [["61bf518cf4c84aa3", address], ["259c7df26b8f721b", receiver]]);
  verifyEvents(paid, []);
  verifyEvents(withdrawn, []);

  const payment = verifyVault(pay, {
    owner: identities.package_owner, agent: identities.user, expiresAt: 1800007200, cap: "1000", spent: "15", remaining: "985",
    revoked: false, ownerNonce: null, agentNonce: "1", recipients: [{ address: receiver, methodId: "16807661482522038394", reserve: "5" }],
  });
  verifyVault(overCap, payment);
  verifyVault(wrongKey, payment);
  const revoked = verifyVault(revoke, { ...payment, revoked: true, ownerNonce: "3" });
  verifyVault(revokedPay, revoked);
  const vault = verifyVault(withdraw, { ...revoked, ownerNonce: "4" });

  const initial = decodeRecipient(deposit.raw_state);
  if (initial.received !== "0" || initial.count !== "0") {
    throw new ReceiptError("deposit.json: expected the recipient to start with zero SHELL and no receipts");
  }
  const first = verifyDelivery(initial, decodeRecipient(paid.raw_state), "10");
  const delivery = verifyDelivery(first, decodeRecipient(withdrawn.raw_state), "7");
  return snapshotSchema.parse({
    source: { kind: "evidence", commit, runUrl }, vault: { ...vault, address }, balance: null, delivery,
    activity: [
      activity(deposit, "user", "100", 1800000005), activity(pay, "user", "10", 1800000010),
      activity(overCap, "user", "986", 1800000020), activity(wrongKey, "package-owner", "1", 1800000030),
      activity(revoke, "package-owner", null, 1800000040), activity(revokedPay, "user", "1", 1800000050),
      activity(withdraw, "package-owner", "7", 1800000060),
    ],
    availableActions: [], failure: null,
  });
}
