<p align="center">
  <img src="src-tauri/icons/icon.png" width="88" alt="Local Workbench icon" />
</p>
<h1 align="center">Local Workbench V2</h1>
<p align="center"><strong>任务、日程、专注、成长统计与 AI，在你的跨端本地工作台相遇。</strong><br />A local-first Windows desktop & mobile PWA task, schedule, focus, and AI workbench.</p>
<p align="center">
  <a href="https://github.com/JouCristian/Local-Workbench/releases/latest"><img alt="Version" src="https://img.shields.io/github/v/release/JouCristian/Local-Workbench?color=2F5D8A&label=release" /></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-2F5D8A" />
  <img alt="Mobile PWA" src="https://img.shields.io/badge/Mobile-PWA%20(iOS%20%2F%20Android)-246C64" />
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-246C64" />
  <img alt="SQLite local storage" src="https://img.shields.io/badge/data-local%20SQLite-416B3C" />
  <a href="LICENSE"><img alt="Original code MIT" src="https://img.shields.io/badge/original%20code-MIT-526171" /></a>
</p>
<p align="center">
  <a href="https://github.com/JouCristian/Local-Workbench/releases/latest">下载 Windows V2.0</a> ·
  <a href="https://workbench.zoujunyispace.cn">移动端 PWA</a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="docs/USER-GUIDE.md">使用指南</a> ·
  <a href="docs/assistant-runtime.md">Agent 架构</a> ·
  <a href="https://github.com/JouCristian/Local-Workbench/issues">反馈问题</a>
</p>

---

**Local Workbench V2** 是一个轻量、本地优先（Local-First）的个人任务、日程、专注与成长统计工作台，提供 **Windows 原生桌面端（Tauri 2 + React + Rust + SQLite）** 与 **移动端 PWA（iOS / Android）** 双端协同体验。

业务数据优先落在本地 SQLite，断网可正常记录与浏览；绑定云端账户后支持与移动端自动双向同步工作台数据、专注记录、成长统计、提醒状态、回收站及 AI 记忆与对话历史。AI 对话与语音输入使用用户自备的 DeepSeek API Key，不提供共享密钥。

> 历史基线 `v0.1.0`（无账号纯本地冻结版）保留在对应 Tag 与 Release 中；从 **v2.0.0** 起，Windows 桌面端全面对齐移动端 V2 能力并延续原生桌面设计语言，同时支持旧版 SQLite 数据库自动备份与无损升级。

## 看见今天，也看见长期投入

![总览：时间地平线、今日安排、截止倒计时和项目进展](docs/images/overview.png)

_截图由实际应用组件使用虚构通用数据渲染，不连接个人数据库或付费 API。首次启动为空工作台，不会自动注入截图中的内容。_

<table>
  <tr>
    <td width="50%"><img src="docs/images/projects.png" alt="项目与阶段管理" /><br /><strong>从项目阶段，落到具体任务</strong></td>
    <td width="50%"><img src="docs/images/calendar.png" alt="月份日历" /><br /><strong>从整月概览，进入每天的安排</strong></td>
  </tr>
</table>

## V2.0 核心能力

| 模块            | 能力一览                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| **首页总览**    | 今日进度三层圆环（直达每日统计）、每日简报与 AI 个性化建议、接下来（日程+提醒统一排序）、下一段空闲时段与任务推荐、14 天时间地平线、可拖拽分栏与模块排序 |
| **任务与项目**  | 独立任务与项目阶段分组；紧急优先、预计耗时、自定义标记色、截止日期/时刻、延期统计、归档保留历史投入、关联日程卡片（新建/关联已有/解除关联） |
| **多视图日程**  | 一日 / 三日 / 七日 / 清单 / 月历 / 年历视图；跨日安排、地点与提前出发、多时间点提醒、重复规则及修改范围、快捷改期前置冲突检查、拖拽移动/跨日/框选/缩放与右键菜单 |
| **提醒中心**    | 独立提醒事项（不占计划时长）、自然语言快建、单次/持续提醒、结束规则、稍后提醒、Windows 系统桌面通知与系统托盘后台运行 |
| **专注与悬浮窗**| 正向 / 倒计时 / 日程剩余 / 番茄钟四模式、3-2-1 过渡、56 张内置壁纸与自定义本地图、时间戳+暂停分段精确计时、**Tauri 独立桌面悬浮专注时钟**（置顶/拖动/收缩/位置记忆） |
| **数据统计**    | 每日统计详情 + 周 / 月 / 年综合统计、自定义连续 7 天、计划 vs 实际双柱图、项目专注投入、分类分布、年度活动热力图与持久化 AI 周/月/年报 |
| **全局搜索**    | `Ctrl + K` 快速检索任务、日程、提醒、项目、专注记录、备注与地点，支持键盘导航与最近搜索 |
| **AI 工作助手** | Rust 原生 Agent 工具循环、实时查询 SQLite 与专注/统计数据、长期记忆管理与自动召回、精准局部改期与多轮纠偏、上下文精准实体链接、Voice Pill 语音输入 |
| **外观与跨端同步**| 浅色/深色/跟随系统、12 种预设强调色 + 自定义强调色、全局字体粗细、减少动画；本地 SQLite 持久化 + Supabase 跨端同步（冲突保留/自动备份/30 天回收站） |

## AI 帮你准备，由你确认

![工作台助手：对话、Markdown 和待确认操作预览](docs/images/assistant.png)

你可以直接在对话中说，或在任务 / 日程 / 提醒 / 专注 / 统计页面一键携带上下文唤起 AI：

- “把校园跑的开始时间往后推迟十五分钟。”（只顺延开始时间，不擅改结束时间与无关日程）
- “查一下今天录屏一共有效专注了多久，并帮我补录昨晚 21:00–21:45 的复盘专注。”
- “提醒我明天下午 3 点交实验报告，每 15 分钟持续提醒，最多 3 次。”
- “帮我把今天下一段空闲时间安排给最紧急的任务。”

助手运行在原生 Rust 进程内，通过工具调用读取真实本地与同步数据；**所有业务写入均以可编辑操作预览呈现，必须由用户点击确认后才在事务内写入数据库**。

- 支持上下文精准实体链接：点击 AI 回复中的任务、日程、项目或专注记录名称，直接打开对应详情卡片（专注记录语境下直达专注记录详情，不再误开同名任务）。
- 长期记忆支持分类、锁定、有效期、冲突提醒与双端同步，已过期记忆自动排除。

[了解 Agent 架构与边界](docs/assistant-runtime.md) · [多轮验收场景](docs/assistant-agent-testing.md) · [语音使用说明](docs/VOICE-INPUT.md)

## 下载与开始使用

### Windows 桌面端
1. 打开 [Releases](https://github.com/JouCristian/Local-Workbench/releases/latest)。
2. 下载 `Local Workbench_2.0.0_x64-setup.exe`（NSIS 安装包）或 `Local-Workbench-2.0.0-windows-x64.zip` 便携压缩包，并核对 `SHA256SUMS.txt`。
3. 运行安装并启动应用，登录云端账户开启跨端同步（旧版数据库升级前会自动在 `backups/` 下创建备份，无损迁移）。
4. 如需使用 AI 助手与语音输入，在「工作台助手 → API 与隐私设置」中填入自己的 DeepSeek API Key。

**系统要求**：Windows 10/11 x64。NSIS 安装包已内嵌 WebView2 离线安装引导；发行包未做商业代码签名，Windows SmartScreen 可能提示未知发布者，请核对仓库来源与 Release 中的 SHA-256 校验值。

### 移动端 PWA
- 直接访问 [https://workbench.zoujunyispace.cn](https://workbench.zoujunyispace.cn)，在 Safari / Chrome 中选择「添加到主屏幕」即可离线使用并与 Windows 端实时同步。

### 常用快捷操作

| 操作            | 快捷键                  |
| --------------- | ----------------------- |
| 全局搜索        | `Ctrl+K`                |
| 新建任务        | `Ctrl+N`                |
| 打开工作台助手  | `Ctrl+J`                |
| 日程时间轴缩放  | `Ctrl + 滚轮`           |
| 发送消息 / 换行 | `Enter` / `Shift+Enter` |
| 关闭最上层弹窗 / 取消语音 | `Esc`        |

## 数据安全与本地存储

```text
%APPDATA%\org.localworkbench.desktop\accounts.db
%APPDATA%\org.localworkbench.desktop\workspaces\<账户 UID>\workbench.db
%APPDATA%\org.localworkbench.desktop\workspaces\<账户 UID>\backups\
%APPDATA%\org.localworkbench.desktop\workspaces\<账户 UID>\cloud-sync-v1.json
```

- 按账户 UID 严格隔离任务、项目、阶段、日程、提醒、专注记录、成长统计、AI 对话与长期记忆。
- DeepSeek API Key 与记住登录状态保存在 Windows 凭据管理器中，普通 JSON 导出/备份**不包含**任何密钥或登录令牌。
- 旧版数据库在迁移至 `013_v2_data_foundation.sql` 前自动执行 `VACUUM INTO` 备份；导入 JSON 或解决云同步冲突覆盖本地前同样先自动留存恢复点。
- 支持完整的 V2 本地 JSON 导出/备份，并向下兼容 V1 备份导入。公开通用示例见 [`examples/generic.json`](examples/generic.json)。

## 本地开发与验证

需要 Node.js 22.12+（推荐 Node 24 LTS）、npm、Rust stable MSVC、Visual Studio C++ Build Tools / Windows SDK 与 WebView2。

```powershell
git clone https://github.com/JouCristian/Local-Workbench.git
cd Local-Workbench
npm ci
npm run tauri dev
```

```text
src/
  domain/                 业务模型、日期、排程规划、专注计时、成长统计与实体链接
  data/                   账户会话、SQLite 仓储、V2 扩展同步与云端同步状态
  components/             编辑器、多日时间轴、全局搜索、专注悬浮窗、弹窗与 AI 助手
  pages/                  总览、任务与项目、日程、提醒中心、专注模式、数据统计、每日统计、设置
src-tauri/
  migrations/             13 个版本化 SQLite 迁移（001–013）
  src/                    账户隔离、自动迁移备份、跨端同步、V2 扩展存储、悬浮窗/托盘与原生 AI Agent
mobile/                   独立 React + TypeScript + Vite 移动端 PWA（共享 domain 与 Supabase 契约）
supabase/                 PostgreSQL 迁移、RLS 策略、Edge Functions 与数据库级测试
tests/                    Vitest 单元测试（含真实 SQLite 迁移与 V2 业务套件）
```

### 常用校验与构建命令

```powershell
# Windows 前端与单元测试
npm test
npm run build

# Rust 格式与单元测试
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib

# 移动端构建与脚本测试
npm --prefix mobile ci
npm --prefix mobile run build
node --test mobile/scripts/*.test.mjs

# Supabase 数据库与同步契约测试（基于 PGlite，无需外网）
npm run test:cloud-rls
node supabase/tests/focus-sync.check.cjs
node supabase/tests/point-sync.check.cjs

# 构建 Windows NSIS 安装包
npm run tauri build
```

## 许可与致谢

本项目原创代码使用 [MIT License](LICENSE)。React Bits 的 Strands、Thought Line、Lattice Loader、Voice Pill 等组件适用其 **MIT + Commons Clause** 条款，不由本项目 MIT 许可重新授权。完整声明见 [第三方许可](THIRD_PARTY_NOTICES.md) 与 [许可原文](licenses/react-bits-LICENSE.md)。

感谢 Tauri、React、SQLite、Supabase、Motion、Lucide 与 React Bits 社区。
