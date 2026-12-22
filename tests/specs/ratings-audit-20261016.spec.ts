import path from 'path';
import { test, expect } from '@playwright/test';
import { authHeaders, createClub, createPlayer, getAdminToken, loginPageWithToken } from '../helpers/api';

test('18-player ratings board renders at desktop and phone widths and survives reload', async ({ page, request, baseURL }, info) => {
  test.skip(baseURL !== 'http://127.0.0.1:3003', 'Isolated audit clone only');
  const token = await getAdminToken(request);
  const club = await createClub(request, token, `Ratings visual ${Date.now()}`);
  const headers = authHeaders(token, club);
  const ids: number[] = [];
  const stamp = Date.now();
  for (let i = 0; i < 18; i++) ids.push(await createPlayer(request, token, club, `Audit ${stamp} Player ${String(i+1).padStart(2,'0')}`, 6-i*0.1));
  const sessionResponse = await request.post('/api/sessions', {headers, data:{name:'Ratings visual audit'}});
  expect(sessionResponse.ok()).toBe(true);
  const session = (await sessionResponse.json()).id;
  expect((await request.put(`/api/sessions/${session}/activate`, {headers,data:{}})).ok()).toBe(true);
  const published = await request.post(`/api/sessions/${session}/rounds`, {headers,data:{
    courts:Array.from({length:4},(_,i)=>({courtNumber:i+1,team1:ids.slice(i*4,i*4+2),team2:ids.slice(i*4+2,i*4+4)})),
    sittingOutIds:ids.slice(16), gameType:'rating',isRanked:true,autoGenerateNext:true,
    generationSettings:{activePlayerIds:ids,courtCount:4,sitOutCounts:{},ratingSitOutMode:'auto'},
  }});
  expect(published.ok()).toBe(true);
  const round = (await published.json()).round;
  const errors: string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await loginPageWithToken(page,token,club);
  await page.getByRole('link',{name:/Live/}).click();
  await expect(page.getByText('Round 1',{exact:true})).toBeVisible();
  for(const [name,width,height] of [['desktop',1440,1000],['phone',390,844]] as const){
    await page.setViewportSize({width,height});
    await expect(page.getByText('Court 4',{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
    await page.screenshot({path:path.resolve(__dirname,`../../output/ratings-audit-2026-10-16/${info.project.name}-${name}.png`),fullPage:true});
    await page.getByText('Court 4',{exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:path.resolve(__dirname,`../../output/ratings-audit-2026-10-16/${info.project.name}-${name}-court4.png`),fullPage:true});
  }
  await page.reload();
  await page.getByRole('link',{name:/Live/}).click();
  await expect(page.getByText('Round 1',{exact:true})).toBeVisible();
  for (const c of round.courts) expect((await request.put(`/api/session-round-courts/${c.id}/score`,{headers,data:{team1Score:11,team2Score:7}})).ok()).toBe(true);
  await page.reload();
  await page.getByRole('link',{name:/Live/}).click();
  await expect(page.getByText('Round 2',{exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});
