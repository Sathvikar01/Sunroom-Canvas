const { test, expect } = require("@playwright/test");

function currentRoomCode(page) {
  return new URL(page.url()).searchParams.get("room");
}

test.describe("Sunroom Canvas collaboration", () => {
  test("creates a new board with a stable room code and share link", async ({ page }) => {
    await page.goto("/");

    await page.click("#newBoardButton");
    await expect(page.locator("#canvasPanel")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("#statusText")).toContainText("Connected", { timeout: 10000 });

    const canvasBox = await page.locator("#canvasViewport").boundingBox();
    expect(canvasBox).toBeTruthy();

    await page.click('[data-tool="draw"]');
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.3, canvasBox.y + canvasBox.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.6, canvasBox.y + canvasBox.height * 0.6, { steps: 10 });
    await page.mouse.up();

    await page.waitForTimeout(500);

    const roomCode = currentRoomCode(page);
    await page.click("#openShareButton");
    const shareLink = await page.locator("#shareLinkInput").inputValue();

    expect(roomCode).toMatch(/^[A-Z2-9]{6}$/);
    expect(shareLink).toContain(`room=${roomCode}`);
    await expect(page).toHaveURL(/board=.*room=/);
    await page.click("#doneShareButton");

    await page.click("#backToDashboardButton");
    await expect(page.locator("#dashboardPanel")).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(2000);

    await page.locator(".board-card:not(.board-card-create)").first().click();
    await expect(page).toHaveURL(new RegExp(`room=${roomCode}`), { timeout: 10000 });
  });

  test("joins a room from a second browser tab and syncs a note in real time", async ({ browser, page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible({ timeout: 10000 });

    const roomCode = currentRoomCode(page);
    expect(roomCode).toBeTruthy();
    await page.click("#doneShareButton");

    const page2 = await browser.newPage();
    await page2.goto("/");
    await page2.fill("#roomCodeInput", roomCode || "");
    await page2.click("#joinRoomButton");
    await expect(page2.locator("#canvasPanel")).toBeVisible({ timeout: 10000 });
    await expect(page2).toHaveURL(new RegExp(`room=${roomCode}`));

    await expect(page.locator("#presenceSummaryCount")).toContainText("2", { timeout: 10000 });
    await expect(page2.locator("#presenceSummaryCount")).toContainText("2", { timeout: 10000 });

    await page.click('[data-tool="note"]');
    await page.locator("#canvasViewport").click({ position: { x: 220, y: 220 } });

    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(1, { timeout: 10000 });
    await expect(page2.locator(".sticky-note.canvas-item")).toHaveCount(1, { timeout: 10000 });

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
    await expect(page.locator(".canvas-shape.canvas-item")).toHaveCount(4);
    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(8);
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
    await expect(page.locator("#inspectorPanel")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#inspectorTitle")).toHaveText("Note");

    await page.locator('#inspectorContent [data-field="title"]').fill("Updated note");
    await page.locator('#inspectorContent [data-field="body"]').fill("Inspector driven content");

    await expect(page.locator(".sticky-note.canvas-item h3")).toContainText("Updated note");
    await expect(page.locator(".sticky-note.canvas-item p")).toContainText("Inspector driven content");
  });

  test("shows closable shape inspector panels while keeping arrow and line direction", async ({ page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await page.click("#doneShareButton");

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

    await expect(page.locator("#inspectorPanel")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#inspectorTitle")).toHaveText("Arrow");
    await page.click("#inspectorCloseButton");
    await expect(page.locator("#inspectorPanel")).toBeHidden();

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
    await expect(page.locator("#inspectorPanel")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#inspectorTitle")).toHaveText("Arrow");
    await page.click("#inspectorCloseButton");
    await expect(page.locator("#inspectorPanel")).toBeHidden();

    await page.locator(".canvas-shape.canvas-item").nth(1).click();
    await expect(page.locator("#inspectorPanel")).toBeVisible({ timeout: 5000 });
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

  test("hides the empty-state overlay after the first local canvas item", async ({ page }) => {
    await page.goto("/");
    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await page.click("#doneShareButton");

    await expect(page.locator("#canvasEmptyState")).toBeVisible();
    await page.click('[data-tool="note"]');
    await page.locator("#canvasViewport").click({ position: { x: 220, y: 220 } });

    await expect(page.locator(".sticky-note.canvas-item")).toHaveCount(1);
    await expect(page.locator("#canvasEmptyState")).toBeHidden();

    await page.click("#shapeToolButton");
    await page.click('[data-shape="line"]');
    const canvasBox = await page.locator("#canvasViewport").boundingBox();
    expect(canvasBox).toBeTruthy();
    await page.mouse.move(canvasBox.x + 560, canvasBox.y + 420);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + 760, canvasBox.y + 280);
    await page.mouse.up();

    await expect(page.locator('.canvas-shape.canvas-item[data-shape-kind="line"]')).toHaveCount(1);
  });

  test("exercises dashboard and canvas controls without browser or request errors", async ({ page }) => {
    const pageErrors = [];
    const requestFailures = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("requestfailed", (request) => requestFailures.push(`${request.method()} ${request.url()}`));

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");

    await page.click("#settingsButton");
    await expect(page.locator("#toast")).toContainText("PUBLIC_ORIGIN");
    await page.click("#helpButton");
    await expect(page.locator("#helpPanel")).toBeVisible();
    await page.click("#closeHelpButton");
    await expect(page.locator("#helpPanel")).toBeHidden();

    await page.click('.topnav a[data-view="templates"]');
    await expect(page.locator("#templateLibrarySection")).toBeVisible();
    await page.click('[data-template-filter="agile"]');
    await expect(page.locator('.template-card:has-text("Starter board for agile")')).toHaveCount(2);
    await page.click('.topnav a[data-view="archives"]');
    await expect(page.locator("#boardHeading")).toHaveText("Archived Boards");
    await page.click('.topnav a[data-view="dashboard"]');
    await page.click('[data-board-filter="favorites"]');
    await expect(page.locator('[data-board-filter="favorites"]')).toHaveClass(/chip-active/);
    await page.selectOption("#boardSortSelect", "alphabetical");
    await page.click("#listViewButton");
    await expect(page.locator("#boardsGrid")).toHaveClass(/list-view/);
    await page.click("#gridViewButton");
    await expect(page.locator("#boardsGrid")).not.toHaveClass(/list-view/);

    await page.click("#createRoomButton");
    await expect(page.locator("#canvasPanel")).toBeVisible();
    await expect(page.locator("#sharePanel")).toBeVisible();
    await expect(page.locator("#statusText")).toContainText("Connected", { timeout: 10000 });
    await page.click("#copyShareCodeButton");
    await expect(page.locator("#shareCopyFeedback")).toContainText("Room code copied");
    await page.click("#doneShareButton");

    await page.click("#clusterSummaryButton");
    await expect(page.locator("#serverInfoPanel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#serverInfoPanel")).toBeHidden();

    await page.click('[data-tool="draw"]');
    await expect(page.locator("#drawDock")).toBeVisible();
    await page.click('[data-draw-color="#2a7b73"]');
    await page.locator("#drawWidthRangeInput").fill("6");
    await page.click('[data-tool="note"]');
    await expect(page.locator("#noteDock")).toBeVisible();
    await page.click('[data-note-color="#f6f0a7"]');
    await page.click('[data-tool="text"]');
    await expect(page.locator("#textDock")).toBeVisible();
    await page.click('[data-text-color="#5560d7"]');
    await page.locator("#textSizeRangeInput").fill("24");
    await page.click("#shapeToolButton");
    await expect(page.locator("#shapeSubmenu")).toBeVisible();
    await page.click('[data-shape="circle"]');
    await page.click('[data-tool="image"]');
    await expect(page.locator("#imageDock")).toBeVisible();
    await page.click("#dropImageHintButton");
    await expect(page.locator("#toast")).toContainText("Drop an image anywhere");
    await page.click('[data-tool="hand"]');

    await page.click("#zoomInButton");
    await expect(page.locator("#zoomValue")).toHaveText("110%");
    await page.click("#zoomOutButton");
    await expect(page.locator("#zoomValue")).toHaveText("99%");
    await page.click("#zoomResetButton");
    await expect(page.locator("#zoomValue")).toHaveText("100%");

    await page.click("#saveTemplateButton");
    await expect(page.locator("#modalOverlay")).toBeVisible();
    await page.click("#modalCloseButton");
    await page.click("#backToDashboardButton");
    await expect(page.locator("#dashboardPanel")).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(requestFailures).toEqual([]);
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

    await page.click("#doneShareButton");
    await page.click("#canvasOverflowButton");
    await expect(page.locator("#topbarOverflowMenu")).toBeVisible();
    await page.click("#overflowSettingsButton");
    await expect(page.locator("#toast")).toContainText("Server connection details");
    await page.click("#canvasOverflowButton");
    await page.click("#overflowHelpButton");
    await expect(page.locator("#helpPanel")).toBeVisible();
    await page.click("#doneHelpButton");
    await page.click("#canvasOverflowButton");
    await page.click("#overflowSaveTemplateButton");
    await expect(page.locator("#modalOverlay")).toBeVisible();
    await page.click("#modalCloseButton");

    const toolbarBox = await page.locator("#toolbar").boundingBox();
    expect(toolbarBox).toBeTruthy();
    expect(toolbarBox.y).toBeGreaterThan(700);

    await page.click("#backToDashboardButton");
    await expect(page.locator("#dashboardPanel")).toBeVisible();
    await page.click("#dashboardOverflowButton");
    await expect(page.locator("#topbarOverflowMenu")).toBeVisible();
    await page.click("#overflowHelpButton");
    await expect(page.locator("#helpPanel")).toBeVisible();
    await page.click("#doneHelpButton");
  });
});
