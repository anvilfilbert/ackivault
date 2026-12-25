import { z } from "zod";
import { hostedSnapshotSchema, publicFaultSchema, type HostedSnapshot, type PublicFault } from "../src/hosted-model.js";
import { type Action, type Submission } from "../src/model.js";
import { element, text, render, showError } from "./render.js";
import { recalled, reconcile, recordedOutcome, remember, type Pending } from "./reconcile.js";
let current: HostedSnapshot | null = null;
let pending: Pending | null = null;
let changedRun = false;
let locked = true;
let requesting = false;
class ResponseFailure extends Error {
  readonly fault: PublicFault | null;
  constructor(message: string, fault: PublicFault | null) { super(message); this.name = "ResponseFailure"; this.fault = fault; }
}
async function request(url: string, options: RequestInit): Promise<HostedSnapshot> {
  let response: Response;
  try { response = await fetch(url, { ...options, redirect: "error", cache: "no-store" }); }
  catch (error) { if (!(error instanceof Error)) throw error; throw new ResponseFailure("Connection lost. The action result is unknown; refresh the recorded view without repeating it.", null); }
  if (!(response.headers.get("content-type") ?? "").startsWith("application/json")) throw new ResponseFailure("Sign in again, then refresh the recorded view. The action result is unknown; do not repeat it.", null);
  try {
    const value: string = await response.text();
    if (!response.ok) { const fault = z.object({ error: publicFaultSchema }).parse(JSON.parse(value)).error; throw new ResponseFailure(`${fault.message} Reference ${fault.diagnosticId}`, fault); }
    return hostedSnapshotSchema.parse(JSON.parse(value));
  } catch (error) {
    if (error instanceof ResponseFailure) throw error;
    if (!(error instanceof Error)) throw error;
    throw new ResponseFailure("The response could not be verified. The action result is unknown; refresh without repeating it.", null);
  }
}
function disableActions(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) button.disabled = true;
}
function display(view: HostedSnapshot): void {
  render(view.snapshot);
  element("hosted-session", HTMLElement).hidden = false;
  text("hosted-run", view.runId);
  text("source-label", "Private hosted AVM laboratory · test funds only");
  text("source-detail", "This test uses local funds. No wallet or DEX.DO account is connected.");
  text("hosted-state", changedRun ? "Server restarted — reload to begin a fresh test session." : view.state === "ready" ? "Current test session" : `Session ${view.state}`);
  if (locked || requesting || pending !== null || changedRun || view.state !== "ready") disableActions();
}
async function refresh(): Promise<void> {
  if (requesting) return;
  requesting = true;
  disableActions();
  element("refresh", HTMLButtonElement).disabled = true;
  try { await readSnapshot(); }
  finally {
    requesting = false;
    element("refresh", HTMLButtonElement).disabled = false;
    if (current !== null) display(current);
  }
}
async function readSnapshot(): Promise<void> {
  const view = await request("/api/snapshot", { method: "GET" });
  if (current !== null && current.runId !== view.runId) changedRun = true;
  if (!changedRun) {
    pending = recalled(view.runId);
    if (pending !== null && view.state === "ready" && view.fault === null) {
      text("hosted-outcome", reconcile(view, view.snapshot, pending));
      sessionStorage.removeItem(view.runId);
      pending = null;
    }
  }
  locked = false;
  current = view;
  if (pending === null && !changedRun && view.state === "ready") element("error", HTMLElement).hidden = true;
}
async function execute(action: Action): Promise<void> {
  if (current === null || changedRun || pending !== null || locked || requesting || current.state !== "ready") return;
  const submitted: Submission = { runId: current.runId, requestId: crypto.randomUUID(), revision: current.revision, action };
  pending = remember(submitted, current.snapshot);
  requesting = true; disableActions(); element("refresh", HTMLButtonElement).disabled = true;
  element("error", HTMLElement).hidden = true; text("hosted-outcome", `Running ${action.action}; waiting for a verified recorded outcome.`);
  try {
    const view = await request("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(submitted) });
    if (view.state !== "ready" || view.fault !== null) throw new ResponseFailure("Action did not complete. Review the recorded view.", null);
    text("hosted-outcome", recordedOutcome(view, view.snapshot, pending));
    sessionStorage.removeItem(submitted.runId);
    pending = null; current = view;
  } catch (error) {
    locked = true;
    if (!(error instanceof ResponseFailure)) throw error;
    if (error.fault?.code === "STALE_REVISION" && error.fault.rejectedRequestId === submitted.requestId) {
      sessionStorage.removeItem(submitted.runId);
      pending = null;
      text("hosted-outcome", "This view is out of date. Action not admitted. Use Refresh cached view to continue.");
      return;
    }
    // An auth denial can describe an invisible transport retry after the original request executed.
    if (error.fault?.code === "STALE_RUN") changedRun = true;
    showError(error.message);
    text("hosted-outcome", "Action result unknown. Do not repeat it. Sign in if needed, then refresh only the recorded view.");
  } finally {
    requesting = false; element("refresh", HTMLButtonElement).disabled = false;
    if (current !== null) display(current);
  }
}
for (const action of ["create", "fund", "inspect", "revoke"] as const) {
  element(action, HTMLButtonElement).addEventListener("click", (): void => {
    if (action === "revoke" && !window.confirm("Permanently revoke this test grant? This cannot be undone.")) return;
    void execute({ action }).catch(showUnexpected);
  });
}
for (const action of ["pay", "withdraw"] as const) {
  element(`${action}-form`, HTMLFormElement).addEventListener("submit", (event: SubmitEvent): void => {
    event.preventDefault(); void execute({ action, amount: element(`${action}-amount`, HTMLInputElement).value }).catch(showUnexpected);
  });
}
function showUnexpected(error: Error): void {
  locked = true; disableActions();
  showError(error instanceof ResponseFailure ? error.message : "The console response could not be verified. Refresh without repeating an action.");
}
disableActions();
element("refresh", HTMLButtonElement).addEventListener("click", (): void => { void refresh().catch(showUnexpected); });
void refresh().catch(showUnexpected);
