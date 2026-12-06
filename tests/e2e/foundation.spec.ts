import { expect, test } from '@playwright/test';

test('landing and actual integration status', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Settle more/ })).toBeVisible();
  await page.getByRole('link', { name: 'System status' }).first().click();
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

test('shows the reference clearing amounts and directed obligations', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Sign in to the demo' })).toBeVisible();
  await page.getByLabel('Email').fill('demo@gridlock.dev');
  await page.getByLabel('Password').fill('incorrect');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible();
  await page.getByRole('button', { name: 'Use credentials' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Clearing console' })).toBeVisible();
  await expect(page.getByText('270', { exact: true })).toBeVisible();
  await expect(page.getByText('20', { exact: true })).toBeVisible();
  await expect(page.getByText('18', { exact: true })).toBeVisible();
  await expect(page.getByText('92.59% less settlement volume')).toBeVisible();
  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await expect(page.getByText('90', { exact: false })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to the demo' })).toBeVisible();
});
