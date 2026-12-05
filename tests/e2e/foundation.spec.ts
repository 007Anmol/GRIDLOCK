import { expect, test } from '@playwright/test';

test('landing and actual integration status', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Solvent agents/ })).toBeVisible();
  await page.getByRole('link', { name: 'View development status' }).click();
  await expect(page.getByRole('heading', { name: 'Development status' })).toBeVisible();
  await expect(page.getByText('Backend', { exact: true })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible();
  for (const name of ['PostgreSQL', 'Hedera', 'ENS', 'ParticleCS', 'LLM']) {
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
});

test('shows backend failure without mock success', async ({ page }) => {
  await page.route('http://127.0.0.1:4400/**', route => route.abort());
  await page.goto('/status');
  await expect(page.getByRole('alert').filter({ hasText: 'Backend disconnected' })).toBeVisible();
});
