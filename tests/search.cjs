// Run with npm test. Add --capture to save local screenshots.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.FOX_PLAYWRIGHT || 'playwright');
const out = path.join(__dirname, '..', 'artifacts');
const file = path.join(__dirname, '..', 'dist', 'index.html');
const home = 'http://127.0.0.1:53782/judge/';
const api = 'https://fox-review-test-d6fzv5mha3a1c52e-1524886985.ap-shanghai.app.tcloudbase.com/boyun-search-api';
const capture = process.argv.includes('--capture');

async function stored(page) {
  return page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage).sort())));
}

async function run() {
  if (capture) await fs.mkdir(out, { recursive: true });
  const html = await fs.readFile(file), hash = crypto.createHash('sha256').update(html).digest('hex');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined, headless: true, args: ['--disable-background-networking'] });
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce', acceptDownloads: true });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(home).origin });
    const unexpected = [], errors = [], visits = [], apiCalls = [];
    let popupUrl = null;
    ctx.on('page', p => {
      p.on('pageerror', e => errors.push(e.message));
      p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    });
    await ctx.route('**/*', async r => {
      const q = r.request(), url = q.url();
      if (q.method() === 'GET' && q.isNavigationRequest() && q.resourceType() === 'document') {
        if (url === home) { visits.push('入口'); return r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }); }
        if (popupUrl && url === popupUrl) { visits.push('本地原文替身'); popupUrl = null; return r.fulfill({ body: '<meta charset="utf-8"><title>离线原文替身</title>', contentType: 'text/html; charset=utf-8' }); }
      }
      if (url.startsWith(api + '/api/')) {
        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type' };
        const name = url.split('/').pop();
        apiCalls.push(name);
        if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
        if (name === 'status') return r.fulfill({ headers, json: { searchReady: true, gaps: [] } });
        if (name === 'search') return r.fulfill({ headers, status: 200, json: { error: '离线仓库测试：上游暂不可用' } });
        if (name === 'filter') return r.fulfill({ headers, status: 200, json: { error: '离线仓库测试：AI 暂不可用' } });
        return r.fulfill({ headers, status: 404, json: { error: '接口不存在。' } });
      }
      unexpected.push(q.method() + ' ' + url);
      return r.abort();
    });
    await ctx.routeWebSocket('**/*', ws => { unexpected.push('WebSocket ' + ws.url()); ws.close(); });

    const p = await ctx.newPage(), l = s => p.locator(s), click = s => l(s).click(), txt = s => l(s).innerText();
    const frame = p.frameLocator('#searchTitle');
    p.setDefaultTimeout(15000);
    const noOverflow = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '页面横向溢出');
    const visible = s => l(s).waitFor({ state: 'visible' });
    const card = async (expectedCount, shot) => {
      await click('#openShareCard');
      await visible('#shareImage');
      assert.match(await l('#shareImage').getAttribute('alt'), new RegExp('完成 ' + expectedCount + ' 道题'));
      assert.match(await l('#sharePreview').inputValue(), new RegExp('看过 ' + expectedCount + ' 道题'));
      const [download] = await Promise.all([p.waitForEvent('download'), p.getByRole('link', { name: '保存图片', exact: true }).click()]);
      assert.equal(await download.failure(), null);
      assert.match(download.suggestedFilename(), /\.png$/i);
      const bytes = await fs.readFile(await download.path());
      assert.ok(bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')));
      const dimensions = await p.evaluate(async data => {
        const im = new Image(); im.src = 'data:image/png;base64,' + data; await im.decode(); return [im.naturalWidth, im.naturalHeight];
      }, bytes.toString('base64'));
      assert.deepEqual(dimensions, [1080, 1350]);
      if (capture && shot) await p.screenshot({ path: path.join(out, shot), animations: 'disabled' });
      await p.keyboard.press('Escape');
      await l('#shareDialog').waitFor({ state: 'hidden' });
      return bytes.length;
    };

    await p.goto(home, { waitUntil: 'networkidle' });
    await visible('#experienceNotice');
    assert.match(await txt('#guideCount'), /第 1 步，共 3 步/);
    await click('#guideNext'); await click('#guideNext');
    assert.match(await txt('#experienceNotice'), /模拟/);
    await click('#guideNext'); await visible('#home');
    const initial = await stored(p);
    const roundState = key => Object.fromEntries(Object.entries(JSON.parse(key)).filter(([name]) => name.startsWith('fox-judge-v2:round:')));
    assert.equal(await l('#searchOpen').count(), 1);
    assert.equal(await l('#openGame').count(), 1);

    await click('#searchOpen');
    assert.equal(await txt('#activeModule'), '山间寻答');
    assert.ok(await l('#livePilotLink').isVisible());
    await frame.locator('#idle-guide').waitFor({ state: 'visible' });
    await frame.locator('.idle-card[data-query="化妆品"]').click();
    await frame.locator('#skeleton').waitFor({ state: 'hidden' });
    await frame.locator('.result').first().waitFor();
    assert.equal(await frame.locator('.result').count(), 3, '上游不可用时回退到三条已收录示例');
    assert.deepEqual(await frame.locator('.verified summary').allTextContents(), ['模拟推广提示', '有争议']);
    await frame.locator('.verified summary').first().click();
    assert.ok((await frame.locator('.verified p').first().textContent()).startsWith('狐审团多数认为'));
    const searchShot = capture ? await p.screenshot({ animations: 'disabled' }) : null;
    const link = frame.locator('.result a[href*="zhihu.com"]').first();
    popupUrl = await link.getAttribute('href');
    const [tab] = await Promise.all([p.waitForEvent('popup'), link.click()]);
    await tab.waitForLoadState();
    assert.equal(await tab.title(), '离线原文替身');
    await tab.close(); await p.bringToFront();
    await visible('#searchScreen');
    assert.equal(await frame.locator('.result').count(), 3);
    assert.deepEqual(roundState(await stored(p)), roundState(initial), '搜索不改动作答进度');

    await click('#goHome');
    await click('#openGame');
    await visible('#draftScreen');
    await click('#openEarlySummary');
    await visible('#done');
    assert.equal(await txt('#completedCount'), '0');
    assert.equal(await l('#summaryList li').count(), 15, '零题也列出全部 15 题');
    assert.equal(await l('#summaryList .record-choice').filter({ hasText: '未作答' }).count(), 15);
    assert.ok(await l('#continueRound').isVisible());
    assert.ok(await l('#openShareCard').isVisible(), '提前小结页提供分享完成卡入口');
    const buttons = await p.evaluate(() => ['continueRound', 'openShareCard'].map(id => {
      const rect = document.getElementById(id).getBoundingClientRect();
      return { height: Math.round(rect.height), top: Math.round(rect.top) };
    }));
    assert.equal(buttons[0].height, buttons[1].height);
    assert.equal(buttons[0].top, buttons[1].top);
    await l('#summaryList .record-button').first().click();
    await visible('#settlement');
    assert.match(await txt('#choiceResult'), /未作答/);
    assert.equal(await l('#bars .bar-pct').count(), 3);
    assert.match(await txt('#majorityText'), /模拟多数/);
    assert.ok(await l('#commentSeedNote').isVisible());
    assert.ok(await l('#match').isHidden());
    await click('#next');
    await visible('#done');
    assert.deepEqual(roundState(await stored(p)), roundState(initial), '提前小结与分享不写入答题进度');
    await card(0, 'fox-share-zero.png');
    assert.deepEqual(roundState(await stored(p)), roundState(initial));

    await click('#continueRound');
    await visible('#draftScreen');
    const titles = [];
    for (let i = 1; i <= 15; i++) {
      assert.match(await txt('#stepLabel'), new RegExp('第 ' + i + ' 题'));
      const title = await txt('#title');
      titles.push(title);
      if (i === 14) assert.match(title, /DeepSeek.*API/i, 'DeepSeek API 联网搜索题排在第 14 位');
      await p.getByRole('button', { name: '未见明确推广线索', exact: true }).click();
      await visible('#settlement');
      if (/铝代铜/.test(title)) {
        assert.match(await txt('#majorityText'), /未见明确推广线索/);
        assert.deepEqual((await l('#bars .bar-pct').allTextContents()).map(x => x.trim()), ['18%', '67%', '15%']);
      }
      assert.match(await txt('#result'), /演示数据/);
      assert.match(await txt('#majorityText'), /模拟多数/);
      assert.match(await txt('#commentSeedNote'), /预置评论/);
      await click('#next');
      if (i === 1) {
        await visible('#draftScreen');
        await p.reload({ waitUntil: 'networkidle' });
        await click('#guideSkip').catch(() => {});
        await visible('#home');
        await click('#openGame');
        await visible('#draftScreen');
        assert.match(await txt('#roundProgress'), /1/, '刷新后保留已答进度');
        await click('#openEarlySummary');
        await visible('#done');
        assert.equal(await txt('#completedCount'), '1');
        assert.equal(await l('#summaryList .record-choice').filter({ hasText: '未作答' }).count(), 14);
        await card(1, 'fox-share-one.png');
        await click('#continueRound');
        await visible('#draftScreen');
      }
    }
    await visible('#done');
    assert.equal(await txt('#completedCount'), '15');
    assert.equal(new Set(titles).size, 15);
    assert.equal(await l('#summaryList li').count(), 15);
    assert.ok(await l('#continueRound').isHidden());
    const shareBytes = await card(15, 'fox-share-full.png');
    await click('#openShareCard');
    await visible('#shareImage');
    await click('#copyShare');
    await p.waitForFunction(() => document.getElementById('copyStatus').textContent === '配文已复制。');
    const copied = await p.evaluate(() => navigator.clipboard.readText());
    assert.equal(copied, await l('#sharePreview').inputValue());
    assert.match(copied, /拨云见山.*15 道题/);
    await p.keyboard.press('Escape');
    await l('#shareDialog').waitFor({ state: 'hidden' });

    for (const size of [{ width: 1024, height: 600 }, { width: 390, height: 844 }]) {
      await p.setViewportSize(size);
      await noOverflow();
    }
    assert.deepEqual(visits, ['入口', '本地原文替身', '入口'], '仅入口、原文替身与一次刷新');
    assert.deepEqual(unexpected, [], '除本地替身与云搜索接口外无其他请求');
    assert.deepEqual(errors, [], '页面与控制台无错误');
    assert.ok(apiCalls.includes('status') && apiCalls.includes('search'), '搜索接口经本地替身承接');
    if (capture && searchShot) await fs.writeFile(path.join(out, 'fox-search-fallback.png'), searchShot);
    console.log(`通过：${process.env.PLAYWRIGHT_CHANNEL || 'Chromium'} ${browser.version()}；入口 SHA256 ${hash}；三步引导、双入口、搜索兜底三条与两条标签说明、原文替身、零题提前小结与 0 题分享卡、刷新续答、15 题整轮、1 题与 15 题分享卡实际下载 1080×1350（${shareBytes} 字节）、实际复制配文、1024 与 390 无溢出。观察请求：${visits.join('、')}；其他请求/页面错误：0。`);
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
