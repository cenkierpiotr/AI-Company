import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { NAV_ITEMS } from '../src/nav';

// R1-QS-17, R1-22: wszystkie trasy z nawigacji (admin) bez bledow konsoli, naruszen CSP i HTTP >= 500; axe na glownych ekranach.
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';
const EXTRA = ['/', '/biuro', '/raport', '/inbox', '/ai-hr', '/ustawienia', '/onboarding', '/hr', '/compliance', '/finanse', '/dokumenty/dowod'];
const ROUTES = [...new Set([...NAV_ITEMS.map((n) => n.href), ...EXTRA])];

async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Login').fill('admin');
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
}

test('wszystkie trasy: zero bledow konsoli, CSP i HTTP 5xx', async ({ page }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  let current = '';
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`${current} console: ${m.text().slice(0, 160)}`);
  });
  page.on('pageerror', (e) => problems.push(`${current} pageerror: ${e.message.slice(0, 160)}`));
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`${current} HTTP ${r.status()} ${r.url()}`);
  });
  await login(page);
  for (const r of ROUTES) {
    current = r;
    const res = await page.goto(r, { waitUntil: 'networkidle' });
    if (res && res.status() >= 400) problems.push(`${r} HTTP ${res.status()}`);
  }
  expect(problems).toEqual([]);
});

for (const path of ['/', '/biuro', '/raport', '/inbox', '/ai-hr', '/ustawienia', '/hr', '/admin/compliance']) {
  for (const mobile of [false, true]) {
    test(`axe ${path} ${mobile ? 'mobile' : 'desktop'}`, async ({ page }) => {
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1920, height: 1080 });
      await login(page);
      await page.goto(path, { waitUntil: 'networkidle' });
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  }
}

test('statyki maja cache, HTML no-store', async ({ page }) => {
  await login(page);
  const html = await page.goto('/biuro');
  expect(html?.headers()['cache-control']).toBe('no-store');
  const img = await page.request.get('/ui/avatars/p0001-96.webp');
  expect(img.headers()['cache-control']).toContain('max-age');
});

test('skroty skrzynki wymagaja Alt (WCAG 2.1.4)', async ({ page }) => {
  await login(page);
  await page.goto('/inbox');
  await page.waitForSelector('[data-testid="inbox-item"]');
  const before = await page.locator('[data-testid="inbox-item"]').count();
  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  expect(await page.locator('[data-testid="inbox-item"]').count()).toBe(before);
});
