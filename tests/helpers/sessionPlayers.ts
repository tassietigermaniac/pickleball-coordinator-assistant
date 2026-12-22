import { expect, type Page } from '@playwright/test';

/**
 * Opens the shared Session players editor (Games › guided setup, step 1).
 * The wizard stays open across tab switches, so this is safe to call repeatedly.
 */
export async function gotoSessionPlayers(page: Page) {
  await page.getByRole('link', { name: /Games/ }).first().click();
  const search = page.getByLabel('Find a player');
  const guided = page.getByLabel('Use guided setup to create games');
  await expect(search.or(guided)).toBeVisible();
  if (!(await search.isVisible())) {
    await guided.click();
    await expect(search).toBeVisible();
  }
}

/**
 * Clears every player from the current session selection, then closes the
 * guided setup so player names are not listed on two mounted tabs at once.
 */
export async function clearSessionPlayers(page: Page) {
  await gotoSessionPlayers(page);
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(page.getByText(/^0 playing this session/)).toBeVisible();
  await page.getByText('Back', { exact: true }).click();
  await expect(page.getByLabel('Find a player')).toHaveCount(0);
}
