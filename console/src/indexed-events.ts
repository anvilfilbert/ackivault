/**
 * Canonical AvmEvent cells for the SDK 0748f4f0767a stand (runtime 06e96ef71006).
 * Compare every byte except logical time, block time, sequence and transaction hash.
 * The templates pin the Cap'n Proto list pointers for each exact field layout.
 * All positive test amounts fit one word under the fixture budget, so a canonical
 * U128 omits the high zero word. A different layout requires a new verifier.
 */
function word(decimal: string): string {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(decimal));
  return bytes.toString("hex");
}

function label(value: string): string {
  return Buffer.from(value + "\0", "ascii").toString("hex").padEnd(Math.ceil((value.length + 1) / 8) * 16, "0");
}

function shells(name: string, value: string): string {
  return label(name) + "04000000000000000000000001000000" + word(value);
}

function destination(receiver: string): string {
  return label("destination") + "0800000000000000000000000000020005000000020100001100000002010000" + receiver.replace(":", "");
}

export type IndexedEvent = { name: string; eventClass: string; pointers: string; fields: string };

export function matchesEvent(hex: string, source: string, event: IndexedEvent): boolean {
  const origin = source.replace(":", "");
  const header = "0000000000000000" + event.eventClass + "150000000201000021000000020100002d00000002010000";
  return hex.slice(0, 16) === "0000000004000600" && hex.slice(48, 304) === header + event.pointers + origin &&
    hex.slice(368) === label(event.name) + event.fields;
}

export const depositAccepted: IndexedEvent = {
  name: "ackivault.deposit_accepted", eventClass: "6face8a8a6cdeb2a", pointers: "39000000da00000045000000060000004100000017000000",
  fields: "040000000000020005000000720000000800000001000100" + shells("amount_shells", "100"),
};

export function paymentDispatched(receiver: string, amount: string, spent: string): IndexedEvent {
  return { name: "ackivault.payment_dispatched", eventClass: "c3841027b8f21b57", pointers: "39000000ea00000045000000060000004100000037000000",
    fields: "0c000000000002001500000072000000180000000100010021000000620000002400000001000100510000006a0000005400000001000100" +
      shells("amount_shells", amount) + destination(receiver) + shells("spent_shells", spent) };
}

export function withdrawalDispatched(receiver: string, amount: string): IndexedEvent {
  return { name: "ackivault.owner_withdrawal_dispatched", eventClass: "61bf518cf4c84aa3", pointers: "390000003201000049000000060000004500000027000000",
    fields: "08000000000002000d00000072000000100000000100010019000000620000001c00000001000100" +
      shells("amount_shells", amount) + destination(receiver) };
}

export function grantRevoked(nonce: string): IndexedEvent {
  return { name: "ackivault.grant_revoked", eventClass: "a11080443204e12d", pointers: "39000000c200000041000000060000003d00000017000000",
    fields: "040000000000020005000000320000000400000002000000" + label("nonce") + "0200000000000000" + word(nonce) };
}

export function depositReceived(count: string, received: string): IndexedEvent {
  return { name: "stand.deposit_received", eventClass: "259c7df26b8f721b", pointers: "39000000ba00000041000000060000003d00000027000000",
    fields: "08000000000002000d00000072000000100000000200000015000000820000001800000001000100" +
      label("receipt_count") + "0200000000000000" + word(count) + shells("received_shells", received) };
}
