// Drives the built offline pilot in Edge and asserts the five acceptance cases.
import { chromium } from 'playwright';

const target = new URL('../dist/拨云见山-独立评审试点.html', import.meta.url).href;
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  headless: true
});
const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
await page.goto(target);
await page.waitForFunction(() => !document.getElementById('pass').disabled, null, { timeout: 90000 });
check('离线页初始化', true, await page.textContent('#phase'));
const promptStyle = await page.evaluate(() => {
  const element = document.getElementById('feedback');
  const style = getComputedStyle(element);
  return { bg: style.backgroundColor, color: style.color, display: style.display };
});
check('提示条为黑底白字', promptStyle.bg === 'rgb(25, 24, 23)' && promptStyle.color === 'rgb(254, 254, 254)',
  JSON.stringify(promptStyle));
check('初始无提示条', promptStyle.display === 'none', promptStyle.display);

const noticeCount = () => page.locator('#results details.notice').count();
const feedback = () => page.textContent('#feedback');
const verdict = () => page.textContent('#verdict');

// 1. Qualified path: 2 matching + 1 no + 1 unsure, plus duplicate refusal.
await page.click('#pass');
await page.waitForFunction(() => document.getElementById('verdict').hidden === false, null, { timeout: 30000 });
await page.waitForFunction(() => !document.getElementById('low').disabled);
check('达标场景封存', (await verdict()).includes('达到测试提示门槛'), await verdict());
check('达标需 5 张有效票', (await verdict()).includes('有效 5 票'), await verdict());
check('达标后搜索显示提示', (await noticeCount()) === 1, `notice=${await noticeCount()}`);
check('重复票已拦截', (await feedback()).includes('重复票已拦截'), await feedback());
check('演练达标按钮高亮', (await page.getAttribute('#pass', 'class')).includes('ink-button'));
check('其他演练按钮恢复描边', (await page.getAttribute('#low', 'class')).includes('line-button'));
check('黑色提示条可见', await page.locator('#feedback').isVisible());
check('进度走到搜索提示', ['done', 'now'].includes(await page.getAttribute('#step-search', 'data-state')));

// 3. Low turnout archives without a notice.
await page.click('#low');
await page.waitForFunction(() => document.getElementById('verdict').hidden === false, null, { timeout: 30000 });
await page.waitForFunction(() => !document.getElementById('dispute').disabled);
check('票少只归档', (await verdict()).includes('有效票不足'), await verdict());
check('票少按 5 票门槛', (await verdict()).includes('有效 3 票'), await verdict());
check('票少无提示', (await noticeCount()) === 0);
check('演练票少按钮高亮', (await page.getAttribute('#low', 'class')).includes('ink-button'));
check('演练达标按钮恢复描边', (await page.getAttribute('#pass', 'class')).includes('line-button'));

// 4. Evidence conflict archives without a notice.
await page.click('#dispute');
await page.waitForFunction(() => document.getElementById('verdict').hidden === false, null, { timeout: 30000 });
await page.waitForFunction(() => !document.getElementById('uncertain').disabled);
check('证据分歧只归档', (await verdict()).includes('证据位置或线索有分歧'), await verdict());
check('证据分歧用 5 票样本', (await verdict()).includes('有效 5 票'), await verdict());
check('分歧无提示', (await noticeCount()) === 0);

// 5. Unsure majority keeps the question and marks it uncertain.
await page.click('#uncertain');
await page.waitForFunction(() => document.getElementById('verdict').hidden === false, null, { timeout: 30000 });
await page.waitForFunction(() => !document.getElementById('search').disabled);
check('多数无法判断保留并标记', (await verdict()).includes('多数无法判断'), await verdict());
check('无法判断票数最多', (await verdict()).includes('无法判断 4 票'), await verdict());
check('无法判断不挂提示', (await noticeCount()) === 0);
check('无法判断题目仍在搜索', (await page.locator('#results article.result').count()) === 2,
  await page.textContent('#search-status'));

// 6. Unknown answer from upstream carries no notice.
await page.fill('#query', '泥料');
await page.press('#query', 'Enter');
await page.waitForFunction(() => document.getElementById('search-status').textContent.includes('1 条'), null, { timeout: 15000 });
check('未收录回答无标签', (await page.locator('#results article.result').count()) === 1 && (await noticeCount()) === 0,
  await page.textContent('#search-status'));
check('搜索有提示', (await feedback()).includes('已搜索「泥料」'), await feedback());

check('无脚本异常', errors.length === 0, errors.join(' | '));
if (process.argv.includes('--capture')) {
  const { mkdir } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const artifacts = new URL('../artifacts/', import.meta.url);
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('fox-pilot.png', artifacts)), fullPage: true });
}
await browser.close();
const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
