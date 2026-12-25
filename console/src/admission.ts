import { amountValue, RequestError, type Submission, type Snapshot } from "./model.js";
import type { LocalStand } from "./stand.js";

type SessionView = { runId: string; revision: number; busy: boolean; lastRequestId: string | null; snapshot: Snapshot };
type ActionSession = { snapshot: () => SessionView; submit: (request: Submission) => Promise<void> };

export class AdmissionError extends RequestError {
  constructor(readonly code: "STALE_RUN" | "STALE_REVISION" | "BUSY" | "SESSION_HALTED" | "INVALID_REQUEST",
    message: string, readonly rejectedRequestId: string | null) {
    super(409, message);
    this.name = "AdmissionError";
  }
}

/** One writer per run. A duplicate may be a transport retry of an accepted action. */
export function actionSession(stand: LocalStand): ActionSession {
  const admitted = new Set<string>();
  let busy = false;
  let lastRequestId: string | null = null;

  function snapshot(): SessionView {
    const view = stand.snapshot();
    return { runId: stand.runId, revision: admitted.size, busy, lastRequestId,
      snapshot: busy ? { ...view, availableActions: [] } : view };
  }

  async function submit({ runId, requestId, revision, action }: Submission): Promise<void> {
    if (action.action === "pay" || action.action === "withdraw") amountValue(action.amount);
    if (runId !== stand.runId) throw new AdmissionError("STALE_RUN", "Server restarted. Reload to begin a fresh test session.", null);
    if (admitted.has(requestId)) throw new AdmissionError("STALE_REVISION", "Already admitted. Refresh without repeating the action.", null);
    if (revision !== admitted.size) throw new AdmissionError("STALE_REVISION", "Stale view. Refresh without repeating the action.", requestId);
    if (busy) throw new AdmissionError("BUSY", "An operation is running. Wait for its recorded outcome.", null);
    const view = stand.snapshot();
    if (view.failure !== null || stand.isClosing) throw new AdmissionError("SESSION_HALTED", "Session halted or closing. Review private evidence.", null);
    if (!view.availableActions.includes(action.action)) throw new AdmissionError("INVALID_REQUEST", "Action unavailable in this grant state.", null);
    // Reserve before yielding. A dropped connection must never release this revision.
    admitted.add(requestId);
    lastRequestId = requestId;
    busy = true;
    try { await stand.executeOperation(requestId, action); }
    finally { busy = false; }
  }
  return { snapshot, submit };
}
