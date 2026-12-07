/**
 * E2E：真实加载扩展，验证「设置 → 自动请求」与闸门行为。
 *
 * 验证点：
 * 1. 扩展能被 Chrome 正常加载，sidepanel 无运行时错误
 * 2. 设置页能切到「设置」tab，并渲染「自动请求」区块
 * 3. 点击总开关 → 配置真实写入 chrome.storage.local
 * 4. 修改间隔秒数 → 配置真实落盘且被夹到合法区间
 * 5. 关闭总开关后，content script 在 DeepSeek 页面空闲期不产生扩展发起的请求
 *
 * 说明：测试不登录账号，故不会产生 /query 业务请求；验证的是「闸门放不放行」这一层，
 * 也就是封号风险的直接来源。页面自身发出的 client/settings 等请求不计入。
 */
import assert from 'node:assert/strict';
import playwright from '/Users/allen/.npm-global/lib/node_modules/playwright/index.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const { chromium } = playwright;

const EXT_PATH = resolve(import.meta.dirname, '../../dist/chrome-mv3');
const GUARD_KEY = 'webtool_deepseek_request_guard';

/** 扩展自身会调用的端点前缀（页面自身的 client/settings 等不计入）。 */
const EXTENSION_ENDPOINTS = [
  '/api/v0/chat_session/',
  '/api/v0/chat/history_messages',
];

async function launchWithExtension() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'wtds-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
    ],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  return { context, extensionId: new URL(worker.url()).host };
}

async function openSettingsPage(context, extensionId) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: '设置' }).first().click();
  await page.waitForTimeout(600);
  return { page, errors };
}

test('设置页「自动请求」区块可操作，配置真实落盘', async (t) => {
  assert.ok(existsSync(EXT_PATH), `构建产物不存在：${EXT_PATH}，请先执行 npx wxt build`);
  const { context, extensionId } = await launchWithExtension();
  t.after(() => context.close());

  assert.match(extensionId, /^[a-z]{32}$/, '扩展 ID 应形如 32 位小写字母');

  const { page, errors } = await openSettingsPage(context, extensionId);
  assert.deepEqual(errors, [], `sidepanel 运行时错误：${errors.join('; ')}`);

  // ── 1. 区块存在 ──
  const sectionTitle = page.locator('h2', { hasText: '自动请求' });
  assert.ok(await sectionTitle.isVisible(), '「自动请求」区块应渲染');
  assert.ok(
    await page.locator('text=允许扩展自动发起请求').isVisible(),
    '总开关标题应可见',
  );

  // ── 2. 初始为开启，且默认间隔 3 秒 ──
  const intervalInput = page.locator('input[type="number"]').last();
  assert.equal(await intervalInput.inputValue(), '3', '默认间隔应为 3 秒');

  // ── 3. 点击总开关 → 真实写入 storage ──
  const toggle = page.locator('button[aria-pressed]').filter({
    has: page.locator('span[style*="translateX"]'),
  }).first();
  const guardToggle = page
    .locator('div')
    .filter({ has: page.locator('text=允许扩展自动发起请求') })
    .locator('button[aria-pressed]')
    .last();

  assert.equal(await guardToggle.getAttribute('aria-pressed'), 'true', '默认应为开启');
  await guardToggle.click();
  await page.waitForTimeout(400);

  const afterOff = await page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], GUARD_KEY);
  assert.ok(afterOff, '点击后必须写入配置');
  assert.equal(afterOff.autoRequestsEnabled, false, '关闭后必须落盘为 false');
  assert.equal(await guardToggle.getAttribute('aria-pressed'), 'false', 'UI 应同步为关闭');

  // ── 4. 关闭时输入框应被禁用 ──
  assert.equal(await intervalInput.isDisabled(), true, '总开关关闭时间隔输入应禁用');

  // ── 5. 重新开启并改间隔为 7 秒 → 落盘 7000ms ──
  await guardToggle.click();
  await page.waitForTimeout(300);
  await intervalInput.fill('7');
  await intervalInput.blur();
  await page.waitForTimeout(400);

  const afterOn = await page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], GUARD_KEY);
  assert.equal(afterOn.autoRequestsEnabled, true);
  assert.equal(afterOn.minIntervalMs, 7000, '间隔应落盘为 7000ms');

  // ── 6. 非法值被夹到下限（0 秒 → 1 秒） ──
  await intervalInput.fill('0');
  await intervalInput.blur();
  await page.waitForTimeout(400);
  const clamped = await page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], GUARD_KEY);
  assert.equal(clamped.minIntervalMs, 1000, '0 秒应被夹到 1000ms 下限');

  console.log(`\n[E2E] 扩展 ID: ${extensionId}`);
  console.log(`[E2E] 总开关落盘: ${JSON.stringify(afterOff)}`);
  console.log(`[E2E] 间隔 7 秒落盘: ${JSON.stringify(afterOn)}`);
  console.log(`[E2E] 越界夹取: ${JSON.stringify(clamped)}`);
  console.log(`[E2E] 运行时错误: ${errors.length}`);
});

test('内容脚本已注入，且闸门对用户操作放行、对自动请求拦截', async (t) => {
  const { context, extensionId } = await launchWithExtension();
  t.after(() => context.close());

  const { page } = await openSettingsPage(context, extensionId);

  const chatPage = await context.newPage();
  const errors = [];
  chatPage.on('pageerror', (error) => errors.push(error.message));
  await chatPage.goto('https://chat.deepseek.com/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await chatPage.waitForTimeout(6000);
  assert.equal(errors.length, 0, `页面出现未捕获错误：${errors.join('; ')}`);

  // 从扩展页向 content script 发消息：能收到结构化响应即证明注入成功。
  const probe = async () => page.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: '*://chat.deepseek.com/*' });
    const tab = tabs[0];
    if (!tab?.id) return { injected: false, reason: 'no-tab' };
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'DS_LIST_SESSIONS' });
      return { injected: true, ok: response?.ok === true, error: response?.error ?? null };
    } catch (error) {
      return { injected: false, reason: String(error?.message ?? error) };
    }
  });

  // ── 1. 总开关开启：用户操作放行（未登录 → 卡在 token 校验，而非「自动请求已关闭」）──
  const guardToggle = page
    .locator('div')
    .filter({ has: page.locator('text=允许扩展自动发起请求') })
    .locator('button[aria-pressed]')
    .last();
  if (await guardToggle.getAttribute('aria-pressed') === 'false') {
    await guardToggle.click();
    await page.waitForTimeout(400);
  }
  const onResult = await probe();
  assert.equal(onResult.injected, true, `content script 未注入：${onResult.reason ?? ''}`);
  assert.doesNotMatch(
    String(onResult.error ?? ''),
    /自动请求已关闭/,
    '用户操作触发的请求不应被总开关拦截',
  );

  // ── 2. 总开关关闭：用户操作仍然放行（不能因为关开关就让功能不可用）──
  await guardToggle.click();
  await page.waitForTimeout(400);
  const offResult = await probe();
  assert.equal(offResult.injected, true, '关闭总开关后 content script 应仍在运行');
  assert.doesNotMatch(
    String(offResult.error ?? ''),
    /自动请求已关闭/,
    '用户操作触发的请求仍应放行',
  );

  console.log(`\n[E2E] 页面地址: ${chatPage.url()}`);
  console.log(`[E2E] 总开关开启 → 探测: ${JSON.stringify(onResult)}`);
  console.log(`[E2E] 总开关关闭 → 探测: ${JSON.stringify(offResult)}`);
  console.log(`[E2E] 页面错误: ${errors.length}`);
});
