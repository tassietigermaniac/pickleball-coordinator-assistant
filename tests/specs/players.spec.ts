import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';
import { authHeaders, createClub, createPlayer, createUser, getAdminToken, login } from '../helpers/api';
import { gotoSessionPlayers } from '../helpers/sessionPlayers';
import { chooseClubInCard } from '../helpers/clubChooser';
import { BASE_URL } from '../helpers/config';

async function addPlayer(page: Page, name: string, rating = '5') {
  await page.getByPlaceholder('Player name').fill(name);
  await page.getByPlaceholder(/Rating/).fill(rating);
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await page.getByPlaceholder('Search players...').fill(name);
  await expect(page.getByText(name)).toBeVisible({ timeout: 5_000 });
  await page.getByPlaceholder('Search players...').fill('');
}

async function deletePlayer(page: Page, name: string) {
  await page.getByPlaceholder('Search players...').fill(name);
  await page.getByRole('button', { name: `Edit ${name}` }).click();
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('button', { name: `Confirm delete ${name}` }).click();
}

async function playerListText(page: Page) {
  const bodyText = await page.locator('body').innerText();
  const start = bodyText.indexOf('Sort:');
  return bodyText.slice(start >= 0 ? start : 0);
}

async function expectPlayerBefore(page: Page, first: string, second: string) {
  await expect.poll(async () => {
    const text = await playerListText(page);
    return text.indexOf(first) >= 0 && text.indexOf(second) >= 0 && text.indexOf(first) < text.indexOf(second);
  }).toBe(true);
}

test.describe('Players', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Players/ }).click();
  });

  test('players tab loads', async ({ page }) => {
    await expect(page.getByPlaceholder('Player name')).toBeVisible();
    await expect(page.getByPlaceholder(/Rating/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add player', exact: true })).toBeVisible();
  });

  test('All Clubs asks for a club before adding players', async ({ page }) => {
    const { clubId, token } = await page.evaluate(() => ({
      clubId: localStorage.getItem('pb_club_id'),
      token: localStorage.getItem('pb_auth_token'),
    }));
    const clubs = await (await page.request.get(`${BASE_URL}/api/clubs`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const club = clubs.find((c: { id: number; name: string }) => String(c.id) === clubId) ?? clubs[0];
    await page.evaluate(() => localStorage.setItem('pb_club_id', 'all'));
    await page.reload();
    await page.getByRole('link', { name: /Players/ }).click();
    await expect(page.getByText('Which club are you running?', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByPlaceholder('Player name')).not.toBeVisible();
    await chooseClubInCard(page, club.name);
    await expect(page.getByPlaceholder('Player name')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add player', exact: true })).toBeVisible();
    if (clubId) await page.evaluate((c) => localStorage.setItem('pb_club_id', c), clubId);
  });

  test('add a player', async ({ page }) => {
    await addPlayer(page, `TestPlayer_${Date.now()}`, '6');
  });

  test('duplicate player name shows error', async ({ page }) => {
    const playerName = `DupTest_${Date.now()}`;
    await addPlayer(page, playerName);

    await page.getByPlaceholder('Player name').fill(playerName);
    await page.getByPlaceholder(/Rating/).fill('5');
    await page.getByRole('button', { name: 'Add player', exact: true }).click();
    await expect(page.getByText(/already exists/i)).toBeVisible({ timeout: 5_000 });
  });

  test('roster has no session tick boxes and delete needs a confirm', async ({ page }) => {
    const playerName = `ConfirmDelete_${Date.now()}`;
    await addPlayer(page, playerName);
    await page.getByPlaceholder('Search players...').fill(playerName);
    await expect(page.getByRole('checkbox', { name: `Include ${playerName} in session` })).toHaveCount(0);
    await expect(page.getByRole('button', { name: `Delete ${playerName}` })).toHaveCount(0);
    await page.getByRole('button', { name: `Edit ${playerName}` }).click();
    await page.getByRole('button', { name: `Delete ${playerName}` }).click();
    await expect(page.getByText(`Delete ${playerName} from the club?`, { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('button', { name: `Confirm delete ${playerName}` })).toHaveCount(0);
    await page.getByRole('button', { name: `Delete ${playerName}` }).click();
    await page.getByRole('button', { name: `Confirm delete ${playerName}` }).click();
    await expect(page.getByText(playerName, { exact: true })).toHaveCount(0, { timeout: 5_000 });
  });

  test('delete a player', async ({ page }) => {
    const playerName = `DeleteTest_${Date.now()}`;
    await addPlayer(page, playerName);

    await deletePlayer(page, playerName);
    await expect(page.getByText(playerName)).not.toBeVisible({ timeout: 5_000 });
  });

  test('search filters players', async ({ page }) => {
    await page.getByPlaceholder('Search players...').fill('zzznomatch');
    await expect(page.getByText('No players match that search.')).toBeVisible();
    await expect(page.getByText('Clear the search field to see the full roster.')).toBeVisible();
    await page.getByPlaceholder('Search players...').fill('');
  });

  test('sort buttons work', async ({ page }) => {
    await page.getByText(/^A.*Z$/).click();
    await page.getByText('Skill', { exact: true }).click();
    await page.getByText('Win %', { exact: true }).click();
    await page.getByText('Recent', { exact: true }).click();
  });

  test('session players editor groups playing above not playing and adds new players explicitly', async ({ request, page }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Players Session Editor ${suffix}`);
    const alpha = `AutoTopAlpha_${suffix}`;
    const bravo = `AutoTopBravo_${suffix}`;
    const charlie = `AutoTopCharlie_${suffix}`;

    await createPlayer(request, adminToken, clubId, alpha, 5);
    await createPlayer(request, adminToken, clubId, bravo, 5);
    await createPlayer(request, adminToken, clubId, charlie, 5);

    await page.evaluate((club) => localStorage.setItem('pb_club_id', String(club)), clubId);
    await page.reload();
    await gotoSessionPlayers(page);
    await page.getByRole('button', { name: 'Select all', exact: true }).click();
    await expect(page.getByText('3 playing this session of 3')).toBeVisible();

    await page.getByRole('checkbox', { name: `Include ${alpha} in session`, exact: true }).click();
    await expect(page.getByRole('checkbox', { name: `Include ${alpha} in session`, exact: true })).not.toBeChecked();
    await expect(page.getByText('2 playing this session of 3')).toBeVisible();
    await expect.poll(async () => {
      // Section headings are upper-cased by CSS, which innerText reflects.
      const text = (await page.locator('body').innerText()).toLowerCase();
      const notPlaying = text.indexOf('not playing');
      return notPlaying >= 0 && text.indexOf(bravo.toLowerCase()) < notPlaying && text.lastIndexOf(alpha.toLowerCase()) > notPlaying;
    }).toBe(true);

    // An existing name never offers to create a duplicate.
    await page.getByLabel('Find a player').fill(bravo.toLowerCase());
    await expect(page.getByRole('button', { name: /Add new player/ })).toHaveCount(0);

    // A new name needs an explicit add and confirm, then joins the session.
    const newcomer = `Newcomer_${suffix}`;
    await page.getByLabel('Find a player').fill(newcomer);
    await page.getByRole('button', { name: `+ Add new player "${newcomer}"` }).click();
    await expect(page.getByText(/provisional, not a DUPR rating/)).toBeVisible();
    await page.getByRole('button', { name: 'Add and mark playing' }).click();
    await expect(page.getByText('3 playing this session of 4')).toBeVisible();

    const players = await page.request.get('/api/players', {
      headers: authHeaders(adminToken, clubId),
    });
    expect(players.ok()).toBe(true);
    const roster = await players.json();
    expect(roster.find((player: { name: string }) => player.name === newcomer)).toMatchObject({ rating: 5 });
  });

  test('PPA membership status is visible on the player list', async ({ request, page }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Players PPA ${suffix}`);
    const playerName = `PpaStatus_${suffix}`;
    const playerId = await createPlayer(request, adminToken, clubId, playerName, 5);

    const update = await request.put(`/api/players/${playerId}`, {
      headers: authHeaders(adminToken, clubId),
      data: {
        name: playerName,
        rating: 5,
        ppaMembershipStatus: 'current',
        ppaMemberNumber: `PPA-${suffix}`,
      },
    });
    expect(update.ok(), `Update player PPA status failed: ${await update.text()}`).toBe(true);

    const players = await request.get('/api/players', { headers: authHeaders(adminToken, clubId) });
    expect(players.ok()).toBe(true);
    const roster = await players.json();
    expect(roster.find((player: { id: number }) => player.id === playerId)).toMatchObject({
      ppaMembershipStatus: 'current',
      ppaMemberNumber: `PPA-${suffix}`,
    });

    await page.evaluate((club) => localStorage.setItem('pb_club_id', String(club)), clubId);
    await page.reload();
    await page.getByRole('link', { name: /Players/ }).click();
    await page.getByPlaceholder('Search players...').fill(playerName);
    await expect(page.getByText('PPA current')).toBeVisible({ timeout: 5_000 });
  });

  test('PPA membership API validates status, names, roles, and club scope', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Players PPA Guard ${suffix}`);
    const otherClubId = await createClub(request, adminToken, `Players PPA Other ${suffix}`);
    const singleNameId = await createPlayer(request, adminToken, clubId, `Cher_${suffix}`, 5);

    const invalidStatus = await request.put(`/api/players/${singleNameId}`, {
      headers: authHeaders(adminToken, clubId),
      data: {
        name: `Cher_${suffix}`,
        rating: 5,
        ppaMembershipStatus: 'maybe',
      },
    });
    expect(invalidStatus.status()).toBe(400);
    expect(await invalidStatus.json()).toMatchObject({ error: 'PPA membership status is invalid.' });

    const singleNameCheck = await request.post(`/api/players/${singleNameId}/ppa-membership/check`, {
      headers: authHeaders(adminToken, clubId),
    });
    expect(singleNameCheck.status()).toBe(400);
    expect(await singleNameCheck.json()).toMatchObject({ error: 'Player name needs at least a first and last name for PPA lookup.' });

    const viewerUsername = `ppa-viewer-${suffix}`;
    const password = 'pass123';
    await createUser(request, adminToken, { username: viewerUsername, password, role: 'viewer', clubId });
    const viewerToken = await login(request, viewerUsername, password);
    const viewerCheck = await request.post(`/api/players/${singleNameId}/ppa-membership/check`, {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(viewerCheck.status()).toBe(403);

    const crossClubCheck = await request.post(`/api/players/${singleNameId}/ppa-membership/check`, {
      headers: authHeaders(adminToken, otherClubId),
    });
    expect(crossClubCheck.status()).toBe(404);
  });

});
