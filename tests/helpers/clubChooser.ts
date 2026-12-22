import type { Page } from '@playwright/test';

/**
 * Picks a club from the "Which club are you running?" card. With many clubs
 * the card shows a search box instead of every club, so search first.
 */
export async function chooseClubInCard(page: Page, clubName: string) {
  const search = page.getByLabel('Search clubs').filter({ visible: true });
  if (await search.count()) await search.first().fill(clubName);
  await page.getByRole('button', { name: `Choose ${clubName}`, exact: true }).filter({ visible: true }).first().click();
}
