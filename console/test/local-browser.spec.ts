import { expect, test } from "@playwright/test";
import { createLiveServer, listen } from "../src/http.js";
import { LocalStand } from "../src/stand.js";
import { browserInput } from "./browser-fixture.js";
import { closeServer } from "./hosted-client.js";
import { nativeStandConfig } from "./stand-config.js";

test("a lost local payment response locks actions until a read-only refresh verifies delivery", async ({ page }): Promise<void> => {
  const stand = new LocalStand(await nativeStandConfig({
    sdkRoot: browserInput("ACKIVAULT_SDK_ROOT"), vaultArtifacts: browserInput("ACKIVAULT_VAULT_ARTIFACTS"),
    receiptArtifacts: browserInput("ACKIVAULT_RECEIPT_ARTIFACTS"), stateParent: browserInput("ACKIVAULT_CONSOLE_STATE"),
  }));
  const server = createLiveServer(stand);
  const origin = `http://127.0.0.1:${await listen(server, 0)}`;
  try {
    await page.goto(origin);
    await page.getByTestId("create").click();
    await page.getByTestId("fund").click();
    await expect(page.getByTestId("pay")).toBeEnabled();
    let submissions = 0;
    await page.route("**/api/action", async (route): Promise<void> => {
      submissions++;
      const result = await route.fetch({ headers: { ...route.request().headers(), origin } });
      expect(result.status()).toBe(200);
      await route.abort("connectionfailed");
    });
    await page.getByTestId("pay").click();
    await expect(page.getByTestId("action-result")).toContainText("unknown");
    await expect(page.getByTestId("pay")).toBeDisabled();
    await expect(page.getByTestId("inspect")).toBeDisabled();
    await page.getByTestId("refresh").click();
    await expect(page.getByTestId("action-result")).toContainText("pay recorded · Accepted");
    await expect(page.getByTestId("pay")).toBeEnabled();
    await expect(page.getByTestId("received")).toHaveText("10");
    expect(submissions).toBe(1);
    expect(stand.snapshot().delivery).toEqual({ received: "10", count: "1" });
  } finally { await stand.shutdown(); await closeServer(server); }
});
