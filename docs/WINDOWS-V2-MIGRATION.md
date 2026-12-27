# Local Workbench V2 — Windows 桌面端功能升级与跨端对齐进度清单

> 持续更新文档：记录第一阶段至第七阶段的实施状态、改动模块、数据迁移说明、测试结果与人工验收项。

## 总体进度总览

| 阶段 | 内容 | 状态 | 备注 |
| --- | --- | --- | --- |
| 审查 | Windows 端、移动端、Rust 后端、Supabase 迁移审查 | 已完成 | 已完整核对双端契约与保留全部未提交移动端改动 |
| 第一阶段 | 统一跨端数据底座（SQLite 迁移 + 云同步 + 备份恢复） | 已完成 | 013 迁移 + 全字段支持 + 跨日 span 拆分/合并 + 多表云同步 |
| 第二阶段 | 统一 Windows 基础组件与交互规范 | 已完成 | 12 强调色+自定义色、字重、TintPicker、右键菜单、弹窗焦点与高刷优化 |
| 第三阶段 | 任务、日程与提醒系统全面升级 | 已完成 | 任务扩展/关联卡片、日程全字段/快捷改期前检冲突、1/3/7日/清单视图、独立提醒与提醒中心、桌面通知与托盘 |
| 第四阶段 | 首页工作台与全局搜索 | 已完成 | 三层进度环、简报/AI建议、接下来、空闲时段推荐、模块排序、Ctrl+K 全局搜索 |
| 第五阶段 | 专注模式完整迁移 | 已完成 | 四模式、3-2-1 倒数、56 张复用壁纸+自定义图、时间戳+暂停分段引擎、Tauri 悬浮专注时钟 |
| 第六阶段 | 数据统计与成长系统 | 已完成 | 每日统计详情、周/月/年多图表统计、年度热力图、AI 周/月/年报持久化 |
| 第七阶段 | AI 助手全面对齐 | 已完成 | Rust Agent 全字段/专注/记忆工具、精准改期与纠偏提示、长期记忆管理与同步、精准实体链接、全局上下文唤起 |
| 终验 | 全量构建、测试、启动最新 Windows 客户端验收 | 已完成 | 全量构建与测试全部通过，已启动最新 `npm run tauri dev` 客户端窗口待人工验收 |

---

## 核心已修改与新增模块

### 第一阶段：数据底座与跨端同步
- `src-tauri/migrations/013_v2_data_foundation.sql`：升级 `tasks`（`tint`/`urgency`/`estimated_minutes`）、重建 `schedules` 支持跨日 `end_date` 及 `reminder`/`tint`/`series_id`/`repeat_stop`/`snoozed`/`place`/`address`/`leave_minutes`/`alerts` 并保留全部触发器与索引；新增 `focus_sessions`、`growth_ledger`、`growth_completions`、`growth_reports`、`assistant_memories`、`reminder_marks`、`sync_outbox`。
- `src-tauri/src/accounts.rs`：迁移前自动通过 `VACUUM INTO` 备份旧版 `workbench.db` 至 `backups/before-migration-v13-*.db`。
- `src-tauri/src/lib.rs`、`src-tauri/src/workspace.rs`、`src-tauri/src/assistant_operations.rs`、`src-tauri/src/task_schedules.rs`、`src-tauri/src/assistant.rs`：全量扩展字段校验、读写、备份 V2（排除凭据/密钥）与 V1 兼容恢复。
- `src-tauri/src/cloud_sync.rs`：实现与移动端完全一致的 UUIDv8 `split_spans` / `join_spans` 跨日同步兼容、全量扩展字段拉取与上传、`cloud_sync_resolve`（保留本地/拉取云端并自动先备份）。
- `src-tauri/src/v2_store.rs` & `src/data/v2.ts`：Focus (`workbench_focus_sync`)、Growth (`workbench_growth`)、Reminders (`workbench_reminder_marks`/`workbench_planner_settings`)、AI 记忆与历史 (`workbench_assistant_sync`)、扩展非敏感设置与冲突副本管理。
- `src/domain/model.ts`、`src/data/repository.ts`、`src/data/cloud-sync.ts`、`src/v2-state.tsx`。

### 第二阶段：外观与交互规范
- `src/domain/preferences.ts`、`src/theme.css`、`src/styles.css`、`src/v2.css`、`src/state.tsx`：12 款强调色 + 自定义 HEX 强调色（自动计算对比度 `--on-primary`）、全局字重（细/中/粗）、事项自定义颜色、`tabular-nums` 等宽数字、120Hz GPU 合成动效。
- `src/components/ActionFeedback.tsx`、`src/components/Modal.tsx`：`FeedbackButton`、`TintPicker`、桌面右键 `ContextMenu`、`useScrollMemory`、`SkeletonRows`、弹窗焦点恢复与 ESC 层级关闭。
- `src/pages/Settings.tsx`：外观扩展、同步冲突解决与立即同步、桌面通知/托盘后台/默认提醒/AI 缓冲设置。

### 第三阶段：任务、日程、提醒中心与托盘
- `src/domain/v2-planning.ts`：统一冲突前置检查、快捷改期目标、AI 缓冲空闲时段计算、重复系列展开、自然语言提醒解析、到期提醒评估。
- `src/components/Editor.tsx`、`src/components/TaskSchedules.tsx`、`src/components/Items.tsx`：任务紧急/预计耗时/标记色/右键菜单/拖拽、关联日程卡片（新建/关联已有并按日期筛选/区分解除关联与删除/专注投入）、日程普通与提醒双模式/跨日/地点出发/多提醒/重复及修改范围/快捷改期（前置冲突校验）/跳过/取消/专注。
- `src/components/ScheduleMultiView.tsx`、`src/pages/Schedule.tsx`、`src/presentation/view.ts`、`src/components/Timeline.tsx`：一日/三日/七日/日程清单/月历/年历切换、Ctrl+滚轮缩放、拖拽移动/跨日/调时长（乐观落点无回弹闪烁）、框选新建、右侧待安排任务拖入时间轴、右键菜单。
- `src/pages/Reminders.tsx`、`src/components/ReminderEngine.tsx`：独立提醒中心、自然语言快建、单次/持续/结束规则/稍后提醒、抗休眠唤醒桌面通知（防过期通知轰炸）。

### 第四阶段：首页工作台与全局搜索
- `src/pages/Dashboard.tsx`：今日进度三层圆环（点击进每日统计）、每日简报与 AI 建议切换（无旧文案闪现）、接下来（统一日程+提醒）、下一段空闲+任务推荐+AI 安排、待处理提醒、今日待办、明日预览、首页模块显示与排序设置，保留时间地平线与可拖拽分栏。
- `src/components/GlobalSearch.tsx`：`Ctrl + K` 全局搜索（任务/日程/提醒/项目/专注/备注/地点/最近搜索），键盘上下/Enter/ESC 完整导航。

### 第五阶段：专注模式与悬浮专注时钟
- `src/domain/v2-focus.ts`、`src/domain/v2-wallpapers.ts`、`public/wallpapers/`（复用仓库 56 份压缩 WebP 资源）。
- `src/pages/Focus.tsx`、`src/components/FocusEditorModal.tsx`：正向/倒计时/日程剩余/番茄钟四模式、3-2-1 启动倒数（可最小化）、全屏沉浸舞台、壁纸随机/锁定/本地自定义对比度适配、屏幕常亮、自动隐藏控件、防误触放弃与结算调整（严格保留 114m 跨度含 61m 暂停 = 53m 有效专注逻辑）。
- `src-tauri/src/v2_focus_window.rs`、`src/components/FocusWidget.tsx`、`src/main.tsx`：Tauri 独立悬浮专注时钟窗口（置顶、拖动、收缩/展开、多屏坐标边界保护、位置记忆、主窗双向实时同步）与系统托盘菜单。

### 第六阶段：数据统计与成长系统
- `src/domain/v2-growth.ts`：与移动端统一口径的纯计算函数（完成日归属、归档保留、区间重叠去重、跨午夜拆分、暂停排除、提醒不占计划时长、项目专注投入、利用率含 >100%）。
- `src/pages/DailyStats.tsx`、`src/pages/Growth.tsx`：每日统计（年月快切/小时分布/完成与未完成/当日专注调整补录）、周/月/年综合统计（自定义连续 7 天、双柱计划 vs 实际图、项目投入、分类分布、年度热力图点击进每日统计）、AI 周/月/年报持久化与复制重试。

### 第七阶段：AI 助手全面对齐
- `src-tauri/src/assistant_tools.rs`、`src-tauri/src/assistant_runtime.rs`：扩展全部 V2 字段 Schema；新增 `query_focus_and_stats`、`query_memories`、`save_memory`、`log_or_adjust_focus`；自动注入未过期长期记忆与缓冲分钟；强化系统提示词覆盖精准部分改期（如推迟开始时间不擅改结束时间）、禁止因冲突擅改无关日程、多轮纠偏。
- `src/components/assistant/MemoriesModal.tsx`、`src/components/assistant/MarkdownMessage.tsx`、`src/domain/v2-reply-links.ts`、`src/components/assistant/Assistant.tsx`、`src/App.tsx`：长期记忆增删改/分类/锁定/有效期/冲突检测/云同步、精准实体链接（屏蔽「今天」「明天」等自然语言词，点击任务精准打开任务编辑器）、全局跨页面 AI 上下文携带且不污染后续轮次。

---

## 数据迁移说明
1. 旧版数据库在登录打开时，若检测到未应用 `013_v2_data_foundation.sql`，Rust 后端会先通过 `VACUUM INTO` 自动备份至 `<account_dir>/backups/before-migration-v13-<timestamp>.db`，再在 SQLite 事务内执行迁移（失败自动回滚）。
2. 所有原有项目、阶段、任务、日程、事件的 UUID、关联关系和触发器完整保留，新增列具备安全缺省值。
3. 云端同步快照仍保持与移动端一致的跨日拆分格式（UUIDv8 续段），保证移动端与 Windows V2 双向互通。

## 自动化测试结果
- **Windows TypeScript + Vite 生产构建** (`npm run build`): 通过（Exit 0，2445 modules）
- **Vitest 单元测试套件** (`npx vitest run tests/`): 23/23 测试文件、124/124 测试全部通过（含 `tests/v2-data-foundation.test.ts` 与 `tests/v2-desktop-suite.test.ts`）
- **Rust 单元测试** (`cargo test --manifest-path src-tauri/Cargo.toml`): 83/83 通过（0 失败，含新增的 `bootstrap` 旧库自动升级备份测试、V1→V2 云端快照哈希兼容拉取测试、移动端兼容 AI 记忆/历史格式与异常载荷自愈测试；4 项需真实外部 DeepSeek 密钥的 ignored 测试未改动）
- **移动端共享模块回归检查**:
  - `node --test mobile/scripts/*.test.mjs`: 13/13 通过
  - `npm --prefix mobile run build`: 通过（Exit 0）

## 近期专项修复记录（跨端同步 + 数据库自迁移 + UI 打磨）
1. **旧库记住登录自动升级**：修复 `src-tauri/src/accounts.rs` 的 `Accounts::bootstrap()` 路径，记住登录自动恢复会话前统一执行 `verify_existing_workspace_db`（先备份再应用 `013_v2_data_foundation.sql`），彻底解决升级后进入页面提示 `no such column: tint` 的问题。
2. **V1→V2 云端同步平滑过渡**：`src-tauri/src/cloud_sync.rs` 新增 V1 列子集哈希比对（`legacy_v1_hash`），避免升级后无本地改动却误报同步冲突；修复拉取后持久保存 `cloud-sync-v1.json` 并展示具体校验失败原因。
3. **移动端与 Windows 端助手/专注/提醒同步契约统一（含异常载荷自愈）**：
   - `src-tauri/src/v2_store.rs` 完整对齐移动端 Zod Schema（记忆：`auto` + `items: string[]` + `meta` 六分类；历史：`activeId` + 非空 `threads` + `at` ISO 时间戳 + 省略空 `pinnedAt`），并在检测到云端旧格式异常载荷时自动合并并回写合法格式，修复手机端无法正常同步的问题；
   - `v2_focus_save` 保证写入有效 `version` UUID；`planner-alerts` 规范化后同步至 `workbench_planner_settings`；
   - `src/domain/v2-planning.ts` 的 `scheduleSlotKey` 完整对齐云端 `rules.ts::scheduleSlot`。
4. **Windows UI 打磨**：
   - 修复错误横幅 `.error-banner` 在薄荷等强调色主题下变绿以及右侧按钮被裁切的问题，改为语义化警示配色并支持换行防裁切；
   - 调整设置页「个性化颜色」为 7 列对称网格（7+6 两行），消除「自定义」孤立换行；
   - 美化设置页「回收站 · 保留 30 天」为原生卡片折叠面板，修复重复错误展示并在恢复后刷新工作区；为「默认提醒与 AI 排程缓冲」补充字段标签与同步加载态；
   - 修复「数据统计与成长」周视图自定义 7 天日期选择器空白无提示问题，补充「自定义 7 天起始」占位提示与「恢复自然周」按钮，优化柱状图全宽分布并将 AI 报告改为完整 Markdown 渲染。

## 已知问题与待人工验证项
- 需要真机/真实环境人工验收项：高刷新率屏幕（120Hz+）肉眼流畅度实测、多显示器环境下悬浮专注时钟跨屏拖动与记忆、系统休眠唤醒后的桌面通知去重、真实 Supabase 云端双端并发同步与真实 DeepSeek API 密钥下的多轮对话/纠偏实测。
