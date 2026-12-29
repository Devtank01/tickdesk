import { expect, test } from "@playwright/test";

test("TickDesk live workspace, ambiguity check, trade review & secondary pages", async ({
  page,
}, testInfo) => {
  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => consoleErrors.push(err.message));

  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByText("TickDesk")).toBeVisible();

  const isMobile = testInfo.project.name.includes("mobile");
  if (isMobile) {
    await page.getByRole("button", { name: "Toggle Strategy Studio" }).click();
  }

  // 1. Ambiguous prompt triggers clarification blocker
  const editor = page.locator("#strategy-english-input");
  await expect(editor).toBeVisible();
  await editor.fill("Buy after a liquidity sweep at mid");
  await page.getByRole("button", { name: "Analyze rules" }).first().click();
  await expect(page.getByText("Clarification needed before running")).toBeVisible();

  // 1b. Verify Start/End date range picker (Custom dates / Month / Year)
  if (!isMobile) {
    await page.getByRole("button", { name: "Select backtest date range" }).click();
    await expect(page.getByRole("dialog", { name: "Backtest date range picker" })).toBeVisible();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await expect(page.getByRole("button", { name: "Jan", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Year", exact: true }).click();
    await expect(page.getByRole("button", { name: /2026/ })).toBeVisible();
    await page.screenshot({
      path: `test-results/screenshots/${testInfo.project.name}-daterange.png`,
      fullPage: false,
    });
    await page.locator(".fixed.inset-0.z-40").click({ position: { x: 20, y: 20 } });
  }

  // 1c. Verify TradingView-style Indicators popover + Eye toggles + Strategy Studio strip
  if (!isMobile) {
    await page.getByRole("button", { name: "Indicators", exact: true }).click();
    const indDialog = page.getByRole("dialog", { name: "Chart indicators" });
    await expect(indDialog).toBeVisible();
    await page.getByLabel("EMA Fast period").fill("12");
    await page.getByRole("button", { name: "Toggle EMA Fast" }).click();
    await page.getByRole("button", { name: "Toggle Wilder RSI" }).click();
    await expect(page.getByRole("button", { name: "Toggle EMA Fast" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(page.getByRole("button", { name: "Toggle Wilder RSI" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.waitForTimeout(250);
    await page.screenshot({
      path: `test-results/screenshots/${testInfo.project.name}-indicators.png`,
      fullPage: false,
    });
    await page.locator(".fixed.inset-0.z-40").click({ position: { x: 20, y: 20 } });

    // Floating chart pill hides indicator when clicked
    const emaPill = page.getByRole("button", { name: "EMA 12", exact: true }).first();
    if (await emaPill.isVisible()) {
      await emaPill.click();
    }

    // Strategy Studio strip directly above Confirm & run toggles overlays cleanly
    const studioStrip = page.getByRole("group", { name: "Chart indicators and overlays" });
    await expect(studioStrip).toBeVisible();
    const fvgToggle = studioStrip.getByRole("button", { name: "FVG" });
    await expect(fvgToggle).toHaveAttribute("aria-pressed", "true");
    await fvgToggle.click();
    await expect(fvgToggle).toHaveAttribute("aria-pressed", "false");
    await fvgToggle.click();
    await expect(fvgToggle).toHaveAttribute("aria-pressed", "true");
  }

  // 2. Switch to synthetic acceptance demo fixture so E2E is deterministic offline/online
  await page.getByRole("button", { name: "Examples" }).click();
  await page.getByRole("button", { name: /Sweep \+ FVG/i }).click();
  await page.getByRole("button", { name: "Confirm & run" }).click();

  await expect(page.getByText("Closing balance")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Equity curve")).toBeVisible();
  await page.waitForTimeout(350);

  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}-overview.png`,
    fullPage: false,
  });

  // 3. Trades tab -> Trade review timeline
  if (isMobile) {
    await page.getByRole("button", { name: "Close panel" }).first().click().catch(() => {});
  }
  await page.getByRole("tab", { name: /Trades/i }).click();
  const firstRow = page.locator("tbody tr").first();
  await expect(firstRow).toBeVisible();
  await firstRow.click();
  await expect(page.getByText("Why this trade opened")).toBeVisible();
  await page.waitForTimeout(350);

  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}-trade-review.png`,
    fullPage: false,
  });

  // 3b. Test Full Chart mode + Prev/Next manual trade inspector
  if (!isMobile) {
    await page.getByRole("button", { name: "Expand full chart" }).click();
    await expect(page.getByRole("region", { name: "Manual trade inspector" })).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({
      path: `test-results/screenshots/${testInfo.project.name}-fullscreen.png`,
      fullPage: false,
    });
    await page.getByRole("button", { name: "Previous trade" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("region", { name: "Manual trade inspector" })).toBeHidden();
  }

  // 4. Back to strategy + follow-up diff
  await page.getByRole("button", { name: /Back to strategy/i }).click();
  const followUp = page.getByLabel("Follow-up rule change");
  if (await followUp.isVisible()) {
    await followUp.fill("Change the target to 2R and keep everything else the same");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("Target R multiple")).toBeVisible();
  }

  // 5. Secondary pages render cleanly
  if (!isMobile) {
    await page.getByRole("link", { name: "Strategies" }).click();
    await expect(page.getByText("Strategies & versions")).toBeVisible();
    await page.getByRole("link", { name: "Run history" }).click();
    await expect(page.getByText("Run history & comparison")).toBeVisible();
    await page.getByRole("link", { name: "Data" }).click();
    await expect(page.getByText("Bybit V5 Live Linear Feeds")).toBeVisible();
  }

  expect(consoleErrors).toEqual([]);
});
