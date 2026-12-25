import { z } from "zod";
import { submissionSchema, snapshotSchema, type Snapshot } from "./model.js";

export const faultCodeSchema = z.enum(["AUTH_DENIED", "AUTH_UNAVAILABLE", "INVALID_REQUEST", "STALE_RUN", "STALE_REVISION", "BUSY", "ACTION_TIMEOUT", "STORAGE_FAILURE", "STAND_FAILURE", "SESSION_HALTED"]);
export type FaultCode = z.infer<typeof faultCodeSchema>;
export const publicFaultSchema = z.object({ code: faultCodeSchema, message: z.string().min(1).max(300), diagnosticId: z.uuid(), rejectedRequestId: z.uuid().optional(), outcome: z.enum(["not-started", "uncertain", "verified"]) });
export type PublicFault = z.infer<typeof publicFaultSchema>;
export const hostedActionSchema = submissionSchema;
export const hostedSnapshotSchema = z.object({
  runId: submissionSchema.shape.runId, revision: submissionSchema.shape.revision, lastRequestId: z.uuid().nullable(), state: z.enum(["ready", "busy", "halted", "closing"]), snapshot: snapshotSchema, fault: publicFaultSchema.nullable(),
});
export type HostedSnapshot = z.infer<typeof hostedSnapshotSchema>;

/** Raw connector failures remain server-side even when a cached snapshot is returned. */
export function sanitizeHostedSnapshot(snapshot: Snapshot, fault: PublicFault | null): Snapshot {
  return snapshotSchema.parse({ ...snapshot, failure: snapshot.failure === null ? null : fault === null ? "Session halted; review private operator evidence before starting another session." : fault.message });
}
