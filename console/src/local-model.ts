import { z } from "zod";
import { actionSchema, snapshotSchema } from "./model.js";

const session = { runId: z.uuid(), revision: z.number().int().nonnegative() };
export const localActionSchema = z.object({ ...session, requestId: z.uuid(), action: actionSchema }).strict();
export const localSnapshotSchema = snapshotSchema.extend({
  source: snapshotSchema.shape.source.extend({ kind: z.literal("live") }),
  ...session, busy: z.boolean(), lastRequestId: z.uuid().nullable(),
});
export type LocalSnapshot = z.infer<typeof localSnapshotSchema>;
export const evidenceSnapshotSchema = snapshotSchema.extend({
  source: snapshotSchema.shape.source.extend({ kind: z.literal("evidence") }),
  availableActions: z.tuple([]),
});
