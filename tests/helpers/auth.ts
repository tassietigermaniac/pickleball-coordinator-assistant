import { Page } from '@playwright/test';
import { BASE_URL } from './config';

// Auth is pre-loaded from storageState (see global-setup.ts).
// loginAsAdmin just navigates to the app and waits for the tab bar.
export async function loginAsAdmin(page: Page) {
  await page.goto(BASE_URL);
  await page.getByRole('link', { name: /Players/ }).waitFor({ timeout: 10_000 });
}

export async function logout(page: Page) {
  await page.getByRole('link', { name: /More/ }).click();
  await page.getByText('Sign Out', { exact: true }).click();
  await page.getByText('Yes', { exact: true }).click();
}
