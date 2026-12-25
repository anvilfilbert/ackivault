import { z } from "zod";
import { depositAccepted, depositReceived, grantRevoked, matchesEvent, paymentDispatched, withdrawalDispatched, type IndexedEvent } from "./indexed-events.js";
import { decodeOutput } from "./acmo.js";

export const decimalSchema = z.string().regex(/^(0|[1-9][0-9]*)$/);
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const addressSchema = z.string().regex(/^[0-9a-f]{64}:[0-9a-f]{64}$/);
const hexSchema = z.string().regex(/^(?:[0-9a-f]{2})*$/);
export const receiptSchema = z.object({
  charged_shells: decimalSchema,
  cumulative_fee_shells: decimalSchema,
  height: z.number().int().nonnegative(),
  message_id: hashSchema,
  account_state_root: hashSchema,
  registry_root: hashSchema,
});
const callSchema = z.object({
  status: z.literal("ok"), method: z.string().min(1),
  raw_state: hexSchema, raw_executor_output: hexSchema,
  events: z.array(hexSchema), receipt: receiptSchema,
});
export type Call = z.infer<typeof callSchema> & { statusCode: number };
export type Recipient = { address: string; methodId: string; reserve: string };
export type Vault = {
  owner: string; agent: string; expiresAt: number; cap: string; spent: string;
  remaining: string; revoked: boolean; recipients: Recipient[];
  ownerNonce: string | null; agentNonce: string | null;
};
export type Delivery = { received: string; count: string };

export class ReceiptError extends Error {
  constructor(message: string) { super(message); this.name = "ReceiptError"; }
}

function bytes(hex: string): Buffer {
  return Buffer.from(hexSchema.parse(hex), "hex");
}

function integer(buffer: Buffer, offset: number, length: number): bigint {
  const value = buffer.subarray(offset, offset + length);
  if (value.length !== length) throw new ReceiptError(`Truncated integer at byte ${offset}; need ${length} bytes`);
  return BigInt(`0x${Buffer.from(value).reverse().toString("hex")}`);
}

export function decodeCall(text: string): Call {
  const call = callSchema.parse(JSON.parse(text));
  const output = decodeOutput(bytes(call.raw_executor_output));
  if (output.state !== null && output.state !== call.raw_state) throw new ReceiptError("Executor replacement does not match receipt raw_state");
  if (output.statusCode !== 0 && call.events.length !== 0) throw new ReceiptError("Rejected executor receipt contains events");
  return { ...call, statusCode: output.statusCode };
}

export function decodeVault(hex: string): Vault {
  const state = bytes(hex);
  if (state.length !== 473) throw new ReceiptError(`Vault state must be 473 bytes; received ${state.length}`);
  if (state[0] !== 1) throw new ReceiptError(`Unsupported vault state version ${state[0]}`);
  const owner = hashSchema.parse(state.subarray(1, 33).toString("hex"));
  const agent = hashSchema.parse(state.subarray(33, 65).toString("hex"));
  const cap = integer(state, 69, 16);
  const spent = integer(state, 85, 16);
  const count = state[120];
  if (count === undefined || count < 1 || count > 4 || cap === 0n || spent > cap || state.readUInt32LE(65) === 0 ||
      /^0+$/.test(owner) || /^0+$/.test(agent) || owner === agent ||
      ![0, 1].includes(state[101]!) || ![0, 1].includes(state[102]!) || ![0, 1].includes(state[111]!)) {
    throw new ReceiptError("Vault state violates key, cap, flag or recipient-count invariants");
  }
  const recipients: Recipient[] = Array.from({ length: count }, (_, index: number): Recipient => {
    const offset = 121 + index * 88;
    const dapp = state.subarray(offset, offset + 32).toString("hex");
    const account = state.subarray(offset + 32, offset + 64).toString("hex");
    const method = integer(state, offset + 64, 8);
    if (/^0+$/.test(dapp) || /^0+$/.test(account) || method === 0n) throw new ReceiptError("Vault recipient has a zero address or method");
    return { address: `${dapp}:${account}`, methodId: method.toString(), reserve: integer(state, offset + 72, 16).toString() };
  });
  if (new Set(recipients.map((recipient: Recipient): string => recipient.address)).size !== count ||
      state.subarray(121 + count * 88).some((byte: number): boolean => byte !== 0) ||
      (state[102] === 0 && integer(state, 103, 8) !== 0n) ||
      (state[111] === 0 && integer(state, 112, 8) !== 0n)) {
    throw new ReceiptError("Vault state has duplicate recipients or noncanonical unused bytes");
  }
  return {
    owner, agent, expiresAt: state.readUInt32LE(65), cap: cap.toString(), spent: spent.toString(),
    remaining: (cap - spent).toString(), revoked: state[101] === 1, recipients,
    ownerNonce: state[102] === 1 ? integer(state, 103, 8).toString() : null,
    agentNonce: state[111] === 1 ? integer(state, 112, 8).toString() : null,
  };
}

export function decodeRecipient(hex: string): Delivery {
  const state = bytes(hex);
  if (state.length !== 24) throw new ReceiptError(`Recipient state must be 24 bytes; received ${state.length}`);
  return { received: integer(state, 0, 16).toString(), count: integer(state, 16, 8).toString() };
}

export function verifyDelivery(before: Delivery, after: Delivery, amount: string): Delivery {
  const expectedAmount = BigInt(before.received) + BigInt(decimalSchema.parse(amount));
  const expectedCount = BigInt(before.count) + 1n;
  if (BigInt(after.received) !== expectedAmount || BigInt(after.count) !== expectedCount) {
    throw new ReceiptError(`Delivery mismatch: expected ${expectedAmount} received units / ${expectedCount} receipts, observed ${after.received} / ${after.count}. Transfer outcome is not reconciled; do not retry.`);
  }
  return { ...after };
}

export function verifyFunding(call: Call, vault: string): void {
  const expectedVault = addressSchema.parse(vault);
  const context = `Funding receipt ${call.receipt.message_id} for ${expectedVault}`;
  if (call.method !== "stand.forward_deposit" || call.statusCode !== 0 || call.events.length !== 1) {
    throw new ReceiptError(`${context}: expected stand.forward_deposit status 0 and one vault acceptance; observed ${call.method} status ${call.statusCode} and ${call.events.length} events. Funding outcome is not reconciled; do not retry.`);
  }
  if (!matchesEvent(call.events[0]!, expectedVault, depositAccepted)) {
    throw new ReceiptError(`${context}: expected a canonical 100-unit vault acceptance from this vault. Do not retry.`);
  }
}

function verifyVaultEvent(call: Call, address: string, expected: IndexedEvent): void {
  const output = decodeOutput(bytes(call.raw_executor_output));
  const event = output.events[0];
  if (event?.name !== expected.name || event.eventClass !== Buffer.from(expected.eventClass, "hex").readBigUInt64LE() ||
      !matchesEvent(call.events[0]!, address, expected)) {
    throw new ReceiptError(`${call.method}: expected event ${expected.name} from ${address} with matching payload`);
  }
}

export function verifyRevocation(call: Call, address: string): void {
  const vault = decodeVault(call.raw_state);
  if (call.method !== "ackivault.revoke" || call.statusCode !== 0 || !vault.revoked || vault.ownerNonce === null ||
      call.events.length !== 1 || decodeOutput(bytes(call.raw_executor_output)).transfer !== null) {
    throw new ReceiptError("Expected a successful revocation with one event and no outbound");
  }
  verifyVaultEvent(call, address, grantRevoked(vault.ownerNonce));
}

/** Reconcile accepted intent, indexed dispatch, acceptance and independent recipient state. */
export function verifyTransfer(call: Call, snapshot: Call, vault: string, receiver: string, before: Delivery, amount: string): Delivery {
  if (call.statusCode !== 0 || (call.method !== "ackivault.pay" && call.method !== "ackivault.withdraw") ||
      snapshot.method !== "stand.snapshot" || snapshot.statusCode !== 0 || snapshot.events.length !== 0) {
    throw new ReceiptError("Expected an accepted transfer followed by an event-free recipient snapshot");
  }
  const delivery = verifyDelivery(before, decodeRecipient(snapshot.raw_state), amount);
  const state = decodeVault(call.raw_state);
  const target = state.recipients[0]!;
  const transfer = decodeOutput(bytes(call.raw_executor_output)).transfer;
  if (state.recipients.length !== 1 || target.address !== receiver || transfer === null ||
      transfer.destination !== receiver.replace(":", "") || transfer.amount !== BigInt(amount) ||
      transfer.method !== BigInt(target.methodId) || transfer.reserve !== BigInt(target.reserve)) {
    throw new ReceiptError(`${call.method}: outbound does not match the console recipient, amount, method and reserve`);
  }
  if (call.events.length !== 2 || !matchesEvent(call.events[1]!, receiver, depositReceived(delivery.count, delivery.received))) {
    throw new ReceiptError(`${call.method}: expected a recipient event matching the confirmed count and amount`);
  }
  verifyVaultEvent(call, vault, call.method === "ackivault.pay" ? paymentDispatched(receiver, amount, state.spent) : withdrawalDispatched(receiver, amount));
  return delivery;
}

/** Decode the pinned SDK's exact owner-inspection ACMO frame, not indexed event cells. */
export function decodeInspection(hex: string): string {
  const output = decodeOutput(bytes(hex));
  if (output.statusCode !== 0 || output.state === null || output.outboundCount !== 0 || output.events.length !== 1) throw new ReceiptError("Inspection must be accepted with one event and no transfers");
  decodeVault(output.state);
  const event = output.events[0]!;
  const field = event.fields[0];
  if (event.name !== "ackivault.status" || event.eventClass !== 0xd8b9dbeddc5209b2n ||
      event.fields.length !== 1 || field?.name !== "balance_shells" || field.kind !== 4) throw new ReceiptError("Inspection must contain one canonical balance_shells field");
  return integer(field.bytes, 0, 16).toString();
}
