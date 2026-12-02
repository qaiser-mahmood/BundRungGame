import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

async function join(page: Page, roomId: string, name = 'Browser player') {
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.goto(`/?room=${roomId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: 'Your player name' }).fill(name);
  await page.getByRole('button', { name: 'Enter Table', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Table lobby' })).toBeVisible();
}
async function fillBots(page: Page) {
  await page.getByRole('button', { name: 'Fill with Bots' }).click();
  await expect(page.getByText('Players: 4/4')).toBeVisible();
}
function handCard(page: Page, cardId: string) { return page.getByTestId(`hand-card-${cardId}`).locator('button:visible'); }

test('joins, adds bots and starts the authoritative toss', async ({ page }) => {
  await join(page, `browser-${randomUUID()}`);
  await fillBots(page);
  await page.getByRole('button', { name: /Start Toss/ }).click();
  await expect(page.getByRole('dialog', { name: 'Dealer toss' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Draw toss card 1', exact: true })).toBeVisible();
});

test('a rejected full-room join stays visible and explains the error', async ({ page, browser }) => {
  const roomId = `browser-${randomUUID()}`;
  await join(page, roomId);await fillBots(page);
  const visitor = await browser.newContext({ viewport: page.viewportSize() || undefined });
  try {
    const other = await visitor.newPage();await other.route('https://fonts.googleapis.com/**', route => route.abort());await other.goto(`/?room=${roomId}`, { waitUntil: 'domcontentloaded' });
    await other.getByRole('textbox', { name: 'Your player name' }).fill('Visitor');
    await other.getByRole('button', { name: 'Enter Table', exact: true }).click();
    await expect(other.getByRole('alert')).toContainText('Room is full.');
    await expect(other.getByRole('textbox', { name: 'Your player name' })).toBeVisible();
    await expect(other.getByRole('button', { name: 'Enter Table', exact: true })).toBeEnabled();
  } finally { await visitor.close(); }
});

test('legal cards activate by keyboard and illegal follow-suit cards are disabled', async ({ page }) => {
  const roomId = `browser-${randomUUID()}`;await join(page, roomId);await fillBots(page);
  const response = await page.request.post('/api/__test/seed', { data: { roomId } });expect(response.ok()).toBe(true);
  const fixture = await response.json();
  await expect(handCard(page, fixture.illegalCardId)).toBeDisabled();
  await expect(handCard(page, fixture.legalCardId)).toBeEnabled();
  await handCard(page, fixture.legalCardId).focus();await page.keyboard.press('Enter');
  await expect(handCard(page, fixture.legalCardId)).toHaveCount(0);
  await expect(page.locator('[data-testid^="hand-card-"]:visible')).toHaveCount(fixture.handCount - 1);
});

test('reload and transport reconnect retain the same seat and hand', async ({ page }) => {
  const roomId = `browser-${randomUUID()}`;await join(page, roomId);await fillBots(page);
  const response = await page.request.post('/api/__test/seed', { data: { roomId } });const fixture = await response.json();
  await expect(handCard(page, fixture.legalCardId)).toBeEnabled();
  const key = `bund_rung_seat/v1/${encodeURIComponent(roomId)}`, before = await page.evaluate(key => localStorage.getItem(key), key);
  await page.reload();
  await expect(handCard(page, fixture.legalCardId)).toBeEnabled();
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(before);
  await page.getByRole('button', { name: 'Open game tutorial', exact: true }).click();
  const tutorial = page.getByRole('dialog', { name: 'Game tutorial' });await expect(tutorial).toBeVisible();
  await page.request.post('/api/__test/disconnect', { data: { roomId, delayAckMs: 2000 } });
  await expect(page.getByRole('status').filter({ hasText: /Connection lost|Reconnecting|Confirming your seat/ })).toBeVisible();
  await expect(tutorial.getByRole('button', { name: 'Close tutorial', exact: true })).toBeEnabled();
  await tutorial.getByRole('button', { name: 'Close tutorial', exact: true }).click();
  await expect(tutorial).not.toBeVisible();
  await expect(page.locator('[data-table-utilities] button').first()).toBeEnabled();
  await expect(handCard(page, fixture.legalCardId)).toBeEnabled();
  await expect(page.locator('[data-testid^="hand-card-"]:visible')).toHaveCount(fixture.handCount);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(before);
});

test('a lost initial join acknowledgement replays the persisted pending credential without adding a seat', async ({ page }) => {
  const roomId = `browser-${randomUUID()}`;
  await page.request.post('/api/__test/drop-join-ack', { data: { roomId } });
  await join(page, roomId, 'Ack recovery');
  await expect(page.getByText('Players: 1/4')).toBeVisible();
  const status = await (await page.request.get(`/api/__test/status?roomId=${roomId}`)).json();
  expect(status.droppedAcks).toBe(1);expect(status.players).toBe(1);
  const seat = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), `bund_rung_seat/v1/${encodeURIComponent(roomId)}`);
  expect(seat.token).toMatch(/^[A-Za-z0-9_-]{43}$/);expect(seat.pending).toBeUndefined();
  await page.reload();await expect(page.getByRole('dialog', { name: 'Table lobby' })).toBeVisible();
  await expect(page.getByText('Players: 1/4')).toBeVisible();
});
