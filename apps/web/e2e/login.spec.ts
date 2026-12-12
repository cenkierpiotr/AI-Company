import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Wymaga serwera: pnpm --filter @acos/web e2e:server (core + Next, magazyny w pamięci, konta testowe).
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';

test('bez sesji przekierowuje na /login', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

test('logowanie, widok po roli i wylogowanie', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Login').fill('admin');
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('navigation', { name: 'Główna' })).toBeVisible();
  await page.getByRole('button', { name: 'Wyloguj' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

test('błędne hasło pokazuje komunikat po polsku', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Login').fill('admin');
  await page.getByLabel('Hasło').fill('zle-haslo-1');
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('Nieprawidłowy login lub hasło');
});

test('nagłówki bezpieczeństwa i CSP bez unsafe-inline', async ({ page }) => {
  const res = await page.goto('/login');
  const h = res?.headers() ?? {};
  expect(h['content-security-policy']).toContain("default-src 'self'");
  expect(h['content-security-policy']).not.toContain('unsafe-inline');
  expect(h['x-content-type-options']).toBe('nosniff');
});

test('brak naruszeń CSP w konsoli', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) errors.push(m.text());
  });
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});

for (const path of ['/login']) {
  test(`WCAG 2.1 AA (axe) ${path}`, async ({ page }) => {
    await page.goto(path);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(r.violations).toEqual([]);
  });
}

test('WCAG 2.1 AA (axe) po zalogowaniu: dashboard', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Login').fill('admin');
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations).toEqual([]);
});
