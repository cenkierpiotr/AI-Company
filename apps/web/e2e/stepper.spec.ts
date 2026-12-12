import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env['E2E_PASSWORD'] ?? '';
const TASK = '33333333-3333-4333-8333-333333333333';

async function login(page: Page, who: 'admin' | 'viewer') {
  await page.goto('/login');
  await page.getByLabel('Login').fill(who);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
}

test('krok agenta pojawia się w stepperze w mniej niż 2 s', async ({ page, request }) => {
  await login(page, 'viewer');
  await page.goto(`/tasks/${TASK}/stepper`);
  await expect(page.getByText('odczyt', { exact: true })).toBeVisible();
  await page.waitForTimeout(500); // czas na otwarcie EventSource
  const t0 = performance.now();
  const res = await request.post('/e2e/step', { data: { task_id: TASK, seq: 1, kind: 'tool_call', label: 'Czytam dokument' } });
  expect(res.status()).toBe(204);
  await expect(page.getByText('Czytam dokument')).toBeVisible({ timeout: 2000 });
  expect(performance.now() - t0).toBeLessThan(2000);
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
});

test('pasek stanu jest widoczny na każdym ekranie', async ({ page }) => {
  await login(page, 'viewer');
  for (const path of ['/', '/tasks']) {
    await page.goto(path);
    await expect(page.getByRole('status', { name: 'Stan systemu' })).toContainText('Agenci');
  }
});

test('kill-switch z UI wymaga potwierdzenia i działa dla admina', async ({ page }) => {
  await login(page, 'admin');
  const bar = page.getByRole('status', { name: 'Stan systemu' });
  await expect(bar).toContainText('Agenci pracują');
  await page.getByRole('button', { name: /Zatrzymaj wszystkich agentów/ }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(bar).toContainText('Agenci pracują');
  await page.getByLabel('Powód').fill('test e2e');
  await page.getByRole('button', { name: /^(Zatrzymaj wszystkich|Wznów agentów)$/ }).click();
  await expect(bar).toContainText('Agenci zatrzymani');
  await page.getByRole('button', { name: /Wznów wszystkich agentów/ }).click();
  await page.getByLabel('Powód').fill('koniec testu');
  await page.getByRole('button', { name: /^(Zatrzymaj wszystkich|Wznów agentów)$/ }).click();
  await expect(bar).toContainText('Agenci pracują');
});

test('viewer nie widzi przełącznika kill-switch', async ({ page }) => {
  await login(page, 'viewer');
  await expect(page.getByRole('button', { name: /agentów/ })).toHaveCount(0);
});
