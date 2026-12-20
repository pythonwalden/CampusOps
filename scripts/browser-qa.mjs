import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.CAMPUSOPS_URL ?? 'http://127.0.0.1:3000';
const executablePath = process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
mkdirSync('docs/assets', { recursive: true });
mkdirSync('qa-artifacts', { recursive: true });

const errors = [];
const health = await fetch(`${base}/api/health`).then(response => response.json());
if (!health?.time?.today) throw new Error('Health did not return today');
const tomorrow = new Date(`${health.time.today}T00:00:00Z`);
tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
const tomorrowIso = tomorrow.toISOString().slice(0, 10);
const browser = await chromium.launch({ executablePath, headless: true });
const watch = page => {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
};

const waitForText = (page, selector, text, timeout = 12000) => page.locator(selector).filter({ hasText: text }).waitFor({ timeout });

try {
  // ---------- Manual-first desktop path ----------
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const owner = await desktop.newPage();
  owner.on('dialog', dialog => dialog.accept());
  watch(owner);
  await owner.goto(base, { waitUntil: 'networkidle' });
  await owner.getByRole('heading', { name: /约场地，发跑腿/ }).waitFor({ timeout: 10000 });
  if (await owner.getByRole('heading', { name: /今天要办什么/ }).count()) throw new Error('Old AI-first hero is still rendered');
  if (await owner.locator('#assistant').getAttribute('open') !== null) throw new Error('The optional assistant should start collapsed');
  await owner.locator('.availability-board .room-row').first().waitFor({ timeout: 10000 });
  await owner.getByText('规则模拟 · 本地演示', { exact: false }).count().then(count => {
    if (count > 0) throw new Error('Old top-level AI provider badge is still rendered');
  });
  await owner.screenshot({ path: 'docs/assets/campusops-home-desktop.png', fullPage: true });

  // Pick a free slot from the grid, then submit the ordinary form without saying anything to the model.
  const tomorrowTab = owner.locator(`.date-tab[data-date="${tomorrowIso}"]`);
  if (await tomorrowTab.getAttribute('aria-pressed') !== 'true') await tomorrowTab.click();
  await owner.locator(`.availability-board[data-date="${tomorrowIso}"] .room-row`).first().waitFor({ timeout: 10000 });
  if (await owner.locator(`.availability-board[data-date="${tomorrowIso}"] .room-row`).count() !== 4) throw new Error('Expected four room rows');
  const freeSlot = owner.locator(`.availability-board[data-date="${tomorrowIso}"] .avail-block[data-room="r-b1-204"][data-start="16:00"][data-state="free"]`);
  await freeSlot.waitFor({ timeout: 10000 });
  const slotEnd = await freeSlot.getAttribute('data-end');
  await freeSlot.click();
  await owner.waitForFunction(() => document.querySelector('#booking-purpose')?.value === '小组讨论');
  const startSelect = owner.locator('#book .booking-grid label').filter({ hasText: '开始' }).locator('select');
  const endSelect = owner.locator('#book .booking-grid label').filter({ hasText: '结束' }).locator('select');
  if (await startSelect.inputValue() !== '16:00') throw new Error('Picking a slot did not fill the start select');
  if (await endSelect.inputValue() !== slotEnd) throw new Error('Picking a slot did not fill the end select');
  await endSelect.selectOption('18:00');
  await owner.locator('#booking-purpose').fill('小组讨论 · 验收');
  await owner.locator('#book').getByRole('button', { name: /确认预约/ }).click();
  await waitForText(owner, '#book .inline-note.ok', '已预约');
  const bookingNote = await owner.locator('#book .inline-note.ok').innerText();
  const rsv = bookingNote.match(/RSV-\d{8}-\d{4}/)?.[0];
  if (!rsv) throw new Error(`Booking did not return a reservation id: ${bookingNote}`);
  await owner.locator(`#mine .my-card[data-res-id="${rsv}"]`).waitFor({ timeout: 10000 });
  await owner.waitForFunction(({ date, room }) => {
    const blocks = [...document.querySelectorAll(`.availability-board[data-date="${date}"] .avail-block`)];
    return blocks.some(block => block.dataset.room === room && block.dataset.state === 'busy' && block.dataset.start <= '16:00' && block.dataset.end > '16:00');
  }, { date: tomorrowIso, room: 'r-b1-204' }, { timeout: 10000 });
  await owner.screenshot({ path: 'docs/assets/campusops-booking-desktop.png', fullPage: true });

  // Cancel the booking through the ordinary button, with a real browser confirm.
  await owner.locator(`#mine .my-card[data-res-id="${rsv}"]`).getByRole('button', { name: '取消预约' }).click();
  await waitForText(owner, '#mine .inline-note.ok', '已取消');
  await owner.waitForFunction(({ date, room }) => {
    const blocks = [...document.querySelectorAll(`.availability-board[data-date="${date}"] .avail-block`)];
    return blocks.some(block => block.dataset.room === room && block.dataset.state === 'free' && block.dataset.start === '16:00');
  }, { date: tomorrowIso, room: 'r-b1-204' }, { timeout: 10000 });
  const cancelledBooking = await owner.locator(`#mine .my-card[data-res-id="${rsv}"]`).innerText();
  if (!cancelledBooking.includes('已取消')) throw new Error('Cancelled reservation is not marked as cancelled');

  // ---------- Two ordinary users publish and accept an errand ----------
  const item = `验收资料袋 ${Date.now().toString().slice(-6)}`;
  const errandForm = owner.locator('#new-errand');
  await errandForm.getByLabel('从哪儿取').fill('菜鸟驿站');
  await errandForm.getByLabel('送到哪儿').fill('图书馆 B1 入口');
  await errandForm.getByLabel('带什么').fill(item);
  await errandForm.getByLabel('跑腿费（元）').fill('7.5');
  await errandForm.getByLabel('最晚送到').fill(`${tomorrowIso}T18:00`);
  await errandForm.getByLabel('备注（选填）').fill('验收用，请放门卫处');
  await errandForm.getByRole('button', { name: /发布到广场/ }).click();
  await waitForText(owner, '#new-errand .inline-note.ok', '已经发布到跑腿广场');
  const ownerCard = owner.locator('#errands .errand-card').filter({ hasText: item });
  await ownerCard.waitFor({ timeout: 10000 });
  const errandId = await ownerCard.getAttribute('data-errand-id');
  if (!errandId) throw new Error('Published errand has no data-errand-id');
  if (!(await ownerCard.innerText()).includes('待接单')) throw new Error('New errand is not marked as open');
  if (!(await ownerCard.getByRole('button', { name: '撤销发布' }).count())) throw new Error('Owner cannot see the withdraw button for a manual errand');

  const acceptorContext = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const acceptor = await acceptorContext.newPage();
  acceptor.on('dialog', dialog => dialog.accept());
  watch(acceptor);
  await acceptor.goto(base, { waitUntil: 'networkidle' });
  await acceptor.getByRole('heading', { name: /约场地，发跑腿/ }).waitFor({ timeout: 10000 });
  const acceptorCard = acceptor.locator('#errands .errand-card').filter({ hasText: item });
  await acceptorCard.waitFor({ timeout: 10000 });
  await acceptorCard.getByRole('button', { name: '接这单' }).click();
  await waitForText(acceptor, '#errands .inline-note.ok', '已接单');
  if (!(await acceptorCard.locator('.errand-status').innerText()).includes('已接单')) throw new Error('Accept did not change the errand status');
  if (!(await acceptorCard.getByRole('button', { name: '取消接单' }).count())) throw new Error('Acceptor cannot see the release button');

  // Owner refreshes normally and sees who accepted.
  await owner.locator('#errands').getByRole('button', { name: /刷新/ }).click();
  await owner.waitForFunction(id => document.querySelector(`#errands .errand-card[data-errand-id="${id}"] .errand-status`)?.textContent?.includes('已接单'), errandId, { timeout: 10000 });
  const acceptedByText = await ownerCard.innerText();
  if (!acceptedByText.includes('接了这单')) throw new Error('Owner cannot see who accepted the errand');
  await owner.evaluate(() => window.scrollTo(0, 0));
  await owner.screenshot({ path: 'docs/assets/campusops-errands-desktop.png', fullPage: true });

  // Acceptor releases it; it returns to the open board.
  await acceptorCard.getByRole('button', { name: '取消接单' }).click();
  await waitForText(acceptor, '#errands .inline-note.ok', '已取消接单');
  if (!(await acceptorCard.locator('.errand-status').innerText()).includes('待接单')) throw new Error('Release did not return the errand to open');
  await acceptorCard.getByRole('button', { name: '接这单' }).click();
  await waitForText(acceptor, '#errands .inline-note.ok', '已接单');
  if (!(await acceptorCard.locator('.errand-status').innerText()).includes('已接单')) throw new Error('Second accept did not stick');

  // Owner can withdraw an accepted errand from the normal button; no model involved.
  await owner.locator('#errands').getByRole('button', { name: /刷新/ }).click();
  await owner.waitForFunction(id => document.querySelector(`#errands .errand-card[data-errand-id="${id}"] .errand-status`)?.textContent?.includes('已接单'), errandId, { timeout: 10000 });
  await ownerCard.getByRole('button', { name: '撤销发布' }).click();
  await waitForText(owner, '#errands .inline-note.ok', '已撤销发布');
  await owner.waitForFunction(id => !document.querySelector(`#errands .errand-card[data-errand-id="${id}"]`), errandId, { timeout: 10000 });
  const mineErrand = owner.locator('#mine .my-card').filter({ hasText: item });
  await mineErrand.waitFor({ timeout: 10000 });
  if (!(await mineErrand.innerText()).includes('已取消')) throw new Error('Withdrawn errand is not marked as cancelled in my records');

  // ---------- The assistant is still available as a collapsed secondary helper ----------
  await owner.locator('#assistant > summary').click();
  await owner.locator('#assistant #request').waitFor({ state: 'visible' });
  await owner.locator('#assistant .example-chip').first().click();
  await owner.getByRole('button', { name: /让助理先看看/ }).click();
  await owner.locator('#assistant .actions').waitFor({ timeout: 20000 });
  if (await owner.locator('#assistant .action-card').count() !== 2) throw new Error('Assistant should still offer one room and one errand for confirmation');
  await owner.getByRole('button', { name: /核对一下，确认执行/ }).click();
  await owner.locator('#assistant .receipt').waitFor({ timeout: 20000 });
  const receipt = await owner.locator('#assistant .receipt').innerText();
  if (!receipt.includes('RSV-') || !receipt.includes('ERR-')) throw new Error('Assistant confirmation did not show a complete receipt');

  // ---------- Mobile layout ----------
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const mobilePage = await mobile.newPage();
  watch(mobilePage);
  await mobilePage.goto(base, { waitUntil: 'networkidle' });
  await mobilePage.getByRole('heading', { name: /约场地，发跑腿/ }).waitFor({ timeout: 10000 });
  await mobilePage.locator('.availability-board .room-row').first().waitFor({ timeout: 10000 });
  const width = await mobilePage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  if (width.viewport !== 390 || width.content !== 390) throw new Error(`Mobile overflow: ${JSON.stringify(width)}`);
  await mobilePage.screenshot({ path: 'docs/assets/campusops-home-mobile-390.png', fullPage: true });

  if (errors.length) throw new Error(`Browser console errors: ${JSON.stringify(errors)}`);
  console.log(JSON.stringify({
    mode: 'mock',
    manualBooking: 'picked free slot, submitted form, cancelled, board returned to free',
    bookingId: rsv,
    manualErrand: 'publish, accept, release, accept again, owner withdraw: all passed',
    errandId,
    assistantOptional: 'collapsed by default; still produced and confirmed its own receipt',
    mobile390: width,
    screenshots: [
      'docs/assets/campusops-home-desktop.png',
      'docs/assets/campusops-booking-desktop.png',
      'docs/assets/campusops-errands-desktop.png',
      'docs/assets/campusops-home-mobile-390.png'
    ],
    consoleErrors: errors.length
  }));
} finally {
  await browser.close();
}
