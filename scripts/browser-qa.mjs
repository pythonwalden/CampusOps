import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.CAMPUSOPS_URL ?? 'http://127.0.0.1:3000';
const executablePath = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const request = '明天下午 15:00 优先约 4 人研讨间 2 小时，要插座；没有就改 16:00。用途是小组讨论。顺便从图书馆取一份材料送到 A03 公寓，跑腿费 6 元，17:30 前送到。';
mkdirSync('docs/assets', { recursive: true });
const errors = [];
const browser = await chromium.launch({ executablePath, headless: true });
try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await desktop.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByText('规则模拟 · 本地演示', { exact: true }).waitFor({ timeout: 10000 });
  await page.locator('#request').fill(request);
  await page.getByRole('button', { name: /开始编排/ }).click();
  await page.getByText('待确认方案').waitFor({ timeout: 10000 });
  if (await page.locator('.action-card').count() !== 2) throw new Error('Expected reservation and errand in the pending plan');
  await page.screenshot({ path: 'docs/assets/campusops-desktop-confirmation.png', fullPage: true });
  await page.getByRole('button', { name: /核对无误，确认执行/ }).click();
  await page.getByText('已提交到事务').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.record-columns')?.innerText.includes('RSV-'), null, { timeout: 5000 });
  const receipt = await page.locator('.receipt').innerText();
  const records = await page.locator('.record-columns').innerText();
  if (!receipt.includes('研讨间') || !receipt.includes('图书馆') || !records.includes('RSV-') || !records.includes('ERR-')) throw new Error('Receipt or DB-backed personal records are incomplete');
  await page.screenshot({ path: 'docs/assets/campusops-desktop-receipt.png', fullPage: true });

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const mobilePage = await mobile.newPage();
  mobilePage.on('pageerror', error => errors.push(error.message));
  mobilePage.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await mobilePage.goto(base, { waitUntil: 'networkidle' });
  await mobilePage.locator('#request').fill(request);
  await mobilePage.getByRole('button', { name: /开始编排/ }).click();
  await mobilePage.getByText('待确认方案').waitFor({ timeout: 10000 });
  await mobilePage.getByRole('button', { name: /核对无误，确认执行/ }).click();
  await mobilePage.getByText('已提交到事务').waitFor({ timeout: 10000 });
  await mobilePage.waitForFunction(() => document.querySelector('.record-columns')?.innerText.includes('RSV-'), null, { timeout: 5000 });
  const width = await mobilePage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  if (width.viewport !== 390 || width.content !== 390) throw new Error(`Mobile overflow: ${JSON.stringify(width)}`);
  await mobilePage.screenshot({ path: 'docs/assets/campusops-mobile-390-receipt.png', fullPage: true });

  const followup = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const followupPage = await followup.newPage();
  followupPage.on('pageerror', error => errors.push(error.message));
  followupPage.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await followupPage.goto(base, { waitUntil: 'networkidle' });
  await followupPage.getByRole('button', { name: /缺少截止时间/ }).click();
  await followupPage.getByRole('button', { name: /开始编排/ }).click();
  await followupPage.getByText('请问希望最晚几点送到？', { exact: true }).waitFor({ timeout: 10000 });
  const runBefore = await followupPage.locator('.section-divider span').nth(1).innerText();
  await followupPage.locator('.question input').fill('17:30 前送到');
  await followupPage.getByRole('button', { name: /补充/ }).click();
  await followupPage.getByText('待确认方案').waitFor({ timeout: 10000 });
  const runAfter = await followupPage.locator('.section-divider span').nth(1).innerText();
  if (runBefore !== runAfter) throw new Error('Clarification created a new run instead of continuing the same run');
  await followupPage.getByRole('button', { name: /取消本方案/ }).click();
  await followupPage.getByText('方案已取消').waitFor({ timeout: 10000 });
  const beforeReset = await followupPage.locator('.record-columns').innerText();
  if (beforeReset.includes('ERR-')) throw new Error('Cancelled pending plan was written to personal records');
  await followupPage.getByRole('button', { name: /重置会话/ }).click();
  await followupPage.waitForFunction(() => document.querySelectorAll('.section-divider span')[1]?.textContent === '等待调度输入');
  await followupPage.getByRole('button', { name: /评测与设计/ }).click();
  await followupPage.getByText('DESIGN NOTES / 设计记录', { exact: true }).waitFor({ timeout: 5000 });

  const verify = await page.evaluate(() => ({ tokenRendered: /confirmation_token|[a-f0-9]{64}/i.test(document.body.innerText), status: document.querySelector('.status')?.textContent }));
  if (verify.tokenRendered || verify.status !== '已核验提交') throw new Error('Token visibility or committed status check failed');
  if (errors.length) throw new Error(`Browser console errors: ${JSON.stringify(errors)}`);
  console.log(JSON.stringify({ mode: 'mock', desktop: 'confirmed reservation + errand', mobile390: width, sameRunClarification: runBefore === runAfter, cancellation: 'no write', sessionReset: 'passed', screenshots: ['docs/assets/campusops-desktop-confirmation.png', 'docs/assets/campusops-desktop-receipt.png', 'docs/assets/campusops-mobile-390-receipt.png'], consoleErrors: errors.length, tokenRendered: verify.tokenRendered }));
} finally {
  await browser.close();
}
