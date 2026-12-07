/**
 * 自动请求治理（唯一闸门）。
 *
 * 背景：扩展会在用户不操作时自行发起请求——自动续聊代发消息、会话列表翻页、
 * 历史/删除/重命名。这些请求会连带触发 DeepSeek 页面自身的 `/query` 与
 * `/telemetry` 上报，短时间高频连发与真人操作差异明显，存在封号风险。
 *
 * 本模块是所有自动请求的**唯一**出口：
 * - 总开关 `autoRequestsEnabled`：关闭后扩展不再发起任何自动请求；
 * - 最小间隔 `minIntervalMs`：全局 FIFO 队列 + 抖动，避免突发连发。
 *
 * 配置存 `chrome.storage.local`，三个上下文（background / content / sidepanel）
 * 直接读写，靠 `storage.onChanged` 同步，无需新增消息类型。
 */

const STORAGE_KEY = 'webtool_deepseek_request_guard';

/** 最小间隔下限：低于 1s 已无意义（页面自身请求也需要时间）。 */
export const MIN_INTERVAL_FLOOR_MS = 1000;
/** 最小间隔上限：防止用户误设为极大值导致功能像卡死。 */
export const MIN_INTERVAL_CEIL_MS = 120000;

export interface RequestGuardConfig {
  /** 总开关：false 时所有自动请求直接拒绝，不排队、不发包。 */
  autoRequestsEnabled: boolean;
  /** 两次自动请求之间的最小间隔（毫秒）。 */
  minIntervalMs: number;
}

export const DEFAULT_REQUEST_GUARD_CONFIG: RequestGuardConfig = {
  autoRequestsEnabled: true,
  minIntervalMs: 3000,
};

export function normalizeRequestGuardConfig(raw: unknown): RequestGuardConfig {
  const record = raw && typeof raw === 'object' ? (raw as Partial<RequestGuardConfig>) : {};
  const interval = typeof record.minIntervalMs === 'number' && Number.isFinite(record.minIntervalMs)
    ? record.minIntervalMs
    : DEFAULT_REQUEST_GUARD_CONFIG.minIntervalMs;
  return {
    // 未写入过配置时按默认开启；只有显式 false 才算关闭。
    autoRequestsEnabled: record.autoRequestsEnabled !== false,
    minIntervalMs: Math.min(MIN_INTERVAL_CEIL_MS, Math.max(MIN_INTERVAL_FLOOR_MS, Math.round(interval))),
  };
}

/** 总开关关闭时抛出，调用方据此给出可读提示而非当作网络错误。 */
export class AutoRequestDisabledError extends Error {
  constructor() {
    super('自动请求已关闭：请在 设置 → 自动请求 中开启总开关');
    this.name = 'AutoRequestDisabledError';
  }
}

let cached: RequestGuardConfig | null = null;
/** 上一次已广播的配置：save 与 storage.onChanged 会同时到达，靠它去重。 */
let lastNotified: RequestGuardConfig | null = null;
let listenersBound = false;
const configListeners = new Set<(config: RequestGuardConfig) => void>();

function hasStorage(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
  } catch {
    return false;
  }
}

function notify(config: RequestGuardConfig) {
  // save 自身会广播一次，storage.onChanged 随后还会再广播同一份值；只通知真正变化。
  if (lastNotified
    && lastNotified.autoRequestsEnabled === config.autoRequestsEnabled
    && lastNotified.minIntervalMs === config.minIntervalMs) {
    return;
  }
  lastNotified = { ...config };
  for (const listener of configListeners) {
    try {
      listener(config);
    } catch {
      // 单个订阅者异常不得影响其它订阅者与主流程。
    }
  }
}

function bindStorageListener() {
  if (listenersBound || !hasStorage()) return;
  listenersBound = true;
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      cached = normalizeRequestGuardConfig(changes[STORAGE_KEY].newValue);
      notify(cached);
    });
  } catch {
    // 极端环境下监听不可用：退化为进程内缓存。
  }
}

export async function getRequestGuardConfig(): Promise<RequestGuardConfig> {
  bindStorageListener();
  if (cached) return cached;
  if (!hasStorage()) {
    cached = { ...DEFAULT_REQUEST_GUARD_CONFIG };
    return cached;
  }
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY) as Record<string, unknown>;
    cached = normalizeRequestGuardConfig(data[STORAGE_KEY]);
  } catch {
    cached = { ...DEFAULT_REQUEST_GUARD_CONFIG };
  }
  return cached;
}

export async function saveRequestGuardConfig(patch: Partial<RequestGuardConfig>): Promise<RequestGuardConfig> {
  const current = await getRequestGuardConfig();
  const next = normalizeRequestGuardConfig({ ...current, ...patch });
  cached = next;
  if (hasStorage()) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: next });
    } catch {
      // 写入失败时保留内存值，本次会话内仍然生效。
    }
  }
  notify(next);
  return next;
}

/** 订阅配置变化（用于关闭总开关时立即作废已挂起的自动动作）。返回取消订阅函数。 */
export function subscribeRequestGuardConfig(listener: (config: RequestGuardConfig) => void): () => void {
  bindStorageListener();
  configListeners.add(listener);
  return () => configListeners.delete(listener);
}

let lastRequestAt = 0;
/** FIFO 队列：并发调用按到达顺序依次通过闸门，不会同时放行。 */
let queue: Promise<void> = Promise.resolve();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 申请一次请求许可。
 *
 * @param options.automatic
 *   true（默认）= 扩展在用户无操作时自行发起的请求（自动续聊等），受总开关约束；
 *   false = 用户明确操作触发的请求（打开会话列表、删除、改名），总开关不拦，
 *   但仍受最小间隔节流，避免一次操作瞬间连发几十个包。
 * @returns true = 已排队等待并轮到本次请求，可以发包；false = 总开关关闭，不得发包。
 */
export async function acquireAutoRequestSlot(options?: { automatic?: boolean }): Promise<boolean> {
  const automatic = options?.automatic !== false;
  const config = await getRequestGuardConfig();
  if (automatic && !config.autoRequestsEnabled) return false;

  const slot = queue.then(async () => {
    // 严格等间隔本身就是机器特征，叠加少量抖动。
    const gap = config.minIntervalMs + Math.random() * Math.min(1200, config.minIntervalMs * 0.3);
    const wait = lastRequestAt + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
  });
  // 队列本身不因单次等待失败而卡死。
  queue = slot.catch(() => {});
  await slot;

  // 排队期间用户可能关掉了总开关：自动请求此时放弃。
  if (automatic && !(await getRequestGuardConfig()).autoRequestsEnabled) return false;
  return true;
}

/** 测试用：清空节流状态与缓存。 */
export function resetRequestGuardState(): void {
  lastRequestAt = 0;
  queue = Promise.resolve();
  cached = null;
  lastNotified = null;
}
