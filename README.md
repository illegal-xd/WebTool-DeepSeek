# WebTool-DeepSeek

为 [DeepSeek](https://chat.deepseek.com) 网页版注入 **Agentic 记忆系统**、**Skill 技能系统** 、 **系统提示词预设** 、**对话管理** 和 **Mcp 服务系统** 的 Chrome 扩展。

让 DeepSeek 拥有跨对话的长期记忆，通过 `/skill` 指令一键切换专家模式，并支持自定义系统提示词全局生效。

## 核心功能

### 类原生工具调用

- XML 工具协议 — 在 prompt 中向模型注入 `memory_save`、`memory_update`、`memory_delete` 等工具 schema，模型按 `<tool_name>{JSON}</tool_name>` 输出调用请求
- 流式拦截执行 — 扩展在 SSE 响应流中实时识别工具调用，转发给 Background 统一执行，不需要用户复制或手动确认
- 隐藏原始调用 — 页面不会暴露 XML/JSON 工具块；工具调用会从正文、历史消息和 IndexedDB 缓存中清理
- DeepSeek 观感 — 执行结果渲染成类似「已思考」的折叠区块
- 多工具连续执行 — 同一条回复可以执行多次工具调用，适合把多个独立事实分别保存为多条记忆
- 刷新后恢复 — 工具执行记录会短期持久化，并在刷新会话后恢复展示，避免刚执行完的工具状态消失
- 历史兼容 — 新 XML 协议和旧 DSML 工具调用历史都能被解析、清理和恢复

<p align="center">
  <img src="assets/screenshot-memory-tool.png" width="600" alt="记忆工具调用" />
</p>

### MCP 工具系统

- **支持多种 MCP 传输** — 支持 Streamable HTTP、HTTP POST、旧版 SSE、本地 stdio bridge 和 Chrome Native Messaging；浏览器不能直接启动 stdio 进程，因此 stdio 服务器需要通过本地 bridge 或 native host 转接
- **标准 MCP 生命周期** — 连接时执行 initialize / notifications/initialized，发现工具走 tools/list，调用工具走 tools/call
- **统一工具协议** — MCP 工具会转换为与记忆工具一致的 `ToolDescriptor`，注入 DeepSeek prompt 后由模型按 `<mcp_xxx>{JSON}</mcp_xxx>` 形式发起调用
- **服务级管理** — 侧边栏 MCP 分栏支持新增、编辑、启用/停用、删除服务，支持测试连接、刷新工具列表、查看已发现工具和最近调用记录
- **权限清晰可见** — HTTP/SSE/bridge 传输会在侧边栏按钮点击时请求对应 origin 的 Chrome host permission；本地服务推荐配置为 `http://127.0.0.1/*` 或 `http://localhost/*`
- **结果展示与历史** — DeepSeek 输出 MCP XML 工具块后，扩展会执行工具、隐藏原始 XML，并将执行结果展示为「已执行工具」折叠区块；工具调用历史会保存到 Chrome 本地存储
- **本地安全边界** — MCP 服务配置保存在 Chrome 本地存储；WebDAV 同步仍只同步记忆、Skill 和预设，不同步 MCP 配置或 secret
- **服务端工具开放控制** — `MCP/config.js` 可通过 `services.<name>.enabled` 和 `services.<name>.tools` 控制本地测试服务开放哪些内置工具，外部 MCP 服务也可通过 `mcpServers.<name>.tools` 做 allowlist
- **默认限制** — 连接超时 10s，请求超时 60s，发现超时 20s，单次结果上限 64KB，单服务工具上限 128 个；当前 UI 暴露服务基础配置，headers、secret、timeout 等高级字段为底层类型预留
- **本地服务要求** — HTTP/SSE/Streamable HTTP 服务需要正确返回 CORS 头；Chrome host permission 负责扩展访问权限，CORS 仍由本地 MCP 服务端负责

<p align="center">
  <img src="assets/screenshot-memory-mcp.png" width="600" alt="mcp服务" />
</p>

### 记忆系统

- **自动记忆** — AI 在对话中识别到关键信息时，通过 tool_call 自动保存为长期记忆
- **智能注入** — 每次对话时，根据关键词匹配、置顶权重、访问频率等维度，自动筛选相关记忆注入 prompt
- **四种类型** — 用户画像 (`user`)、行为反馈 (`feedback`)、话题上下文 (`topic`)、参考资料 (`reference`)
- **三层权重** — 永久数据（权重 300）、上下文对话数据（权重 180）、临时数据（权重 80）
- **层级预算分配** — 注入时按永久 40% / 上下文 45% / 临时 15% 分层分配 Token 预算，某层数据不足时溢出给下一层，保证高优先级记忆稳定注入
- **可配置 Token 预算** — 设置页面可调整记忆注入的 Token 预算上限（500~10000，默认 3000）
- **Token 估算校准** — 基于 DeepSeek-V3 BPE 分词器校准，公式为 `chars × 0.35`（0.25 基线 + 0.1 防超长冗余）；列表每条记忆卡片显示预估 token 数，方便评估注入成本
- **注入保护** — 单条记忆超过总预算一半时不参与注入（`MEMORY_SINGLE_ENTRY_MAX_RATIO`）；关键词命中按饱和计分，长文档不再按词频霸榜
- **权重可视编辑** — 新增/编辑记忆时提供三档权重滑动条（低/中/高），实时显示总分（基值 + 使用频次 + 新鲜度 + 置顶），帮用户直观理解每条记忆的注入优先级
- **侧边栏管理** — 查看、编辑、置顶、删除记忆，支持按类型筛选和标签管理，列表展示预估 token 数
- **导入/导出** — JSON 格式批量备份和恢复

<p align="center">
  <img src="assets/screenshot-sidepanel-memory.png" width="300" alt="记忆管理侧边栏">
</p>


### 记忆权重

| 层级 | 定义 | 生命周期 | 示例 | 基础权重 |
|------|------|----------|------|----------|
| 永久数据 | 长期稳定、跨会话持续有效的信息 | 长期保留；长期未命中且访问次数低时会被标记归档（软删除，可恢复） | 用户身份、职业、偏好、长期项目背景、明确要求“记住”的信息 | 300 |
| 上下文对话数据 | 当前阶段、当前项目或近期讨论中有价值的信息 | 中期保留，随访问和时间动态调整 | 最近技术决策、当前任务约束、阶段性需求 | 180 |
| 临时数据 | 短期有效、一次性或低置信度信息 | 短期保留，主要通过低权重和预算控制减少注入 | 临时变量、单次实验结论、一次性链接 | 80 |

#### 注入策略

记忆注入按层级预算分配 + 权重排序两阶段执行：

1. **Phase 1 — 分层分配**：按 permanent → contextual → temporary 的顺序，每层获得对应的预算切片（40%/45%/15%），在各层内按权重（scope base + 使用频次 + 新鲜度 + 置顶 + 关键词匹配）排序后择优选取。每层用不完的预算溢出到下一层。
2. **Phase 2 — 剩余填充**：所有层选完后若还有预算，从全局按权重排序的候选池中继续挑选。

推荐顺序：

1. 永久数据优先。
2. 当前输入关键词匹配的上下文对话数据优先。
3. 临时数据只在关键词命中或最近使用时注入。
4. 置顶数据优先进入候选集；单条记忆超过总预算一半时不参与注入，保证整轮注入不超预算。

Token 配额：

| 层级 | 默认配额 | 说明 |
|------|----------|------|
| 永久数据 | 40% | 保证用户画像和核心偏好稳定注入 |
| 上下文对话数据 | 45% | 服务当前任务和近期项目背景 |
| 临时数据 | 15% | 只保留短期相关信息 |

默认 Token 预算为 3000（可在设置页面调整 500~10000），Token 估算基于 DeepSeek-V3 BPE 分词器校准（公式 `chars × 0.35`）。

当某层没有可用数据时，剩余预算可流转给下一层。

#### 记忆归档策略

- 后台会把「90 天未命中、访问次数 < 3 且未置顶」的旧记忆标记为已归档（**软删除**）：不再参与注入与列表展示
- 归档数据保留在本地库、导出备份与 WebDAV 同步中；侧边栏记忆页底部可展开「已归档」列表并一键恢复
- 当前实现不按记忆层级承诺固定过期时间；临时数据是否进入 prompt 主要由权重、关键词命中和 Token 预算共同决定

### Skill 技能系统

- **内置技能** — 预设 8 个开箱即用的技能：记忆管理、极致深度思考、前端设计、文档协作、品牌指南、Skill 创建、算法艺术、PPT 设计
- **自定义技能** — 在侧边栏创建专属技能，定义系统指令和参数
- **`/` 触发** — 在聊天框输入 `/` 弹出自动补全面板，选择技能后自动注入对应的 system prompt
- **记忆联动** — 技能可选择是否同时注入记忆上下文

<p align="center">
  <img src="assets/screenshot-skill-popup.png" width="600" alt="技能自动补全弹窗">
  <br>
  <img src="assets/screenshot-sidepanel-skill.png" width="300" alt="技能管理侧边栏">
</p>

### 系统提示词预设

- **自定义预设** — 在侧边栏创建多个系统提示词预设，定义全局角色设定或行为指令
- **`@` 触发** — 在聊天框输入 `@` 弹出自动补全面板，选择后写入 `@预设名`（与 `/Skill`、`#记忆` 一致）
- **按条生效** — 预设仅对当条消息生效，发送时自动剥离 `@预设名`；不保留任何激活状态，下一条消息不会重复注入
- **与技能/记忆共存** — 预设内容作为前缀注入，与 Skill 指令和记忆上下文叠加生效

### 工作原理

扩展在 main world 中拦截 `fetch` 和 `XMLHttpRequest`，在请求发送到 DeepSeek API 前修改 prompt（注入预设、记忆、技能指令和 tools schema），并解析 SSE 响应流以提取和处理 tool_call 指令。

```
用户输入 → 拦截请求 → 注入预设 + 记忆 + 技能指令 + tools schema → DeepSeek API
                                                                    ↓
页面折叠区块 ← 执行结果持久化 ← Background 执行工具 ← SSE 流式解析/隐藏工具调用
       ↓
侧边栏 ← IndexedDB/Chrome Storage ← 记忆/MCP/工具历史状态更新
```

工具调用链路分为三层：

1. Main World：拦截网络请求和响应流，收集完整回复，识别 XML 工具块，过滤页面可见文本。
2. Content Script：接收工具调用，渲染「已执行工具」折叠区块，并恢复刷新后的执行状态。
3. Background：统一执行本地记忆工具和 MCP 工具，持久化工具调用历史，并广播记忆、MCP 服务和工具目录状态更新。

## 二开能力

✅ 优化了新增、编辑表单样式、操作  
✅ 内置 Skill 增加折叠展开能力、自定义 Skill 现在可以手动编辑  
✅ Skill、预设新增编辑增加独立记忆能力选择列表、可搜索  
<p align="center">
  <img src="assets/screenshot-operation-mode.png" width="600" alt="优化表单">
</p>

✅ 数据管理导入导出新增自定义 Skill 与预设  
<p align="center">
  <img src="assets/screenshot-operation-save.png" width="600" alt="优化数据管理">
</p>

✅ 增加记忆模块快捷选择 `#`  
<p align="center">
  <img src="assets/screenshot-memory-select.png" width="600" alt="优化记忆选择">
</p>

✅ 增加预设提示词快捷切换 `@`  
<p align="center">
  <img src="assets/screenshot-prompt-select.png" width="600" alt="优化预设提示词选择">
</p>

✅ 优化启用的预设提示词用户感知（v0.6 起改为输入框 `@预设名` 文案，移除悬浮标签）  
<p align="center">
  <img src="assets/screenshot-prompt-show.png" width="600" alt="优化预设提示词选择">
</p>

✅ 增加一键打包成完整的插件模式，下载即用  
✅ 导出备份可自定义选择模块数据【记忆、Skill、预设】  
✅ 新增对话管理，批量处理 DeepSeek 对话  
✅ 记忆【永久记忆、临时记忆、上下文对话记忆】、Skill【使用权重】、预设【使用权重】模块数据增加权重  
  - Skill、预设使用权重将会影响列表展示【分栏列表、输入框选择列表】
✅ 新增暗黑模式  

<p align="center">
  <img src="assets/screenshot-theme-dark.png" width="600" alt="系统主题配色">
</p>

✅ 记忆注入改为层级预算分配（永久 40%/上下文 45%/临时 15%），保证高优先级记忆不被低权重记忆挤占  
✅ Token 估算基于 DeepSeek-V3 BPE 分词器校准，公式改为 `chars × 0.35`（0.25 基线 + 0.1 防超长冗余），估算误差从 4.79x 降至 1.42x  
✅ 记忆编辑表单增加权重滑动条（低/中/高三档），实时显示总分计算公式（基值 + 使用频次 + 新鲜度）  
✅ 记忆列表、Skill 列表、预设列表增加预估 token 数显示，方便评估注入成本  
✅ 设置页面增加「注入上下文限制」配置（500~10000 可调，默认 3000），修改后立即生效  
✅ 预设选择改为输入框文案：`@` 选中后写入 `@预设名`（与 `/Skill`、`#记忆` 一致），该预设仅对当条消息生效、不保留激活状态，发送时自动剥离；移除悬浮「已启用」标签、`@close` 选项与侧边栏「启用预设」入口  
✅ 引入 UnoCSS（与 Tailwind 并存，`u-` 前缀隔离），补全输入框、下拉选择、按钮的悬停/聚焦/禁用交互状态与骨架屏、加载反馈  
✅ 下拉框重写为自定义 Select 组件：主题化面板与勾选态、键盘导航（↑↓/Home/End/Enter/Esc）、点击外部关闭、空间不足自动上翻，替换全部原生 select  
✅ 记忆注入保护：单条记忆超过预算一半不参与注入；关键词命中改为饱和计分，长文档不再霸榜  
✅ 记忆归档改为软删除：不再物理删除，归档条目可恢复，且保留在导出备份与 WebDAV 同步中  
✅ 增加 MCP 测试模块，需要 python 环境启动【ping、echo、add、stock_tech】更多内容见 MCP/README.md
✅ 新增「上下文胶囊」：输入框上方实时显示本轮将注入的记忆 / Skill / 预设与 Token 占用，可逐条剔除后再发送
✅ 新增「记忆体检」：注入预算水位、超长记忆预警、近似重复记忆合并建议（只提示，不自动改数据）
✅ 预设升级为「预设 + 片段」：片段模式下 `@名称` 直接插入正文、不注入系统提示词，列表支持按名称与内容搜索
✅ 新增「被动记忆捕获」：按规则从对话提炼候选记忆进入待确认队列，用户确认后才写入记忆库，绝不自动落库
✅ `#` 记忆弹窗支持连续选择多条：每次选择把 `#记忆名` 追加到输入框开头（`#记忆A #记忆B 正文`）；输入框已选与本对话已注入的记忆标注且不可重复选择，静默注入记忆不在列表出现；回车发送或光标离开输入框时自动收起
✅ 记忆支持「静默注入」：静默记忆标注「（全文）」并注入完整正文；其余记忆标注「（仅标题）」只注入 `#ID [类型] 标题` 索引（不含标签），正文由 `memory_get` 按需读取（工具结果可自动回传续聊，默认关闭、需在设置中开启，每条消息最多 2 轮；仅「查看记忆」时不额外触发）；已注入全文的记忆标注并禁止重复选择
✅ 上下文胶囊支持全选 / 取消全选 / 单条剔除；已注入与静默注入记忆均标注且不可调整；列表最多展示 3 条（超出滚动）；回车发送或失焦自动收起  
✅ 新增「自动请求」治理：设置中提供总开关与最小请求间隔（默认 3 秒，可调 1–120 秒），统一约束自动续聊、会话列表拉取、历史/删除/重命名等全部自动请求；关闭总开关后扩展不再自动发包，用户主动操作仍可用但仍按间隔节流  
✅ 私有 Web 接口节流下沉为全局唯一闸门（FIFO 队列 + 随机抖动），不再由各调用点各自实现，避免多处节流叠加；会话列表翻页上限由 20 页收紧至 10 页  

<p align="center">
  <img src="assets/screenshot-mcp-server.png" width="600" alt="mcp 服务">
</p>

## 安装

### 从源码构建

```bash
git clone https://github.com/illegal-xd/WebTool-DeepSeek.git
cd WebTool-DeepSeek
pnpm install
pnpm run build
```

1. 打开 Chrome，访问 `chrome://extensions/`
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择项目下的 `dist/chrome-mv3/` 目录

### 开发模式

```bash
pnpm run dev     # 启动开发服务器，支持热重载
pnpm run build   # 生产构建
pnpm run zip     # 打包为 .zip（用于发布）
pnpm run package # 打包并复制为 WebTool-DeepSeek.zip
pnpm run compile # TypeScript 类型检查
```

## 技术栈

| 层次 | 技术 |
|------|------|
| 框架 | [WXT](https://wxt.dev) (Chrome MV3) |
| UI | React 19 + Tailwind CSS 4 + UnoCSS（`u-` 前缀）|
| 存储 | Dexie (IndexedDB) + Chrome Storage API |
| 语言 | TypeScript |

## 项目结构

```
MCP/                    # 本地 Tiny Test MCP Server，用于验证 stdio、HTTP/SSE/Streamable HTTP 连接、工具发现与调用
core/
├── constants.ts          # API 地址、token 预算、系统模板
├── types.ts              # 类型定义
├── interceptor/          # 网络拦截（fetch hook、SSE 解析、tool_call 提取）
├── memory/               # 记忆系统（存储、评分筛选、prompt 注入）
├── tool/                 # 统一工具抽象（descriptor、解析、执行历史、runtime）
├── skill/                # 技能系统（内置技能、解析器、注册表）
├── preset/               # 系统提示词预设（存储、@ 引用解析）
└── ui/                   # 技能自动补全弹窗

entrypoints/
├── background.ts         # Service Worker（消息路由、数据持久化）
├── content.ts            # Content Script（DOM 集成、tool_call 处理）
├── main-world.content.ts # Main World 脚本（网络拦截）
└── sidepanel/            # 侧边栏 React 应用（记忆/技能/预设/对话/MCP/设置页面）
```

## 分享链接

- [LINUX DO](https://linux.do) — 新一代开源技术社区
- [System Prompts Leaks](https://github.com/asgeirtj/system_prompts_leaks) - 开源的系统提示词合集库
- [通往 AGI 之路](https://www.waytoagi.com/zh/prompts) - WayToAGI社区 资源整合知识库
- [DeepWiki](https://deepwiki.com/) 基于 DeepSeek 知识库/项目 解析能力

## License

MIT

## 其他说明

***本项目基于 [zhu1090093659/deepseek-pp](https://github.com/zhu1090093659/deepseek-pp) 项目二发，欢迎大家体验原版***
