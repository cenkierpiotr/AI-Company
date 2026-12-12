import { devices, expect, test } from '@playwright/test';

// Widok mobilny (Pixel 7): manifest instalowalny, service worker dostepny bez sesji, inbox czytelny na telefonie.
// Wymaga serwera e2e (jak inbox.spec.ts) i E2E_PASSWORD.
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';
test.use({ ...devices['Pixel 7'] });

test('manifest i service worker sa publiczne (bez sesji)', async ({ request }) => {
  const m = await request.get('/manifest.webmanifest', { maxRedirects: 0 });
  expect(m.status()).toBe(200);
  expect((await m.json()).display).toBe('standalone');
  const sw = await request.get('/sw.js', { maxRedirects: 0 });
  expect(sw.status()).toBe(200);
  expect(await sw.text()).toContain('showNotification');
});

test('approver na telefonie widzi inbox bez poziomego przewijania', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Login').fill('approver');
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { level: 1, name: 'Skrzynka decyzji' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
