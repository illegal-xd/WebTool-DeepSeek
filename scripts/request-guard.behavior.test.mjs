/**
 * 自动请求闸门行为测试（真实执行）。
 *
 * 用 esbuild 把 core/request-guard.ts 转译为 ESM，配一个最小 chrome.storage 打桩后
 * 真实调用 acquireAutoRequestSlot，验证总开关与最小间隔确实生效——而不是只匹配源码文本。
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
// 直接从 pnpm 存储导入：本仓库未把 esbuild 提升为顶层依赖。
const { transformSync } = await import('../node_modules/.pnpm/esbuild@0.27.7/node_modules/esbuild/lib/main.js');

const source = readFileSync(new URL('../core/request-guard.ts', import.meta.url), 'utf8');

/** 每个用例拿到一份全新模块实例（避免模块级缓存互相污染）。 */
async function loadGuard(initial = {}) {
  const store = { ...initial };
  const listeners = [];
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => (key in store ? { [key]: store[key] } : {}),
        set: async (items) => {
          for (const [k, v] of Object.entries(items)) {
            const oldValue = store[k];
            store[k] = v;
            for (const fn of listeners) fn({ [k]: { oldValue, newValue: v } }, 'local');
          }
        },
      },
      onChanged: { addListener: (fn) => listeners.push(fn) },
    },
  };

  const { code } = transformSync(source, { loader: 'ts', format: 'esm', target: 'es2022' });
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  const file = join(dir, `guard-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, code);
  const mod = await import(pathToFileURL(file).href);
  return { mod, store };
}

test('默认配置：总开关开启，间隔 3s', async () => {
  const { mod } = await loadGuard();
  const config = await mod.getRequestGuardConfig();
  assert.equal(config.autoRequestsEnabled, true);
  assert.equal(config.minIntervalMs, 3000);
});

test('总开关关闭 → 自动请求立即被拒（不排队、不等待）', async () => {
  const { mod } = await loadGuard();
  await mod.saveRequestGuardConfig({ autoRequestsEnabled: false });
  const started = Date.now();
  const allowed = await mod.acquireAutoRequestSlot();
  assert.equal(allowed, false, '自动请求必须被拒绝');
  assert.ok(Date.now() - started < 100, '拒绝必须是立即的，不能先等一个间隔');
});

test('总开关关闭 → 用户操作触发的请求仍然放行', async () => {
  const { mod } = await loadGuard();
  await mod.saveRequestGuardConfig({ autoRequestsEnabled: false, minIntervalMs: 1000 });
  assert.equal(await mod.acquireAutoRequestSlot({ automatic: false }), true);
});

test('最小间隔生效：连续两次自动请求至少间隔 minIntervalMs', async () => {
  const { mod } = await loadGuard();
  await mod.saveRequestGuardConfig({ minIntervalMs: 1000 });
  const t1 = Date.now();
  assert.equal(await mod.acquireAutoRequestSlot(), true);
  assert.equal(await mod.acquireAutoRequestSlot(), true);
  const gap = Date.now() - t1;
  assert.ok(gap >= 1000, `两次请求间隔应 >= 1000ms，实际 ${gap}ms`);
});

test('并发请求按 FIFO 依次放行，不叠加也不并发穿透', async () => {
  const { mod } = await loadGuard();
  await mod.saveRequestGuardConfig({ minIntervalMs: 1000 });
  const started = Date.now();
  const results = await Promise.all([
    mod.acquireAutoRequestSlot(),
    mod.acquireAutoRequestSlot(),
    mod.acquireAutoRequestSlot(),
  ]);
  assert.deepEqual(results, [true, true, true]);
  // 3 次请求 → 至少 2 个间隔。
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 2000, `3 次请求应 >= 2000ms，实际 ${elapsed}ms`);
});

test('排队期间关闭总开关 → 已排队的自动请求放弃', async () => {
  const { mod } = await loadGuard();
  await mod.saveRequestGuardConfig({ minIntervalMs: 1000 });
  await mod.acquireAutoRequestSlot(); // 占满第一个间隔
  const pending = mod.acquireAutoRequestSlot();
  await mod.saveRequestGuardConfig({ autoRequestsEnabled: false });
  assert.equal(await pending, false, '排队中关开关必须放弃');
});

test('间隔被夹到 [1s, 120s]，非法值回退默认', async () => {
  const { mod } = await loadGuard();
  assert.equal((await mod.saveRequestGuardConfig({ minIntervalMs: 0 })).minIntervalMs, 1000);
  assert.equal((await mod.saveRequestGuardConfig({ minIntervalMs: 10 })).minIntervalMs, 1000);
  assert.equal((await mod.saveRequestGuardConfig({ minIntervalMs: 999999 })).minIntervalMs, 120000);
  assert.equal((await mod.saveRequestGuardConfig({ minIntervalMs: 2500.6 })).minIntervalMs, 2501);
});

test('旧数据/缺字段不得误判为关闭', async () => {
  const { mod } = await loadGuard({ webtool_deepseek_request_guard: { minIntervalMs: 5000 } });
  assert.equal((await mod.getRequestGuardConfig()).autoRequestsEnabled, true);
  assert.equal((await mod.getRequestGuardConfig()).minIntervalMs, 5000);
});

test('配置变化会通知订阅者（关闭时作废挂起动作）', async () => {
  const { mod } = await loadGuard();
  const seen = [];
  mod.subscribeRequestGuardConfig((config) => seen.push(config.autoRequestsEnabled));
  await mod.saveRequestGuardConfig({ autoRequestsEnabled: false });
  assert.deepEqual(seen, [false]);
});

test('关闭总开关时抛出可读错误', async () => {
  const { mod } = await loadGuard();
  const error = new mod.AutoRequestDisabledError();
  assert.match(error.message, /设置 → 自动请求/);
  assert.equal(error.name, 'AutoRequestDisabledError');
});
