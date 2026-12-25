import { z } from "zod";
import { submissionSchema, statusLabel, type Snapshot, type Submission } from "../src/model.js";

const pendingSchema = submissionSchema.extend({ activityCount: z.number().int().nonnegative() });
export type Pending = z.infer<typeof pendingSchema>;
type Position = { runId: string; revision: number; lastRequestId: string | null };

export function remember(submission: Submission, snapshot: Snapshot): Pending {
  const pending = { ...submission, activityCount: snapshot.activity.length };
  sessionStorage.setItem(submission.runId, JSON.stringify(pending));
  return pending;
}

export function recalled(runId: string): Pending | null {
  const stored = sessionStorage.getItem(runId);
  if (stored === null) return null;
  const pending = pendingSchema.parse(JSON.parse(stored));
  if (pending.runId !== runId) throw new Error("Pending request belongs to another run. Review the retained receipts.");
  return pending;
}

/** Called only for a ready snapshot. Another tab's identical payment is never our receipt. */
export function recordedOutcome(position: Position, view: Snapshot, pending: Pending): string {
  if (position.runId !== pending.runId || view.failure !== null ||
      position.revision !== pending.revision + 1 || position.lastRequestId !== pending.requestId) {
    throw new Error("We couldn’t match this request to a receipt. Check the saved receipts before continuing.");
  }
  const { action } = pending;
  const method = action.action === "fund" ? "stand.forward_deposit" : action.action === "create" ? "ackivault.inspect" : `ackivault.${action.action}`;
  const receipt = view.activity[pending.activityCount];
  if (receipt?.action !== method || ("amount" in action && receipt.amount !== action.amount)) {
    throw new Error("The new receipt does not match the submitted action.");
  }
  return `${action.action} recorded · ${statusLabel(receipt.statusCode)}`;
}

export function reconcile(position: Position, view: Snapshot, pending: Pending): string {
  // A delayed submission can only compete for the same revision. Never resend it.
  if (position.revision === pending.revision) return "Action not admitted as of this refresh. Nothing was resent.";
  return `${recordedOutcome(position, view, pending)}. Nothing was resent.`;
}
