import { z } from "zod";
import { evidenceSnapshotSchema, localSnapshotSchema, type LocalSnapshot } from "../src/local-model.js";
import { amountValue, type Action } from "../src/model.js";
import { element, text, render, showError } from "./render.js";
import { recalled, reconcile, recordedOutcome, remember } from "./reconcile.js";

const cachedViewSchema = z.union([localSnapshotSchema, evidenceSnapshotSchema]);
class StaleRequest extends Error {
  constructor(readonly requestId: string, message: string) { super(message); }
}
const refreshButton = element("refresh", HTMLButtonElement);
let current: LocalSnapshot | null = null;
let runId: string | null = null;

async function request(url: string, options: RequestInit): Promise<string> {
  const response = await fetch(url, { ...options, redirect: "error", cache: "no-store" });
  const json = await response.text();
  if (!response.ok) {
    const failure = z.object({ error: z.string(), rejectedRequestId: z.uuid().optional() }).parse(JSON.parse(json));
    if (response.status === 409 && failure.rejectedRequestId !== undefined) throw new StaleRequest(failure.rejectedRequestId, failure.error);
    throw new Error(failure.error);
  }
  return json;
}

function lock(): void {
  current = null;
  refreshButton.disabled = true;
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) button.disabled = true;
  element("error", HTMLElement).hidden = true;
}

function display(view: LocalSnapshot): void {
  render(view);
  if (view.busy) text("action-result", "Operation in progress. Refresh the recorded view later.");
  else if (view.failure === null) current = view;
}

const uncertain = "Action result unknown. Do not repeat it. Refresh the cached view to check the receipt.";

async function refresh(): Promise<void> {
  if (refreshButton.disabled) return;
  lock();
  try {
    const json = await request("/api/snapshot", { method: "GET" });
    const view = cachedViewSchema.parse(JSON.parse(json));
    if (!("runId" in view)) { render(view); return; }
    if (runId !== null && view.runId !== runId) throw new Error("Local stand restarted. Review any previous receipts before reloading.");
    runId = view.runId;
    const pending = recalled(runId);
    if (pending !== null) {
      text("action-result", uncertain);
      if (view.busy || view.failure !== null || (view.revision !== pending.revision && view.lastRequestId !== pending.requestId)) {
        render({ ...view, availableActions: [] });
        if (!view.busy && view.failure === null) showError("Another action is recorded. Review the retained receipts before continuing.");
        return;
      }
      text("action-result", reconcile(view, view, pending));
      sessionStorage.removeItem(runId);
    }
    display(view);
  } finally { refreshButton.disabled = false; }
}

async function execute(action: Action): Promise<void> {
  if (current === null || !current.availableActions.includes(action.action)) return;
  if ("amount" in action) amountValue(action.amount);
  const submitted = { runId: current.runId, revision: current.revision, requestId: crypto.randomUUID(), action };
  const pending = remember(submitted, current);
  lock();
  text("action-result", `Running ${action.action}… wait for the actual receipt.`);
  try {
    const json = await request("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(submitted) });
    const view = localSnapshotSchema.parse(JSON.parse(json));
    if (view.busy) throw new Error("Action is still in progress.");
    text("action-result", recordedOutcome(view, view, pending));
    sessionStorage.removeItem(submitted.runId);
    display(view);
  } catch (error) {
    if (error instanceof StaleRequest && error.requestId === submitted.requestId) {
      sessionStorage.removeItem(submitted.runId);
      text("action-result", "This view is out of date. Action not admitted. Use Refresh cached view to continue.");
      return;
    }
    text("action-result", uncertain);
    throw error;
  } finally { refreshButton.disabled = false; }
}

for (const action of ["create", "fund", "inspect", "revoke"] as const) {
  element(action, HTMLButtonElement).addEventListener("click", (): void => {
    if (action === "revoke" && !window.confirm("Permanently revoke this local test grant? This cannot be undone.")) return;
    void execute({ action }).catch((error: Error): void => showError(error.message));
  });
}
for (const action of ["pay", "withdraw"] as const) {
  element(`${action}-form`, HTMLFormElement).addEventListener("submit", (event: SubmitEvent): void => {
    event.preventDefault();
    void execute({ action, amount: element(`${action}-amount`, HTMLInputElement).value }).catch((error: Error): void => showError(error.message));
  });
}
refreshButton.addEventListener("click", (): void => { void refresh().catch((error: Error): void => showError(error.message)); });
void refresh().catch((error: Error): void => showError(error.message));
