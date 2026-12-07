/**
 * 从 entrypoints/sidepanel/pages/InjectPage.tsx 归档（2026-12-07）。
 * 原状态：@Deprecated 2026-11，时间轴已改为按会话分组（groupBySession），本函数不再被调用。
 * 回滚：粘贴回 InjectPage.tsx 顶部即可（依赖 InjectionEvent 类型）。
 */
function groupByDay(events: InjectionEvent[]): Array<{ label: string; items: InjectionEvent[] }> {
  const dayMap = new Map<string, { label: string; items: InjectionEvent[] }>();
  for (const event of events) {
    const d = new Date(event.ts);
    const today = new Date();
    let label: string;
    if (d.toDateString() === today.toDateString()) label = '今天';
    else {
      const yesterday = new Date(today.getTime() - 86_400_000);
      label = d.toDateString() === yesterday.toDateString() ? '昨天' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    const group = dayMap.get(label) ?? { label, items: [] };
    group.items.push(event);
    dayMap.set(label, group);
  }
  return [...dayMap.values()].sort((a, b) => (a.items[0].ts > b.items[0].ts ? -1 : 1));
}
