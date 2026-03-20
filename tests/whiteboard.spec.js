const { test, expect } = require('@playwright/test');

test.describe('Sunroom Canvas Whiteboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('file:///C:/Users/arsat/Downloads/stitch_board_canvas%20(1)/stitch_board_canvas/final.html');
  });

  test('should load dashboard with boards', async ({ page }) => {
    await expect(page.locator('.brand')).toContainText('Sunroom Canvas');
    await expect(page.locator('.board-card').first()).toBeVisible();
  });

  test('should open canvas when clicking a board', async ({ page }) => {
    await page.click('.board-card:first-child');
    await expect(page.locator('#canvasPanel')).toBeVisible();
    await expect(page.locator('#dashboardPanel')).toBeHidden();
  });

  test('should show toolbar only in canvas view', async ({ page }) => {
    // Toolbar should be hidden on dashboard
    await expect(page.locator('.toolbar')).toHaveCSS('opacity', '0');
    
    // Open canvas
    await page.click('.board-card:first-child');
    
    // Toolbar should be visible in canvas
    await expect(page.locator('.toolbar')).not.toHaveCSS('opacity', '0');
  });

  test('should select different tools', async ({ page }) => {
    await page.click('.board-card:first-child');
    await page.waitForTimeout(1500);
    
    // Take screenshot for debugging
    await page.screenshot({ path: 'test-results/canvas-view.png' });
    
    // Verify we're in canvas view
    const canvasVisible = await page.locator('#canvasPanel').isVisible();
    expect(canvasVisible).toBe(true);
    
    // Click on Select tool
    await page.click('[data-tool="select"]');
    await page.waitForTimeout(500);
    
    // Verify tool was selected by checking button state
    const selectButton = page.locator('[data-tool="select"]');
    await expect(selectButton).toHaveClass(/is-active/);
    
    // Click on Draw tool
    await page.click('[data-tool="draw"]');
    await page.waitForTimeout(500);
    const drawButton = page.locator('[data-tool="draw"]');
    await expect(drawButton).toHaveClass(/is-active/);
    
    // Click on Note tool
    await page.click('[data-tool="note"]');
    await page.waitForTimeout(500);
    const noteButton = page.locator('[data-tool="note"]');
    await expect(noteButton).toHaveClass(/is-active/);
  });

  test('should draw on canvas with draw tool', async ({ page }) => {
    await page.click('.board-card:first-child');
    
    // Ensure draw tool is selected
    await page.click('[data-tool="draw"]');
    
    // Get canvas viewport
    const viewport = page.locator('#canvasViewport');
    const box = await viewport.boundingBox();
    
    // Draw a line
    if (box) {
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 300, { steps: 20 });
      await page.mouse.up();
    }
    
    // Check that a path was created
    const paths = await page.locator('.drawing-layer path').count();
    expect(paths).toBeGreaterThan(0);
  });

  test('should create sticky note with note tool', async ({ page }) => {
    await page.click('.board-card:first-child');
    
    // Select note tool
    await page.click('[data-tool="note"]');
    
    // Get canvas viewport
    const viewport = page.locator('#canvasViewport');
    const box = await viewport.boundingBox();
    
    // Click to create note
    if (box) {
      await page.mouse.click(box.x + 200, box.y + 200);
    }
    
    // Check that a sticky note was created
    const notes = await page.locator('.sticky-note.canvas-item').count();
    expect(notes).toBeGreaterThan(0);
  });

  test('should show shape submenu when clicking shape button', async ({ page }) => {
    await page.click('.board-card:first-child');
    
    // Click shape tool button
    await page.click('#shapeToolButton');
    
    // Submenu should be visible
    await expect(page.locator('#shapeSubmenu')).toBeVisible();
    
    // Should have 4 shape options
    const shapeButtons = await page.locator('.shape-submenu-btn').count();
    expect(shapeButtons).toBe(4);
  });

  test('should create rectangle shape', async ({ page }) => {
    await page.click('.board-card:first-child');
    
    // Select shape tool and rectangle
    await page.click('#shapeToolButton');
    await page.click('[data-shape="rectangle"]');
    
    // Get canvas viewport
    const viewport = page.locator('#canvasViewport');
    const box = await viewport.boundingBox();
    
    // Draw rectangle
    if (box) {
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 250, { steps: 10 });
      await page.mouse.up();
    }
    
    // Check that a shape was created
    const shapes = await page.locator('.canvas-shape.canvas-item').count();
    expect(shapes).toBeGreaterThan(0);
  });

  test('should zoom with controls', async ({ page }) => {
    await page.click('.board-card:first-child');
    
    // Reset zoom first
    await page.click('#zoomResetButton');
    
    // Initial zoom should be around 100%
    await expect(page.locator('#zoomValue')).toContainText('100');
    
    // Click zoom in
    await page.click('#zoomInButton');
    const zoomAfterIn = await page.locator('#zoomValue').textContent();
    expect(parseInt(zoomAfterIn || '0')).toBeGreaterThan(100);
    
    // Click zoom out
    await page.click('#zoomOutButton');
    const zoomAfterOut = await page.locator('#zoomValue').textContent();
    expect(parseInt(zoomAfterOut || '0')).toBeGreaterThanOrEqual(90);
  });

  test('should open templates modal', async ({ page }) => {
    await page.click('#exploreTemplatesButton');
    await expect(page.locator('#templatesPanel')).toBeVisible();
    
    // Should show 6 template cards
    const templates = await page.locator('.template-card').count();
    expect(templates).toBe(6);
  });

  test('should apply Retrospective template', async ({ page }) => {
    // Open templates
    await page.click('#exploreTemplatesButton');
    
    // Click Retrospective template
    await page.click('[data-template-name="Retrospective"]');
    
    // Should open canvas
    await expect(page.locator('#canvasPanel')).toBeVisible();
    
    // Should have sticky notes from template
    const notes = await page.locator('.sticky-note.canvas-item').count();
    expect(notes).toBeGreaterThan(0);
  });

  test('should apply Kanban Board template', async ({ page }) => {
    await page.click('#exploreTemplatesButton');
    await page.click('[data-template-name="Kanban Board"]');
    await expect(page.locator('#canvasPanel')).toBeVisible();
    
    // Should have shapes and notes
    const shapes = await page.locator('.canvas-shape.canvas-item').count();
    expect(shapes).toBeGreaterThan(0);
  });

  test('should apply Brainstorming template', async ({ page }) => {
    await page.click('#exploreTemplatesButton');
    await page.click('[data-template-name="Brainstorming"]');
    await expect(page.locator('#canvasPanel')).toBeVisible();
    
    // Should have elements
    const items = await page.locator('.canvas-item').count();
    expect(items).toBeGreaterThan(0);
  });

  test('should pan canvas with hand tool', async ({ page }) => {
    await page.click('.board-card:first-child');
    
    // Select hand tool
    await page.click('[data-tool="hand"]');
    
    // Get canvas viewport
    const viewport = page.locator('#canvasViewport');
    const box = await viewport.boundingBox();
    
    // Pan the canvas
    if (box) {
      await page.mouse.move(box.x + 200, box.y + 200);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + 300, { steps: 10 });
      await page.mouse.up();
    }
    
    // Canvas stage should have transform
    const stage = page.locator('#canvasStage');
    const transform = await stage.evaluate(el => el.style.transform);
    expect(transform).toContain('translate');
  });

test('should create and delete sticky note', async ({ page }) => {
    await page.click('.board-card:first-child');
    await page.waitForSelector('#canvasPanel:not([hidden])');
    await page.waitForTimeout(500);
    
    // Create note
    await page.click('[data-tool="note"]');
    const viewport = page.locator('#canvasViewport');
    const box = await viewport.boundingBox();
    if (box) {
      await page.mouse.click(box.x + 300, box.y + 300);
    }
    
    await page.waitForTimeout(500);
    
    // Count notes before delete
    const notesBefore = await page.locator('.sticky-note.canvas-item').count();
    expect(notesBefore).toBeGreaterThanOrEqual(1);
    
    // Select tool and click on note to select
    await page.click('[data-tool="select"]');
    await page.waitForTimeout(200);
    
    const note = page.locator('.sticky-note.canvas-item').first();
    await note.click({ force: true, position: { x: 10, y: 10 } });
    await page.waitForTimeout(300);
    
    // Press delete
    await page.keyboard.press('Delete');
    
    // Wait for deletion
    await page.waitForTimeout(500);
    
    // Note should be removed
    const notesAfter = await page.locator('.sticky-note.canvas-item').count();
    expect(notesAfter).toBeLessThan(notesBefore);
  });

  test('should connect to backend WebSocket', async ({ page }) => {
    await page.click('.board-card:first-child');
    await page.waitForSelector('#canvasPanel:not([hidden])');
    await page.waitForTimeout(2000);
    
    // Check connection status
    const statusText = await page.locator('#statusText').textContent();
    expect(statusText).toContain('Connected');
    
    const statusDot = page.locator('#statusDot');
    await expect(statusDot).toHaveClass(/connected/);
  });

  test('should sync strokes across sessions', async ({ page, browser }) => {
    // First browser draws
    await page.click('.board-card:first-child');
    await page.waitForSelector('#canvasPanel:not([hidden])');
    await page.waitForTimeout(2000);
    
    // Draw a stroke
    await page.click('[data-tool="draw"]');
    const viewport = page.locator('#canvasViewport');
    const box = await viewport.boundingBox();
    if (box) {
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 200, { steps: 15 });
      await page.mouse.up();
    }
    
    await page.waitForTimeout(1500);
    
    // Check stroke was drawn
    const strokes = await page.locator('.drawing-layer path').count();
    expect(strokes).toBeGreaterThan(0);
    
    // Second browser should receive the stroke
    const page2 = await browser.newPage();
    await page2.goto('file:///C:/Users/arsat/Downloads/stitch_board_canvas%20(1)/stitch_board_canvas/final.html');
    await page2.click('.board-card:first-child');
    await page2.waitForSelector('#canvasPanel:not([hidden])');
    await page2.waitForTimeout(3000);
    
    // Should have synced strokes (at least some of them)
    const strokes2 = await page2.locator('.drawing-layer path').count();
    expect(strokes2).toBeGreaterThan(0);
    
    await page2.close();
  });
});
