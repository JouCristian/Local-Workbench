# Local Workbench Mobile

移动端按 iPhone 的浏览节奏组织信息。工作台概览显示今日安排、到期任务和项目入口。日程先列当天事项，已完成和时间轴按需查看。任务和归档从「任务与项目」进入，项目详情按阶段展开。AI 助手默认显示对话，历史记录和 API 设置分开打开。「我的」提供账户、安全和分组设置。页面切换使用同一套 Windows 动效参数。

## iPhone 验收

1. 用 Safari 打开 [移动工作台](https://workbench.zoujunyispace.cn)，从分享菜单选择「添加到主屏幕」。如果出现「作为 Web App 打开」，保持开启。
2. 从主屏幕进入，点击「登录演示账户」。首次登录会生成项目、阶段、任务、日程、截止日期和历史对话等虚拟数据。可用 `demo` 和 `WorkbenchDemo24` 手动登录演示账户。演示数据可编辑，退出后保留。新注册的账户从空工作台开始。
3. 在 Safari 和主屏幕 WebApp 各试一次底栏。进入日程，切换月历和年历。试试已有任务、关联日程、归档记录、主题和个人资料。
4. 从「AI 助手 → API 与隐私设置」填写自己的 DeepSeek API Key。开启「读取本地工作台数据」，试问「检查主屏幕底栏这项任务安排了几次？」。也可以要求新建任务，检查待确认表单，确认后再到任务列表核对。
5. 在「我的 → 设置 → 关于与离线」确认离线缓存已就绪。开飞行模式，再从主屏幕进入，检查本地数据和页面切换。联网打开页面会优先获取最新版。已安装的旧版首次更新时，可联网打开后从多任务界面关闭 WebApp，再点主屏幕图标启动。

## 数据与平台

- 演示内容全部为虚拟数据。移动端的账户和工作空间存于设备的 IndexedDB，按账户隔离。Windows 的业务 JSON 备份可手动导入，兼容现有项目、阶段、任务、日程和事件格式。浏览器清除站点数据后需要通过备份恢复。
- DeepSeek 请求从设备直连。仅当前页面持有 API Key，刷新、关页或退出登录后需重新输入。打开工作台读取后，工具调用取得的相关内容会发送至 DeepSeek。业务写入仍由用户确认。
- 语音输入取决于设备浏览器的 Web Speech 能力及麦克风授权。导入导出使用系统文件选择和下载。账户隔离由应用管理，数据在浏览器中以普通 IndexedDB 形式保存。

## 本地运行与测试

使用 Node.js 22.12 或更新版本，在仓库根目录执行。

```powershell
npm --prefix mobile ci
npm --prefix mobile run dev
npm --prefix mobile run build
npm --prefix mobile test
npm exec --prefix mobile -- playwright install webkit
npm --prefix mobile test -- --webkit
npm --prefix mobile run test:update -- --webkit
```

生产构建后也可用 `npm --prefix mobile run preview`。测试可用 `WORKBENCH_TEST_ORIGIN` 指向 HTTPS 部署地址。AI 测试使用模拟流式响应。

## Cloudflare Pages

现有项目为 `local-workbench-mobile`，生产分支为 `main`。Wrangler 授权后，直接上传 `mobile/dist`。

```powershell
npx --yes wrangler@4 pages deploy mobile/dist --project-name local-workbench-mobile --branch main
```
