const { test, expect } = require("@playwright/test");

function currentRoomCode(page) {
  return new URL(page.url()).searchParams.get("room");
}

async function sampleGridEnergy(page, xRatio = 0.5, yRatio = 0.5) {
  return page.locator("#canvasGrid").evaluate(
    (canvas, point) => {
      const ctx = canvas.getContext("2d");
      const sampleX = Math.max(0, Math.floor(canvas.width * point.xRatio) - 3);
      const sampleY = Math.max(0, Math.floor(canvas.height * point.yRatio) - 3);
      const data = ctx.getImageData(sampleX, sampleY, 6, 6).data;
      return Array.from(data).reduce((total, value) => total + value, 0);
    },
    { xRatio, yRatio }
  );
}

test.describe("Sunroom Canvas collaboration", () => {
  test("creates a new board with a stable room code and share link", async ({ page }) => {
    await page.goto("/");

    await page.click("#newBoardButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await expect(page.locator("#roomInfoPanel")).toHaveCount(0);
    await expect(page.locator("#statusText")).toContainText("Connected");

    const canvasBox = await page.locator("#canvasViewport").boundingBox();
    expect(canvasBox).toBeTruthy();
    const idleGridEnergy = await sampleGridEnergy(page, 0.55, 0.35);
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.55, canvasBox.y + canvasBox.height * 0.35);
    await page.waitForTimeout(180);
    const activeGridEnergy = await sampleGridEnergy(page, 0.55, 0.35);
    expect(activeGridEnergy).not.toBe(idleGridEnergy);

    const roomCode = currentRoomCode(page);
    await page.click("#openShareButton");
    const shareLink = await page.locator("#shareLinkInput").inputValue();

    expect(roomCode).toMatch(/^[A-Z2-9]{6}$/);
    expect(shareLink).toContain(`room=${roomCode}`);
    await expect(page).toHaveURL(/board=.*room=/);
    await page.click("#doneShareButton");

    await page.click("#backToDashboardButton");
    await expect(page.locator("#dashboardPanel")).toBeVisible();
    await page.waitForTimeout(1500);

    await page.locator(".board-card:not(.board-card-create)").first().click();
    await expect(page).toHaveURL(new RegExp(`room=${roomCode}`));
  });

  test("joins a room from a second browser tab and syncs a note in real time", async ({ browser, page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();

    const roomCode = currentRoomCode(page);
    expect(roomCode).toBeTruthy();
    await page.click("#doneShareButton");

    const page2 = await browser.newPage();
    await page2.goto("/");
    await page2.fill("#roomCodeInput", roomCode || "");
    await page2.click("#joinRoomButton");
    await expect(page2.locator("#canvasPanel")).toBeVisible();
    await expect(page2).toHaveURL(new RegExp(`room=${roomCode}`));

    await expect(page.locator("#presenceSummaryCount")).toContainText("2");
    await expect(page2.locator("#presenceSummaryCount")).toContainText("2");

    await page.click('[data-tool="note"]');
    await page.locator("#canvasViewport").click({ position: { x: 220, y: 220 } });

    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(1);
    await expect(page2.locator(".sticky-note.canvas-item")).toHaveCount(1);

    await page2.close();
  });

  test("shows an error when a room code does not exist", async ({ page }) => {
    await page.goto("/");
    await page.fill("#roomCodeInput", "ZZZZZZ");
    await page.click("#joinRoomButton");

    await expect(page.locator("#toast")).toContainText("Room not found");
    await expect(page.locator("#dashboardPanel")).toBeVisible();
  });

  test("undo and redo sync board history across connected collaborators", async ({ browser, page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await page.click("#doneShareButton");

    const roomCode = currentRoomCode(page);
    const page2 = await browser.newPage();
    await page2.goto("/");
    await page2.fill("#roomCodeInput", roomCode || "");
    await page2.click("#joinRoomButton");
    await expect(page2.locator("#canvasPanel")).toBeVisible();

    await page.click('[data-tool="note"]');
    await page.locator("#canvasViewport").click({ position: { x: 240, y: 240 } });
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(1);
    await expect(page2.locator(".sticky-note.canvas-item")).toHaveCount(1);

    await page.click("#undoButton");
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(0);
    await expect(page2.locator(".sticky-note.canvas-item")).toHaveCount(0);

    await page.click("#redoButton");
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(1);
    await expect(page2.locator(".sticky-note.canvas-item")).toHaveCount(1);

    await page2.close();
  });

  test("viewer access blocks board edits for new collaborators", async ({ browser, page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    const roomCode = currentRoomCode(page);

    await page.selectOption("#shareRoleSelect", "viewer");
    await expect(page.locator("#permissionBadge")).toHaveText("Owner");
    await page.click("#doneShareButton");

    const page2 = await browser.newPage();
    await page2.goto("/");
    await page2.fill("#roomCodeInput", roomCode || "");
    await page2.click("#joinRoomButton");
    await expect(page2.locator("#canvasPanel")).toBeVisible();
    await expect(page2.locator("#permissionBadge")).toHaveText("Viewer");

    await page2.click('[data-tool="note"]');
    await page2.locator("#canvasViewport").click({ position: { x: 260, y: 260 } });
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(0);
    await expect(page2.locator(".sticky-note.canvas-item")).toHaveCount(0);

    await page2.close();
  });

  test("creates a board from the template library and seeds the canvas", async ({ page }) => {
    await page.goto("/");
    await page.click('.topnav a[data-view="templates"]');
    await expect(page.locator("#templateLibrarySection")).toBeVisible();

    await page.locator('.template-card:has-text("Kanban Board")').click();
    await page.click("#useSelectedTemplateButton");

    await expect(page.locator("#canvasPanel")).toBeVisible();
    await expect(page.locator(".canvas-shape.canvas-item")).toHaveCount(3);
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(3);
  });

  test("filters favorites and archives boards from the dashboard", async ({ page }) => {
    await page.goto("/");
    await page.click("#newBoardButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();

    await page.click("#backToDashboardButton");
    await expect(page.locator("#dashboardPanel")).toBeVisible();
    await page.waitForTimeout(1500);

    await expect(page.locator(".board-card:not(.board-card-create)").first()).toBeVisible();
    await page.locator('.board-card:not(.board-card-create) [data-board-action="favorite"]').first().click();

    await page.click('[data-board-filter="favorites"]');
    await expect(page.locator(".board-card:not(.board-card-create)").first()).toBeVisible();

    await page.locator('.board-card:not(.board-card-create) [data-board-action="archive"]').first().click();
    await page.click('.topnav a[data-view="archives"]');
    await expect(page.locator(".board-card:not(.board-card-create)").first()).toBeVisible();
  });

  test("updates note content from the inspector", async ({ page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await page.click("#doneShareButton");

    await expect(page.locator("#inspectorPanel")).toBeHidden();

    await page.click('[data-tool="note"]');
    await page.locator("#canvasViewport").click({ position: { x: 220, y: 220 } });
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(1);
    await page.locator(".sticky-note.canvas-item").first().click();

    await expect(page.locator("#inspectorTitle")).toHaveText("Sticky note");
    await page.locator('#inspectorContent [data-field="title"]').fill("Updated note");
    await page.locator('#inspectorContent [data-field="body"]').fill("Inspector driven content");

    await expect(page.locator(".sticky-note.canvas-item h3")).toContainText("Updated note");
    await expect(page.locator(".sticky-note.canvas-item p")).toContainText("Inspector driven content");
  });

  test("shows closable draw and shape inspector panels while keeping arrow and line direction", async ({ page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await page.click("#doneShareButton");

    await expect(page.locator("#inspectorPanel")).toBeHidden();

    await page.click('[data-tool="draw"]');
    await expect(page.locator("#inspectorPanel")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Draw style");
    await page.click("#inspectorCloseButton");
    await expect(page.locator("#inspectorPanel")).toBeHidden();

    const canvasBox = await page.locator("#canvasViewport").boundingBox();
    expect(canvasBox).toBeTruthy();

    await page.click("#shapeToolButton");
    await page.click('[data-shape="arrow"]');
    await page.mouse.move(canvasBox.x + 220, canvasBox.y + 360);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + 420, canvasBox.y + 220);
    await page.mouse.up();
    await expect(page.locator(".canvas-shape.canvas-item")).toHaveCount(1);

    await page.click("#shapeToolButton");
    await page.click('[data-shape="line"]');
    await page.mouse.move(canvasBox.x + 560, canvasBox.y + 420);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + 760, canvasBox.y + 280);
    await page.mouse.up();

    await expect(page.locator(".canvas-shape.canvas-item")).toHaveCount(2);

    const arrowSvgLine = page.locator(".canvas-shape.canvas-item").nth(0).locator("svg line");
    const arrowLine = await arrowSvgLine.evaluate((node) => ({
      x1: Number(node.getAttribute("x1")),
      y1: Number(node.getAttribute("y1")),
      x2: Number(node.getAttribute("x2")),
      y2: Number(node.getAttribute("y2")),
    }));
    expect(arrowLine.y1).not.toBe(arrowLine.y2);

    await page.locator(".canvas-shape.canvas-item").nth(0).click();
    await expect(page.locator("#inspectorPanel")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Arrow");
    await page.click("#inspectorCloseButton");
    await expect(page.locator("#inspectorPanel")).toBeHidden();

    await page.locator(".canvas-shape.canvas-item").nth(1).click();
    await expect(page.locator("#inspectorPanel")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Line");

    const lineSvgLine = page.locator(".canvas-shape.canvas-item").nth(1).locator("svg line");
    const straightLine = await lineSvgLine.evaluate((node) => ({
      x1: Number(node.getAttribute("x1")),
      y1: Number(node.getAttribute("y1")),
      x2: Number(node.getAttribute("x2")),
      y2: Number(node.getAttribute("y2")),
    }));
    expect(straightLine.y1).not.toBe(straightLine.y2);
  });

  test("shows mobile toolbar behavior and share copy feedback", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.click("#createRoomButton");

    await expect(page.locator("#sharePanel")).toBeVisible();
    await expect(page.locator("#canvasOverflowButton")).toBeVisible();

    await page.click("#copyShareCodeButton");
    await expect(page.locator("#copyShareCodeButton")).toHaveText("Copied");
    await expect(page.locator("#shareCopyFeedback")).toContainText("Room code copied");

    const toolbarBox = await page.locator("#toolbar").boundingBox();
    expect(toolbarBox).toBeTruthy();
    expect(toolbarBox.y).toBeGreaterThan(700);
  });
});
