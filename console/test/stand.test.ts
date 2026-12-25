import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { LocalStand } from "../src/stand.js";
import { createLiveServer, listen } from "../src/http.js";
import { localActionSchema, localSnapshotSchema } from "../src/local-model.js";
import { RequestError, snapshotSchema, type Action } from "../src/model.js";
import { decodeCall, decodeInspection, decodeRecipient, decodeVault, ReceiptError, verifyFunding } from "../src/receipts.js";
import { hostStatus } from "./http-request.js";
import { nativeCommand, nativeRecipientSnapshot, receiptLossSdk } from "./receipt-loss.js";
import { zeroReserveSdk } from "./zero-reserve.js";
import { nativeExecutionCount, rejectedDeliverySdk } from "./rejected-delivery.js";
import { decodeOutput } from "../src/acmo.js";
import { nativeStandConfig } from "./stand-config.js";
import { z } from "zod";

function required(name: string): string {
  const value: string = process.env[name] ?? "";
  assert.notEqual(value, "", `${name} must identify the actual native stand input`);
  return path.resolve(value);
}

test("a human-paced journey retains execution funds for owner recovery near the one-hour boundary", async (context): Promise<void> => {
  const startedAt = Date.now();
  let now = startedAt;
  context.mock.method(Date, "now", (): number => now);
  const stand = new LocalStand(await nativeStandConfig({
    sdkRoot: required("ACKIVAULT_SDK_ROOT"),
    vaultArtifacts: required("ACKIVAULT_VAULT_ARTIFACTS"),
    receiptArtifacts: required("ACKIVAULT_RECEIPT_ARTIFACTS"),
    stateParent: required("ACKIVAULT_CONSOLE_STATE"),
  }));
  try {
    const created = await stand.execute({ action: "create" });
    assert.equal(created.vault?.cap, "1000");
    now = startedAt + 30000;
    await stand.execute({ action: "fund" });
    now = startedAt + 60000;
    const paid = await stand.execute({ action: "pay", amount: "10" });
    assert.equal(paid.vault?.spent, "15");
    assert.deepEqual(paid.delivery, { received: "10", count: "1" });
    now = startedAt + 90000;
    const capped = await stand.execute({ action: "pay", amount: "981" });
    assert.equal(capped.activity.at(-2)?.statusCode, 1024);
    assert.equal(capped.vault?.spent, "15");
    assert.deepEqual(capped.delivery, { received: "10", count: "1" });
    now = startedAt + 120000;
    const revoked = await stand.execute({ action: "revoke" });
    assert.equal(revoked.vault?.revoked, true);
    now = startedAt + 150000;
    const blocked = await stand.execute({ action: "pay", amount: "10" });
    assert.equal(blocked.activity.at(-2)?.statusCode, 1018);
    assert.equal(blocked.vault?.spent, "15");
    assert.deepEqual(blocked.delivery, { received: "10", count: "1" });
    now = startedAt + 3590000;
    const recovered = await stand.execute({ action: "withdraw", amount: "7" });
    assert.equal(recovered.activity.at(-3)?.action, "ackivault.withdraw");
    assert.equal(recovered.activity.at(-3)?.statusCode, 0);
    assert.equal(recovered.vault?.revoked, true);
    assert.equal(recovered.vault?.spent, "15");
    assert.deepEqual(recovered.delivery, { received: "17", count: "2" });
    assert.equal(recovered.failure, null);
    assert.ok(BigInt(recovered.balance!.shells) > BigInt(recovered.activity.at(-1)!.fee));
    console.log(JSON.stringify({ event: "paced_native_journey_verified", secondsBeforeRecovery: 3590,
      vaultFees: recovered.activity.filter((entry): boolean => entry.action.startsWith("ackivault.")).map((entry) => ({ action: entry.action, fee: entry.fee, time: entry.time })) }));
  } finally { await stand.shutdown(); }
});

test("an internally rejected recipient cannot restore allowance or be reported as delivery", async (): Promise<void> => {
  const sdkRoot = required("ACKIVAULT_SDK_ROOT");
  const stateParent = required("ACKIVAULT_CONSOLE_STATE");
  await mkdir(stateParent, { recursive: true });
  const faults = await mkdtemp(path.join(stateParent, "rejected-delivery-"));
  const stand = new LocalStand(await nativeStandConfig({
    sdkRoot: await rejectedDeliverySdk(sdkRoot, faults),
    vaultArtifacts: required("ACKIVAULT_VAULT_ARTIFACTS"),
    receiptArtifacts: required("ACKIVAULT_RECEIPT_ARTIFACTS"),
    stateParent,
  }));
  const created = await stand.execute({ action: "create" });
  assert.equal(created.vault!.recipients[0]!.methodId, String(0x7a9236e99b7ae9ddn));
  const receiver = created.vault!.recipients[0]!.address;
  const funded = await stand.execute({ action: "fund" });
  const lastInspection = funded.activity.at(-1)!;
  assert.equal(lastInspection.action, "ackivault.inspect");
  await writeFile(path.join(faults, "before-vault.json"), await readFile(path.join(stand.evidenceDirectory, lastInspection.file)), { flag: "wx", mode: 0o600 });
  const stateFile = path.join(stand.evidenceDirectory, "developer.state");
  const executionsBefore = await nativeExecutionCount(sdkRoot, stateFile);
  await assert.rejects(stand.execute({ action: "pay", amount: "10" }), (error: Error): boolean => error instanceof ReceiptError && error.message.startsWith("Delivery mismatch:"));
  const executionsAfter = await nativeExecutionCount(sdkRoot, stateFile);
  await writeFile(path.join(faults, "execution-counts.json"), JSON.stringify({ before: executionsBefore, after: executionsAfter }), { flag: "wx", mode: 0o600 });
  assert.equal(executionsAfter - executionsBefore, 3, "payment, internal recipient and console snapshot must each execute");
  const halted = stand.snapshot();
  assert.deepEqual(halted.availableActions, []);
  assert.notEqual(halted.failure, null);
  assert.deepEqual(halted.delivery, { received: "0", count: "0" });
  const rawPayment = await readFile(path.join(faults, "dispatched-payment.json"), "utf8");
  const payment = decodeCall(rawPayment);
  assert.equal(payment.statusCode, 0);
  assert.equal(decodeOutput(Buffer.from(payment.raw_executor_output, "hex")).outboundCount, 1, "the payment must actually emit an outbound");
  assert.equal(decodeVault(payment.raw_state).spent, "15");
  assert.equal(payment.events.length, 1, "dispatch alone must not imply recipient acceptance");
  const queue = z.object({ queue: z.object({ after: z.number().int().nonnegative() }) }).parse(JSON.parse(rawPayment)).queue;
  assert.equal(queue.after, 0, "the stand must drain the failed delivery before reconciliation");
  const beforeRetry = await readFile(stateFile);
  await assert.rejects(stand.execute({ action: "pay", amount: "10" }), (error: Error): boolean => error instanceof RequestError && error.status === 409);
  assert.deepEqual(await readFile(stateFile), beforeRetry);
  const time = Math.max(Math.floor(Date.now() / 1000), ...halted.activity.map((entry): number => entry.time)) + 100;
  const verified = await nativeCommand(sdkRoot, ["call", "--state", stateFile,
    "--wasmtime-profile", path.join(sdkRoot, "profiles/wasmtime-release-profile.v1"),
    "--address", halted.vault!.address, "--method", "ackivault.inspect", "--args-json", "null", "--identity", "package-owner",
    "--value-main", "0", "--extra-currencies", "", "--block-time", String(time), "--created-at", String(time),
    "--expire-at", String(time + 3600), "--fuel-fee-shells", "1000"]);
  assert.equal(verified.code, 0, verified.stdout + verified.stderr);
  await writeFile(path.join(faults, "verified-vault.json"), verified.stdout, { flag: "wx", mode: 0o600 });
  const inspected = decodeCall(verified.stdout);
  assert.equal(inspected.statusCode, 0);
  const actual = decodeVault(inspected.raw_state);
  const dispatched = decodeVault(payment.raw_state);
  assert.deepEqual(actual, { ...dispatched, ownerNonce: actual.ownerNonce });
  const recipient = await nativeRecipientSnapshot(sdkRoot, stateFile, receiver, time + 1);
  await writeFile(path.join(faults, "verified-recipient.json"), recipient, { flag: "wx", mode: 0o600 });
  const delivered = decodeCall(recipient);
  assert.equal(delivered.statusCode, 0);
  assert.deepEqual(decodeRecipient(delivered.raw_state), { received: "0", count: "0" });
  console.log(JSON.stringify({ event: "rejected_delivery_accounting", balanceBeforeInspection: funded.balance!.shells,
    beforeInspectionFee: lastInspection.fee, paymentFee: payment.receipt.charged_shells,
    balanceAfterPayment: decodeInspection(inspected.raw_executor_output), spent: actual.spent }));
});

test("a zero-budget native payment cannot alter a previously spent grant or silently retry", async (): Promise<void> => {
  const sdkRoot = required("ACKIVAULT_SDK_ROOT");
  const stateParent = required("ACKIVAULT_CONSOLE_STATE");
  await mkdir(stateParent, { recursive: true });
  const faults = await mkdtemp(path.join(stateParent, "zero-reserve-"));
  const stand = new LocalStand(await nativeStandConfig({
    sdkRoot: await zeroReserveSdk(sdkRoot, faults),
    vaultArtifacts: required("ACKIVAULT_VAULT_ARTIFACTS"),
    receiptArtifacts: required("ACKIVAULT_RECEIPT_ARTIFACTS"),
    stateParent,
  }));
  const created = await stand.execute({ action: "create" });
  const receiver = created.vault!.recipients[0]!.address;
  await stand.execute({ action: "fund" });
  const paid = await stand.execute({ action: "pay", amount: "10" });
  assert.equal(paid.vault!.spent, "15");
  assert.deepEqual(paid.delivery, { received: "10", count: "1" });
  await assert.rejects(stand.execute({ action: "pay", amount: "10" }), /RouteRequiresFee/);
  assert.deepEqual(stand.snapshot().availableActions, []);
  assert.notEqual(stand.snapshot().failure, null);
  const stateFile = path.join(stand.evidenceDirectory, "developer.state");
  const beforeRetry = await readFile(stateFile);
  await assert.rejects(stand.execute({ action: "pay", amount: "10" }), (error: Error): boolean => error instanceof RequestError && error.status === 409);
  assert.deepEqual(await readFile(stateFile), beforeRetry);
  const time = Math.max(Math.floor(Date.now() / 1000), ...stand.snapshot().activity.map((entry): number => entry.time)) + 100;
  const verified = await nativeCommand(sdkRoot, ["call", "--state", stateFile,
    "--wasmtime-profile", path.join(sdkRoot, "profiles/wasmtime-release-profile.v1"),
    "--address", paid.vault!.address, "--method", "ackivault.inspect", "--args-json", "null", "--identity", "package-owner",
    "--value-main", "0", "--extra-currencies", "", "--block-time", String(time), "--created-at", String(time),
    "--expire-at", String(time + 3600), "--fuel-fee-shells", "1000"]);
  assert.equal(verified.code, 0, verified.stdout + verified.stderr);
  await writeFile(path.join(faults, "verified-vault.json"), verified.stdout, { flag: "wx", mode: 0o600 });
  const inspected = decodeCall(verified.stdout);
  assert.equal(inspected.statusCode, 0);
  const actual = decodeVault(inspected.raw_state);
  // Independent inspection advances only its owner nonce, not the agent's authority or spend.
  const { address: _address, ...expected } = paid.vault!;
  assert.deepEqual(actual, { ...expected, ownerNonce: actual.ownerNonce });
  const recipient = await nativeRecipientSnapshot(sdkRoot, stateFile, receiver, time + 1);
  await writeFile(path.join(faults, "verified-recipient.json"), recipient, { flag: "wx", mode: 0o600 });
  const delivered = decodeCall(recipient);
  assert.equal(delivered.statusCode, 0);
  assert.deepEqual(decodeRecipient(delivered.raw_state), { received: "10", count: "1" });
});

test("a real executed payment with a lost receipt halts the console without repeating the transfer", async (): Promise<void> => {
  const sdkRoot = required("ACKIVAULT_SDK_ROOT");
  const stateParent = required("ACKIVAULT_CONSOLE_STATE");
  await mkdir(stateParent, { recursive: true });
  const faults = await mkdtemp(path.join(stateParent, "receipt-loss-"));
  const stand = new LocalStand(await nativeStandConfig({
    sdkRoot: await receiptLossSdk(sdkRoot, faults),
    vaultArtifacts: required("ACKIVAULT_VAULT_ARTIFACTS"),
    receiptArtifacts: required("ACKIVAULT_RECEIPT_ARTIFACTS"),
    stateParent,
  }));
  const created = await stand.execute({ action: "create" });
  const receiver = created.vault!.recipients[0]!.address;
  await stand.execute({ action: "fund" });
  await assert.rejects(stand.execute({ action: "pay", amount: "10" }), SyntaxError);
  assert.deepEqual(stand.snapshot().availableActions, []);
  assert.notEqual(stand.snapshot().failure, null);
  const payment = decodeCall(await readFile(path.join(faults, "executed-payment.json"), "utf8"));
  assert.equal(payment.statusCode, 0);
  assert.equal(decodeVault(payment.raw_state).spent, "15");
  const stateFile = path.join(stand.evidenceDirectory, "developer.state");
  const beforeRetry = await readFile(stateFile);
  await assert.rejects(stand.execute({ action: "pay", amount: "10" }), (error: Error): boolean => error instanceof RequestError && error.status === 409);
  assert.deepEqual(await readFile(stateFile), beforeRetry);
  // Query actual recipient state with the original binary, not the fault proxy or UI.
  const time = Math.max(Math.floor(Date.now() / 1000), ...stand.snapshot().activity.map((entry): number => entry.time)) + 100;
  const recipientReceipt = await nativeRecipientSnapshot(sdkRoot, stateFile, receiver, time);
  await writeFile(path.join(faults, "verified-recipient.json"), recipientReceipt, { flag: "wx", mode: 0o600 });
  const delivered = decodeCall(recipientReceipt);
  assert.equal(delivered.statusCode, 0);
  assert.deepEqual(decodeRecipient(delivered.raw_state), { received: "10", count: "1" });
});

test("native console transfers, enforces its grant and rejects unsafe requests", async (): Promise<void> => {
  const stand = new LocalStand(await nativeStandConfig({
    sdkRoot: required("ACKIVAULT_SDK_ROOT"),
    vaultArtifacts: required("ACKIVAULT_VAULT_ARTIFACTS"),
    receiptArtifacts: required("ACKIVAULT_RECEIPT_ARTIFACTS"),
    stateParent: required("ACKIVAULT_CONSOLE_STATE"),
  }));
  const server = createLiveServer(stand);
  const port = await listen(server, 0);
  const origin = `http://127.0.0.1:${port}`;
  function payload(action: Action, revision: number): string {
    return JSON.stringify({ runId: stand.runId, revision, requestId: randomUUID(), action });
  }
  async function action(body: string, requestOrigin: string): Promise<Response> {
    return fetch(`${origin}/api/action`, { method: "POST", headers: { origin: requestOrigin, "content-type": "application/json" }, body });
  }
  try {
    assert.equal((await action(payload({ action: "create" }, 0), "https://untrusted.invalid")).status, 403);
    assert.equal((await action(payload({ action: "pay", amount: "-1" }, 0), origin)).status, 400);
    assert.equal((await action("x".repeat(4097), origin)).status, 413);
    assert.equal((await action("{", origin)).status, 400);
    const creation = await Promise.all([action(payload({ action: "create" }, 0), origin), action(payload({ action: "create" }, 0), origin)]);
    assert.deepEqual(creation.map((response): number => response.status).sort(), [200, 409]);
    const funding = await action(payload({ action: "fund" }, 1), origin);
    assert.equal(funding.status, 200, await funding.clone().text());
    const funded = snapshotSchema.parse(await funding.json());
    assert.notEqual(funded.vault, null);
    assert.equal(funded.failure, null);
    const fundingActivity = funded.activity.find((entry): boolean => entry.action === "stand.forward_deposit");
    assert.notEqual(fundingActivity, undefined);
    verifyFunding(decodeCall(await readFile(path.join(stand.evidenceDirectory, fundingActivity!.file), "utf8")), funded.vault!.address);
    const submission = payload({ action: "pay", amount: "10" }, 2);
    const payment = await action(submission, origin);
    assert.equal(payment.status, 200, await payment.clone().text());
    const replayedPost = await action(submission, origin);
    assert.equal(replayedPost.status, 409);
    assert.equal(Object.hasOwn(await replayedPost.json(), "rejectedRequestId"), false);
    const paid = localSnapshotSchema.parse(await (await fetch(`${origin}/api/snapshot`)).json());
    assert.equal(paid.revision, 3);
    assert.equal(paid.lastRequestId, localActionSchema.parse(JSON.parse(submission)).requestId);
    const receipt = paid.activity.find((entry): boolean => entry.action === "ackivault.pay")!;
    const intent = await readFile(path.join(stand.evidenceDirectory, receipt.file.replace(".json", ".intent.json")), "utf8");
    assert.equal(z.object({ operationId: z.uuid() }).parse(JSON.parse(intent)).operationId, paid.lastRequestId);
    assert.equal(paid.busy, false);
    assert.equal(paid.vault?.spent, "15");
    assert.equal(paid.delivery.received, "10");
    assert.equal(paid.delivery.count, "1");
    assert.notEqual(paid.balance?.shells, null);
    const rejection = await action(payload({ action: "pay", amount: "986" }, 3), origin);
    assert.equal(rejection.status, 200);
    const rejected = snapshotSchema.parse(await rejection.json());
    assert.equal(rejected.activity.at(-2)?.statusCode, 1024);
    assert.equal(rejected.vault?.spent, "15");
    const recovery: Action[] = [{ action: "revoke" }, { action: "pay", amount: "1" }, { action: "withdraw", amount: "7" }];
    for (const [index, operation] of recovery.entries()) {
      const response = await action(payload(operation, 4 + index), origin);
      assert.equal(response.status, 200, await response.clone().text());
    }
    const final = snapshotSchema.parse(await (await fetch(`${origin}/api/snapshot`)).json());
    assert.equal(final.vault?.revoked, true);
    assert.equal(final.vault?.spent, "15");
    assert.equal(final.delivery.received, "17");
    assert.equal(final.delivery.count, "2");
    assert.equal(final.activity.some((entry): boolean => entry.statusCode === 1018), true);
    const stateFile = path.join(stand.evidenceDirectory, "developer.state");
    const journal = z.object({
      status: z.literal("ok"),
      account_state_root: z.string().regex(/^[0-9a-f]{64}$/),
      registry_root: z.string().regex(/^[0-9a-f]{64}$/),
      cumulative_fee_shells: z.string().regex(/^[0-9]+$/),
      accepted_input_count: z.number().int().positive(),
    });
    const sdkRoot = required("ACKIVAULT_SDK_ROOT");
    const profile = path.join(sdkRoot, "profiles/wasmtime-release-profile.v1");
    const inspection = await nativeCommand(sdkRoot, ["inspect", "--state", stateFile, "--wasmtime-profile", profile]);
    assert.equal(inspection.code, 0, inspection.stdout + inspection.stderr);
    const replay = await nativeCommand(sdkRoot, ["replay", "--state", stateFile, "--wasmtime-profile", profile]);
    assert.equal(replay.code, 0, replay.stdout + replay.stderr);
    await writeFile(path.join(stand.evidenceDirectory, "console-inspect.json"), inspection.stdout, { flag: "wx", mode: 0o600 });
    await writeFile(path.join(stand.evidenceDirectory, "console-replay.json"), replay.stdout, { flag: "wx", mode: 0o600 });
    assert.deepEqual(journal.parse(JSON.parse(replay.stdout)), journal.parse(JSON.parse(inspection.stdout)),
      "the HTTP-driven journey must replay the same populated account/registry roots, fees and accepted inputs");
    assert.equal((await action(payload({ action: "create" }, 7), origin)).status, 409);
    assert.equal(await hostStatus(`${origin}/api/snapshot`, "untrusted.invalid"), 403);
    console.log(JSON.stringify({ event: "native_console_verified", directory: stand.evidenceDirectory }));
  } finally {
    await new Promise<void>((resolve, reject): void => { server.close((error): void => { if (error) reject(error); else resolve(); }); });
  }
});
