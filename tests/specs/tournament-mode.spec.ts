import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';
import { BASE_URL } from '../helpers/config';

async function addPlayer(page: Page, name: string, rating = '5') {
  await page.getByRole('link', { name: /Players/ }).click();
  await page.getByPlaceholder('Player name').fill(name);
  await page.getByPlaceholder(/Rating/).fill(rating);
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await page.getByPlaceholder('Search players...').fill(name);
  await expect(page.getByText(name)).toBeVisible({ timeout: 5_000 });
  await page.getByPlaceholder('Search players...').fill('');
}

test.describe('Tournament mode entry', () => {
  test('admin can switch from More into tournament mode and back', async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /More/ }).click();

    await page.getByText('Tournament Mode').click();
    await expect(page).toHaveURL(/\/tournament$/);
    await expect(page.getByText('Tournaments', { exact: true })).toBeVisible();
    await expect(page.getByText('New Tournament')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(`${BASE_URL}/`);
    await expect(page.getByRole('link', { name: /Players/ })).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/\/tournament$/);
    await expect(page.getByText('Tournaments', { exact: true })).toBeVisible();

    await page.getByText('Club Mode').click();
    await expect(page).toHaveURL(`${BASE_URL}/`);
    await expect(page.getByRole('link', { name: /Players/ })).toBeVisible();
  });

  test('direct tournament URL opens tournament mode for an authenticated user', async ({ page }) => {
    await page.goto(`${BASE_URL}/tournament`);

    await expect(page.getByText('Tournaments', { exact: true })).toBeVisible();
    await expect(page.getByText('Club Mode')).toBeVisible();
  });

  test('organiser can create and administer a draft tournament', async ({ page }) => {
    const name = `UI Admin Test ${Date.now()}`;
    const renamed = `${name} Updated`;

    await page.goto(`${BASE_URL}/tournament`);
    await page.getByText('New Tournament', { exact: true }).click();
    await page.getByPlaceholder('Tournament name').fill(name);
    await page.getByPlaceholder('Notes').fill('Created from tournament mode UI');
    await page.getByText('Create Draft').click();

    await expect(page.getByText('Draft tournament', { exact: true })).toBeVisible();
    await page.getByPlaceholder('Tournament name').fill(renamed);
    await page.getByPlaceholder('Notes').fill('Edited from detail screen');
    await page.getByText('Save Changes').click();
    await expect(page.getByText(renamed, { exact: true })).toBeVisible();

    await page.getByText('Generate Public Token').click();
    await expect(page.getByText('Revoke Public Token')).toBeVisible();
    const publicPageLink = page.getByText(/Public page: .*\/public\/tournament\//);
    await expect(publicPageLink).toBeVisible();
    await expect(page.getByText(/\/api\/public\/tournament\//)).toBeVisible();

    const publicPageText = await publicPageLink.textContent();
    const publicPageUrl = publicPageText?.replace('Public page:', '').trim();
    expect(publicPageUrl).toBeTruthy();
    const spectatorPage = await page.context().newPage();
    await spectatorPage.goto(publicPageUrl!);
    await expect(spectatorPage.getByText(renamed, { exact: true })).toBeVisible();
    await expect(spectatorPage.getByText('No divisions have been published yet.')).toBeVisible();
    await spectatorPage.close();

    await page.getByText('Revoke Public Token').click();
    await expect(page.getByText('Generate Public Token')).toBeVisible();

    await page.getByText('Advance to Registration').click();
    await expect(page.getByText('Registration tournament', { exact: true })).toBeVisible();
    await page.getByText('Back').click();
    await expect(page.getByText(renamed, { exact: true })).toBeVisible();
  });

  test('organiser can manage divisions from tournament detail', async ({ page }) => {
    const name = `Division UI ${Date.now()}`;

    await page.goto(`${BASE_URL}/tournament`);
    await page.getByText('New Tournament', { exact: true }).click();
    await page.getByPlaceholder('Tournament name').fill(name);
    await page.getByText('Create Draft').click();
    await expect(page.getByText('Draft tournament', { exact: true })).toBeVisible();

    await page.getByText('Add Division').click();
    await page.getByPlaceholder('Division name').fill('Open Doubles');
    await page.getByText('Mixed Doubles').click();
    await page.getByText('Pool Playoff').click();
    await page.getByPlaceholder('Points to win').fill('15');
    await page.getByText('Save Division').click();

    await expect(page.getByText('Open Doubles', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Mixed Doubles - Pool Playoff')).toBeVisible();
    await expect(page.getByText(/15 points/)).toBeVisible();

    await page.getByText('Edit').click();
    await page.getByPlaceholder('Division name').fill('Open Singles');
    await page.getByText('Singles', { exact: true }).last().click();
    await page.getByText('Save Division').click();

    await expect(page.getByText('Open Singles', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Singles - Pool Playoff')).toBeVisible();

    await page.getByText('Delete', { exact: true }).click();
    await page.getByText('Confirm', { exact: true }).click();
    await expect(page.getByText('Open Singles', { exact: true })).toHaveCount(0);
    await expect(page.getByText('No divisions yet.')).toBeVisible();
  });

  test('organiser gets a warning but can edit divisions after registration opens', async ({ page }) => {
    const name = `Live Division UI ${Date.now()}`;

    await page.goto(`${BASE_URL}/tournament`);
    await page.getByText('New Tournament', { exact: true }).click();
    await page.getByPlaceholder('Tournament name').fill(name);
    await page.getByText('Create Draft').click();
    await page.getByText('Add Division').click();
    await page.getByPlaceholder('Division name').fill('Live Doubles');
    await page.getByText('Save Division').click();
    await expect(page.getByText('Live Doubles', { exact: true }).first()).toBeVisible();

    await page.getByText('Advance to Registration').click();
    await expect(page.getByText(/Division changes can affect registrations/)).toBeVisible();
    await page.getByText('Edit').click();
    await page.getByPlaceholder('Division name').fill('Live Doubles Updated');
    await page.getByText('Save Division').click();

    await expect(page.getByText('Live Doubles Updated', { exact: true }).first()).toBeVisible();
  });

  test('organiser can add and edit registered teams from tournament detail', async ({ page }) => {
    const suffix = Date.now();
    const playerOne = `TourReg One ${suffix}`;
    const playerTwo = `TourReg Two ${suffix}`;
    const tournamentName = `Registration UI ${suffix}`;

    await loginAsAdmin(page);
    await addPlayer(page, playerOne);
    await addPlayer(page, playerTwo);

    await page.goto(`${BASE_URL}/tournament`);
    await page.getByText('New Tournament', { exact: true }).click();
    await page.getByPlaceholder('Tournament name').fill(tournamentName);
    await page.getByText('Create Draft').click();
    await page.getByText('Add Division').click();
    await page.getByPlaceholder('Division name').fill('Open Doubles');
    await page.getByText('Save Division').click();
    await expect(page.getByText('Open Doubles', { exact: true }).first()).toBeVisible();

    await page.getByText('Add Team').click();
    await page.getByPlaceholder('Team name').fill('Top Seeds');
    await page.getByPlaceholder('Seed').fill('1');
    await page.getByPlaceholder('Search club players').fill(playerOne);
    await page.getByLabel(`Select ${playerOne} as player 1`).click();
    await page.getByPlaceholder('Search club players').fill(playerTwo);
    await page.getByLabel(`Select ${playerTwo} as player 2`).click();
    await page.getByText('Save Team').click();

    await expect(page.getByText('1. Top Seeds')).toBeVisible();
    await expect(page.getByText(new RegExp(`${playerOne} / ${playerTwo}`))).toBeVisible();

    await page.getByText('Edit').last().click();
    await page.getByPlaceholder('Team name').fill('Top Seeds Updated');
    await page.getByText('Waitlisted').click();
    await page.getByText('Save Team').click();

    await expect(page.getByText('1. Top Seeds Updated')).toBeVisible();
    await expect(page.getByText(/Waitlisted/)).toBeVisible();

    await page.getByText('Remove', { exact: true }).click();
    await page.getByText('Confirm', { exact: true }).click();
    await expect(page.getByText('Top Seeds Updated')).toBeHidden();
    await expect(page.getByText('No teams registered.')).toBeVisible();
  });

  test('organiser can generate round robin matches from tournament detail', async ({ page }) => {
    const suffix = Date.now();
    const tournamentName = `Generate UI ${suffix}`;

    await page.goto(`${BASE_URL}/tournament`);
    await page.getByText('New Tournament', { exact: true }).click();
    await page.getByPlaceholder('Tournament name').fill(tournamentName);
    await page.getByText('Create Draft').click();
    await page.getByText('Add Division').click();
    await page.getByPlaceholder('Division name').fill('Round Robin');
    await page.getByText('Seeded/Rating Draw').click();
    await page.getByText('Save Division').click();
    await expect(page.getByText('Round Robin', { exact: true }).first()).toBeVisible();

    for (const [index, team] of ['Team A', 'Team B', 'Team C'].entries()) {
      await page.getByText('Add Team').click();
      await page.getByPlaceholder('Team name').fill(team);
      await page.getByPlaceholder('Seed').fill(String(index + 1));
      await page.getByText('Save Team').click();
      await expect(page.getByText(`${index + 1}. ${team}`)).toBeVisible();
    }

    await page.getByText('Generate', { exact: true }).click();
    await expect(page.getByText('Round Robin - 3 matches')).toBeVisible();
    await expect(page.getByText('Pending: 3')).toBeVisible();
    await expect(page.getByText('Unscheduled: 3')).toBeVisible();
    await expect(page.getByText('Progression: In progress')).toBeVisible();
    await expect(page.getByText('Round Robin Round 1 Match 1')).toBeVisible();
    await expect(page.getByText('1. Team A vs 2. Team B')).toBeVisible();
    await expect(page.getByText('2. Team B vs 3. Team C')).toBeVisible();

    await page.getByLabel('Schedule Round Robin Round 1 Match 1').click();
    await page.getByPlaceholder('Court').fill('1');
    await page.getByText('On Court', { exact: true }).click();
    await page.getByText('Save Schedule').click();
    await expect(page.getByText('On court: 1')).toBeVisible();
    await expect(page.getByText('Unscheduled: 2')).toBeVisible();

    await page.getByText('Record Score').first().click();
    await page.getByPlaceholder('1. Team A').fill('11');
    await page.getByPlaceholder('2. Team B').fill('6');
    await page.getByText('Save Score').click();
    await expect(page.getByText('complete - 11-6')).toBeVisible();
    await expect(page.getByText('Winner: 1. Team A')).toBeVisible();
    await expect(page.getByText('Pending: 2')).toBeVisible();
    await expect(page.getByText('Complete: 1')).toBeVisible();
  });

  test('organiser can delete a draft tournament from detail', async ({ page }) => {
    const name = `Delete Draft ${Date.now()}`;

    await page.goto(`${BASE_URL}/tournament`);
    await page.getByText('New Tournament', { exact: true }).click();
    await page.getByPlaceholder('Tournament name').fill(name);
    await page.getByText('Create Draft').click();
    await expect(page.getByText('Draft tournament', { exact: true })).toBeVisible();

    await page.getByText('Delete Draft Tournament').click();
    await page.getByText('Delete Draft', { exact: true }).click();

    await expect(page.getByText('Tournaments', { exact: true })).toBeVisible();
    await expect(page.getByText(name, { exact: true })).toBeHidden();
  });
});
