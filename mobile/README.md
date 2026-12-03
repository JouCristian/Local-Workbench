# Local Workbench Mobile · Sprint 01-A

独立的 React、TypeScript 和 Vite 移动端。四个底部入口为工作台、日程、AI 助手和我的，设置从「我的」进入。日期浏览使用设备的本地时间，界面只加载本轮实现的功能。

## 本地运行

在仓库根目录使用 Node.js 22.12 或更新版本。

```powershell
npm --prefix mobile ci
npm --prefix mobile run dev
```

构建和查看 PWA 成品。Service Worker 在生产构建中注册，日常 Vite 开发预览直接使用源文件。

```powershell
npm --prefix mobile run build
npm --prefix mobile run preview
```

脚本从桌面端的 `src/theme.css`、`src/domain/dates.ts` 和 `src-tauri/icons/source.svg` 复用设计、日期函数以及 Logo。移动端长期 UI/UX 设计参考与组件规范见 [DESIGN-REFERENCE.md](./DESIGN-REFERENCE.md)（纳入 gluestack UI 与 gluestack PWA 的开源设计规范）。移动端依赖由 `mobile/package-lock.json` 管理。`mobile/dist/` 含站点、预缓存清单、Manifest、Apple 图标和配套的竖屏启动图。

## Cloudflare Pages

目标地址为 `https://workbench.zoujunyispace.cn`。在拥有 `zoujunyispace.cn` 的 Cloudflare 账户内，新建一个独立的 **Pages** 项目并使用 **Direct Upload**。项目名可用 `local-workbench-mobile`。如果名称已被占用，使用一个新名称。上传 `mobile/dist/` 的内容或以其内容为根目录的 ZIP。

发布后先访问新项目的 `*.pages.dev` 地址，再在该项目的「自定义域」添加 `workbench.zoujunyispace.cn`。如果验证显示 `CNAME record not set`，在 `zoujunyispace.cn` 的 DNS 记录中新增 `workbench` 的 CNAME，指向 `local-workbench-mobile.pages.dev`，启用代理。若界面提示同名记录已存在，先核对归属。等待自定义域状态和 HTTPS 证书显示为有效后再做实机验收。

也可以用 Wrangler 导入相同产物。先在浏览器完成 OAuth 授权，然后确认 `pages project list` 显示的是目标账户。下面的创建命令仅用于一个新的项目。

```powershell
npx --yes wrangler@4 login --scopes account:read user:read pages:write zone:read
npx --yes wrangler@4 pages project list
npx --yes wrangler@4 pages project create local-workbench-mobile --production-branch main --force
npx --yes wrangler@4 pages deploy mobile/dist --project-name local-workbench-mobile --branch main
```

[Cloudflare Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) · [自定义域](https://developers.cloudflare.com/pages/configuration/custom-domains/)

## iPhone 实机验收

1. 联网用 Safari 打开目标 HTTPS 地址。通过 Safari 的「分享」菜单选择「添加到主屏幕」。如果出现「作为 Web App 打开」，保持开启，再点「添加」。
2. 检查主屏幕图标为白底 Local Workbench Logo，点图标启动，确认页面没有 Safari 地址栏。
3. 逐一点击四个底部入口，从「我的」进入「设置」。确认「启动方式」为「独立 WebApp」，并等「离线缓存」显示「已就绪」。
4. 关闭 WebApp，开飞行模式并关闭 Wi‑Fi。从主屏幕图标重新启动，确认工作台能打开并可切换底部页面。

[Apple 的 Safari 网页应用安装说明](https://support.apple.com/guide/iphone/iphea86e5236/ios)

### 本地键盘调试

电脑和 iPhone 连同一个 Wi‑Fi。在电脑上运行以下命令，再用 iPhone Safari 打开 `http://<电脑局域网 IP>:5173/#/assistant`。也可以把这个本地地址添加到主屏幕，从图标打开并进入「AI 助手」。

```powershell
npm --prefix mobile run dev -- --host 0.0.0.0
```

AI 助手右上方的开发面板会显示浏览器或独立模式、`visualViewport.height`、`visualViewport.offsetTop`、`innerHeight`、`scrollY`、键盘判定及输入框焦点。`focused` 表示输入框有焦点但尚未检测到键盘，`pending` 表示收到缩小的视口但尚未确认键盘，`panning` 表示正在补偿 iOS 的视口平移，`keyboard` 表示正在使用键盘上方的可视区域。生产构建移除该面板。

## 自动验收

```powershell
npm --prefix mobile run build
npm --prefix mobile test
npm exec --prefix mobile -- playwright install webkit
npm --prefix mobile test -- --webkit
```

默认以本机 Microsoft Edge 模拟 Android，WebKit 模式模拟 iPhone。测试覆盖导航、320 px 小窗口、横屏、系统减少动态效果、图标尺寸、独立模式分支和 Service Worker 离线启动。AI 助手测试在浏览器和独立模式中模拟键盘视口变化、输入法组合事件、历史锚点及回复和操作卡片的高度变化。系统键盘动画、中文候选栏、主屏幕安装和启动图由 iOS 实机验收。
