import { expect, test, type Page } from '@playwright/test';

// Panel paczki zatwierdzen (BatchPanel, /api/v1/inbox/batch*). Serwer e2e ma regule dla typu BATCH_TYPE
// i 5 pozycji: 3 w paczce, 1 skazona (taint), 1 ponad prog kwoty (seed w e2e/server.ts).
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';
const BATCH_TYPE = ['intent', 'procurement', 'order'].join('.');

async function login(page: Page, who: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Login').fill(who);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
}

async function openPanel(page: Page): Promise<void> {
  await login(page, 'approver');
  await page.goto('/inbox');
  await expect(panel(page)).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  const r = await request.post('/e2e/seed-batch');
  expect(r.ok()).toBe(true);
});

const panel = (page: Page) => page.getByRole('region', { name: 'Paczka zatwierdzeń' });

test('przycisk propozycji nieaktywny bez typu procesu', async ({ page }) => {
  await openPanel(page);
  await expect(panel(page).getByRole('button', { name: 'Pokaż propozycję' })).toBeDisabled();
});

test('propozycja: 3 pozycje w paczce, wyjatki (taint, amount) osobno, odznaczenie zmienia podsumowanie', async ({ page }) => {
  await openPanel(page);
  await panel(page).getByLabel('Typ procesu').fill(BATCH_TYPE);
  await panel(page).getByRole('button', { name: 'Pokaż propozycję' }).click();
  await expect(panel(page).getByRole('checkbox')).toHaveCount(3);
  await expect(panel(page).getByText('Wyjątki:')).toContainText('taint');
  await expect(panel(page).getByText('Wyjątki:')).toContainText('amount');
  const before = await panel(page).getByTestId('batch-summary').innerText();
  await panel(page).getByRole('checkbox').first().uncheck();
  expect(await panel(page).getByTestId('batch-summary').innerText()).not.toBe(before);
});

test('viewer dostaje 403 z API paczki', async ({ page }) => {
  await login(page, 'viewer');
  const r = await page.request.get(`/api/v1/inbox/batch?intent_type=${BATCH_TYPE}`);
  expect(r.status()).toBe(403);
});

// Zmienia stan (zatwierdza paczke), wiec na koncu pliku.
test('zatwierdzenie paczki: Idempotency-Key, tylko zaznaczone id, komunikat, panel czysci propozycje', async ({ page }) => {
  await openPanel(page);
  await panel(page).getByLabel('Typ procesu').fill(BATCH_TYPE);
  await panel(page).getByRole('button', { name: 'Pokaż propozycję' }).click();
  await expect(panel(page).getByRole('checkbox')).toHaveCount(3);
  await panel(page).getByRole('checkbox').last().uncheck();
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/v1/inbox/batch/approve'));
  await panel(page).getByRole('button', { name: 'Zatwierdź paczkę' }).click();
  const req = await posted;
  expect(req.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{16,}$/i);
  const body = req.postDataJSON() as { intent_type: string; approval_ids: string[] };
  expect(body.intent_type).toBe(BATCH_TYPE);
  expect(body.approval_ids).toHaveLength(2);
  await expect(panel(page).getByRole('status')).toContainText('odrzucone przez serwer: 0');
  await expect(panel(page).getByRole('checkbox')).toHaveCount(0);
});
