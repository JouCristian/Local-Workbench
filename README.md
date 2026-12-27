<p align="center">
  <img src="src-tauri/icons/icon.png" width="84" alt="Local Workbench icon" />
</p>
<h1 align="center">Local Workbench V2</h1>
<p align="center">
  <strong>把任务、日程、专注计时、成长复盘与 AI 助手装进同一个跨端本地工作台。</strong><br />
  A local-first Windows desktop &amp; Mobile PWA workspace for planning, deep focus, growth analytics, and verifiable AI assistance.
</p>
<p align="center">
  <a href="https://github.com/JouCristian/Local-Workbench/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/JouCristian/Local-Workbench?color=2E8B7A&label=release" /></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64%20(Tauri%202)-2F5D8A" />
  <img alt="Android APK" src="https://img.shields.io/badge/Android-APK%20(Capacitor)-2E8B57" />
  <img alt="iOS PWA" src="https://img.shields.io/badge/iOS-PWA-246C64" />
  <img alt="Local SQLite" src="https://img.shields.io/badge/Storage-Local%20SQLite-416B3C" />
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-526171" /></a>
</p>
<p align="center">
  <a href="https://github.com/JouCristian/Local-Workbench/releases/latest"><strong>下载 Windows / Android v2.0.0</strong></a> ·
  <a href="https://workbench.zoujunyispace.cn"><strong>打开 iOS PWA</strong></a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="docs/USER-GUIDE.md">使用指南</a> ·
  <a href="https://github.com/JouCristian/Local-Workbench/issues">反馈问题</a>
</p>

<p align="center">
  <img src="docs/images/overview.png" width="100%" alt="Local Workbench V2 Windows 总览：三层进度圆环、每日简报、空闲时段推荐、待处理提醒与 14 天时间地平线" />
</p>
<p align="center">
  <sub>以上界面由真实应用组件使用虚构示例数据渲染，不连接任何个人数据库或外部账号。</sub>
</p>

---

## 为什么选择 Local Workbench？

| 核心优势 | 你能直接感受到什么 |
| --- | --- |
| **本地优先，断网照常工作** | Windows 端数据优先写入本地 SQLite，启动秒开、离线可编辑；联网后自动与移动端双向同步，冲突保留副本并支持手工裁决，绝不静默丢数据。 |
| **双端原生体验，而非套壳** | Windows 端专为大屏键鼠打造（多日时间轴、拖拽框选、右键菜单、`Ctrl+K` 全局搜索、独立悬浮专注时钟、系统托盘）；移动端是轻量 iOS/Android PWA，随时随地随手记录。 |
| **用真实投入做复盘，不玩虚数** | 专注计时基于时间戳与暂停分段精确扣除暂停（如跨度 114 分钟、暂停 61 分钟 = 有效专注 53 分钟）；统计自动去重重叠日程、排除独立提醒时长，直接生成 AI 周/月/年报。 |
| **AI 帮你查和算，写入必须你确认** | 原生 Rust Agent 直连本地业务与专注账本，支持长期记忆、多轮纠偏与精准局部改期；**所有增删改都先展示可编辑预览卡片，点击确认才落库**，自备 DeepSeek API Key、隐私可控。 |

---

## Windows 桌面端 · 一屏掌控计划、专注与复盘

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/schedule.png" alt="多日日程时间轴" />
      <p align="center"><strong>多视图日程时间轴</strong><br /><sub>一日 / 三日 / 七日 / 清单 / 月历 / 年历，支持拖拽改期、跨日日程、独立提醒节点与前置冲突检测</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/projects.png" alt="项目与任务管理" />
      <p align="center"><strong>项目、阶段与任务解耦</strong><br /><sub>截止日期与执行安排分离；支持紧急优先、预计耗时、自定义标记色、关联日程卡片与归档保留历史投入</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/focus.png" alt="专注模式与悬浮时钟" />
      <p align="center"><strong>四模式专注与桌面悬浮时钟</strong><br /><sub>正向 / 倒计时 / 日程剩余 / 番茄钟 + 56 张内置壁纸 + Tauri 独立置顶悬浮时钟，精准扣除暂停时长</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/growth.png" alt="数据统计与 AI 周报" />
      <p align="center"><strong>数据统计与 AI 周期报告</strong><br /><sub>周 / 月 / 年综合看板、自定义连续 7 天、计划 vs 实际双柱图、项目专注投入、年度热力图与 AI 周/月/年报</sub></p>
    </td>
  </tr>
</table>

---

## 可控的原生 AI 工作伙伴

<p align="center">
  <img src="docs/images/assistant.png" width="100%" alt="工作台助手：专注记录精准链接与待确认操作预览卡片" />
</p>

可以直接在对话中说，或在任务 / 日程 / 提醒 / 专注 / 统计页面一键携上下文唤起：

- **精准局部改期**：“把今晚慢跑的开始时间推迟 15 分钟” → 只顺延开始时刻，不擅改结束时间与无关日程。
- **专注查询与补录**：“查一下今天传输层精读有效专注了多久，并补录昨晚 21:00–21:45 的复盘专注”。
- **持续提醒创建**：“提醒我明天下午 3 点交实验报告，每 15 分钟持续提醒，最多 3 次”。
- **空闲时段排程**：“帮我把今天下一段空闲时间安排给最紧急的任务”（自动遵循你的缓冲分钟设置）。
- **上下文精准链接**：点击回复中的「专注记录 / 任务 / 日程 / 项目」名称，直达对应详情卡片，并支持跨端同步的长期记忆与 Voice Pill 语音输入。

> 了解更多：[Agent 架构与安全边界](docs/assistant-runtime.md) · [多轮场景验收](docs/assistant-agent-testing.md) · [语音输入说明](docs/VOICE-INPUT.md)

---

## 移动端（iOS PWA & Android APK）· 随时随地实时同步

- **iOS 用户**：Safari 打开 **[workbench.zoujunyispace.cn](https://workbench.zoujunyispace.cn)**，点分享 →「添加到主屏幕」即可以独立 App 离线运行。
- **Android 用户**：前往 [Releases](https://github.com/JouCristian/Local-Workbench/releases/latest) 直接下载 **`Local-Workbench-v2.0.0-android.apk`** 安装；内置与 iOS 一致的视觉、动效及定制 iOS 风格下拉/时间滚轮/日历选择器，并适配 Android 实体返回键与状态栏。

两端均与 Windows 桌面端自动同步工作台、专注记录、成长统计、提醒状态、30 天回收站及 AI 记忆与历史对话。

<table>
  <tr>
    <td width="33%" align="center" valign="top">
      <img src="docs/images/mobile-dashboard.png" width="250" alt="移动端 PWA 首页工作台" /><br />
      <strong>首页工作台</strong><br /><sub>三层进度圆环、每日简报与空闲推荐</sub>
    </td>
    <td width="33%" align="center" valign="top">
      <img src="docs/images/mobile-schedule.png" width="250" alt="移动端 PWA 日程时间轴" /><br />
      <strong>日程时间轴</strong><br /><sub>一日 / 三日 / 七日 / 清单与重叠分栏</sub>
    </td>
    <td width="33%" align="center" valign="top">
      <img src="docs/images/mobile-stats.png" width="250" alt="移动端 PWA 每日统计" /><br />
      <strong>每日统计详情</strong><br /><sub>双端统一口径的完成率与专注投入</sub>
    </td>
  </tr>
</table>

---

## 快速开始

### 1. Windows 桌面端
1. 前往 [Releases](https://github.com/JouCristian/Local-Workbench/releases/latest) 下载 `Local Workbench_2.0.0_x64-setup.exe`（NSIS 安装包，含 WebView2 离线引导）或 `Local-Workbench-2.0.0-windows-x64.zip`，并核对 `SHA256SUMS.txt`。
2. 启动后登录账户即可与移动端自动同步；从旧版升级时，应用会在 `backups/` 自动留存原库备份后再无损迁移至新版表结构。
3. 如需启用 AI 助手与语音识别，在「工作台助手 → API 与隐私设置」中填入自己的 DeepSeek API Key。

> **系统要求**：Windows 10 / 11 x64。开源发行包未做商业代码签名，Windows SmartScreen 提示时请核对仓库来源与 SHA-256 校验值。

### 2. 常用桌面快捷键

| 操作 | 快捷键 |
| --- | --- |
| 全局搜索（任务 / 日程 / 提醒 / 项目 / 专注 / 地点） | `Ctrl + K` |
| 快速新建任务 | `Ctrl + N` |
| 打开工作台助手 | `Ctrl + J` |
| 日程时间轴缩放 | `Ctrl + 滚轮` |
| 关闭最上层弹窗 / 取消语音 | `Esc` |

---

## 数据安全与隐私边界

- **按账户隔离本地存储**：所有工作空间数据保存在 `%APPDATA%\org.localworkbench.desktop\workspaces\<账户 UID>\workbench.db`，不同账户的数据、专注记录与 AI 对话完全隔离。
- **敏感凭据不入普通备份**：DeepSeek API Key 与登录凭据由 Windows 凭据管理器保管，普通 JSON 导入导出（支持 V2 完整备份并兼容 V1）**绝不包含**任何密钥或令牌。
- **自动回滚保护**：旧库升级、JSON 恢复导入、解决云同步冲突前均会自动留存本地快照备份。

---

<details>
<summary><strong>本地开发、项目结构与验证命令（点击展开）</strong></summary>

### 环境要求
Node.js 22.12+（推荐 Node 24 LTS）、npm、Rust stable MSVC、Visual Studio C++ Build Tools / Windows SDK、WebView2。

```powershell
git clone https://github.com/JouCristian/Local-Workbench.git
cd Local-Workbench
npm ci
npm run tauri dev
```

### 目录概览
```text
src/            Windows 桌面端 React + TypeScript 前端（总览、多视图日程、提醒、专注、统计、AI 助手）
src-tauri/      Rust 后端（SQLite 001–013 迁移、跨端同步、悬浮窗与系统托盘、原生 AI Agent）
mobile/         独立 React + TypeScript + Vite 移动端 PWA（复用 domain 模型与 Supabase 契约）
supabase/       PostgreSQL 迁移、RLS 安全策略、Edge Functions 与 PGlite 数据库测试
tests/          Vitest 单元测试（含真实 SQLite 迁移与 V2 业务套件）
```

### 全量验证与打包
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

# Supabase 同步与 RLS 数据库级测试（基于 PGlite，离线可跑）
npm run test:cloud-rls
node supabase/tests/focus-sync.check.cjs
node supabase/tests/point-sync.check.cjs

# 重新生成本 README 使用的双端示例截图
node scripts/readme-screenshots.mjs

# 打包 Windows NSIS 安装包
npm run tauri build
```

</details>

---

## 许可与致谢

本项目原创代码采用 [MIT License](LICENSE) 开源。React Bits 的 Strands、Thought Line、Lattice Loader、Voice Pill 等组件适用其 **MIT + Commons Clause** 条款，不由本项目 MIT 许可重新授权；完整说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [licenses/react-bits-LICENSE.md](licenses/react-bits-LICENSE.md)。

感谢 Tauri、React、SQLite、Supabase、Motion、Lucide 与 React Bits 开源社区。
