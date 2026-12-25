import { z } from "zod";
import { evidenceSnapshotSchema, localActionSchema, localSnapshotSchema, type LocalSnapshot } from "../src/local-model.js";
import { amountValue, statusLabel, type Action } from "../src/model.js";
import { element, text, render, showError } from "./render.js";

const cachedViewSchema = z.union([localSnapshotSchema, evidenceSnapshotSchema]);
const pendingSchema = localActionSchema.extend({ activityCount: z.number().int().nonnegative() });
type Pending = z.infer<typeof pendingSchema>;
const refreshButton = element("refresh", HTMLButtonElement);
let current: LocalSnapshot | null = null;
let runId: string | null = null;

async function request(url: string, options: RequestInit): Promise<string> {
  const response = await fetch(url, { ...options, redirect: "error", cache: "no-store" });
  const json = await response.text();
  if (!response.ok) throw new Error(z.object({ error: z.string() }).parse(JSON.parse(json)).error);
  return json;
}

function lock(): void {
  current = null;
  refreshButton.disabled = true;
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) button.disabled = true;
  element("error", HTMLElement).hidden = true;
}

function recordedOutcome(view: LocalSnapshot, pending: Pending): string {
  if (view.runId !== pending.runId || view.busy || view.failure !== null ||
      view.revision !== pending.revision + 1 || view.lastRequestId !== pending.requestId) {
    throw new Error("No completed result matches this request. Check the retained receipts.");
  }
  const { action } = pending;
  const method = action.action === "fund" ? "stand.forward_deposit" : action.action === "create" ? "ackivault.inspect" : `ackivault.${action.action}`;
  const receipt = view.activity[pending.activityCount];
  if (receipt?.action !== method || ("amount" in action && receipt.amount !== action.amount)) {
    throw new Error("The new receipt does not match the submitted action.");
  }
  return `${action.action} recorded · ${statusLabel(receipt.statusCode)}`;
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
    const stored = sessionStorage.getItem(runId);
    if (stored !== null) {
      text("action-result", uncertain);
      const pending = pendingSchema.parse(JSON.parse(stored));
      if (view.busy || view.failure !== null || (view.revision !== pending.revision && view.lastRequestId !== pending.requestId)) {
        render({ ...view, availableActions: [] });
        if (!view.busy && view.failure === null) showError("Another action is recorded. Review the retained receipts before continuing.");
        return;
      }
      // A delayed request still needs this exact revision, so it cannot execute alongside a new submission.
      const outcome = view.revision === pending.revision ? "No action admitted in this view." : recordedOutcome(view, pending);
      text("action-result", `${outcome} Nothing was resent.`);
      sessionStorage.removeItem(runId);
    }
    display(view);
  } finally { refreshButton.disabled = false; }
}

async function execute(action: Action): Promise<void> {
  if (current === null || !current.availableActions.includes(action.action)) return;
  if ("amount" in action) amountValue(action.amount);
  const submitted = { runId: current.runId, revision: current.revision, requestId: crypto.randomUUID(), action };
  const pending: Pending = { ...submitted, activityCount: current.activity.length };
  sessionStorage.setItem(submitted.runId, JSON.stringify(pending));
  lock();
  text("action-result", `Running ${action.action}… wait for the actual receipt.`);
  try {
    const json = await request("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(submitted) });
    const view = localSnapshotSchema.parse(JSON.parse(json));
    text("action-result", recordedOutcome(view, pending));
    sessionStorage.removeItem(submitted.runId);
    display(view);
  } catch (error) {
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
