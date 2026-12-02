# Local Workbench 跨端统一邮箱账户与同步说明

## 身份、工作空间与存储模型

| 职责                           | 存储位置                                                                                  | 唯一标识与归属规则                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 统一邮箱与密码认证             | Supabase Auth (`auth.users`)                                                              | 不可变的云端 `cloud_user_id`（`auth.users.id`）                                             |
| 唯一账户名称与资料             | `public.workbench_profiles`                                                               | `id = cloud_user_id`；单一可修改 `account_name`（同时兼容同步 `display_name` 供旧缓存读取） |
| 旧版工作空间配对保护           | `workbench_private.link_approvals`                                                        | 仅管理员可写；保留 `JouCristian` 等已完成核验的 `(cloud_user_id, local_user_id)` 唯一映射   |
| Windows 本地账户映射与记住登录 | `accounts.db`（保留 6 列 `accounts` 兼容回退，新增 `cloud_accounts`）+ Windows 凭据管理器 | 记住登录凭据与同步续期令牌存入系统凭据管理器（30 天离线有效期，回网自动重验）               |
| Windows 业务数据与本地头像     | `workspaces/<local_user_id>/workbench.db`、`avatar.png`                                   | 新账户默认 `local_user_id = cloud_user_id`；`JouCristian` 沿用已确认的原 `local_user_id`    |
| 本机配对与同步游标             | `workspaces/<local_user_id>/cloud-link-v1.json`、`cloud-sync-v1.json`                     | 原子写入，禁止覆盖冲突；空本地库在发现云端已有快照时禁止覆盖                                |
| 云端工作台快照                 | `public.workbench_workspace_snapshots`                                                    | Windows 单向条件版本上传（上限 8 MB），iPhone 切页与回到前台只读刷新                        |

### 权限边界与会话隔离

1. **正式会话要求密码认证（AMR 校验）**：`20261203000000_workbench_unified_email_accounts.sql` 通过 `workbench_private.password_authenticated()` 校验 JWT `amr` 必须包含 `password`，并显式拒绝 `otp`、`recovery`、`invite`、`magiclink` 等临时验证会话。只完成邮箱验证码校验的调用方即使直接访问 PostgREST，也无法读取个人资料、读取工作台快照或发布同步数据。
2. **注册流程**：依次完成「输入邮箱 → 校验邮箱数字验证码 → 校验并保存唯一账户名称 → 设置密码 → 用密码建立正式会话并吊销验证码会话」。不使用通用免密 OTP 登录代替注册；已注册确认的邮箱拒绝重复创建账户；验证码通过后中途关闭窗口或浏览器，重开可恢复未完成的名称/密码步骤。
3. **密码找回与修改**：「忘记密码」与登录态「修改密码」均向已验证邮箱发送一次性数字验证码，校验通过并更新密码后，立即以新密码建立正式会话并调用 `logout?scope=others` 撤销其他设备的续期令牌。其他设备在离线期内可继续访问本机已有 SQLite，联网重验后自动失效并要求重新登录。
4. **单一账户名称**：桌面端与移动端统一展示并编辑 `account_name`（NFKC 规范化，`3–32` 位英文字母、数字、`_` 或 `-`，首字符为字母或数字，不区分大小写唯一，保留系统名及 `joucristian` 专属保护）。改名不改变 `cloud_user_id`、`local_user_id` 或同步快照归属；数据库保留 `display_name` 列并由触发器自动同步，避免旧版 PWA 缓存失效。
5. **保护现有 `JouCristian` 与未迁移旧数据**：
   - 已配对的 `JouCristian` 登录时，核对云端 `link_approvals` 与本机 `cloud-link-v1.json` 一致后，自动备份 `accounts.db` 至 `legacy-backups/`，直接打开原 `workspaces/<local_user_id>/` 并延续原有 `cloud-sync-v1.json` 同步版本号，保留原 `password_hash`、恢复码记录与 `avatar.png`。
   - 严禁按邮箱字符串或账户名称猜测旧工作空间归属。若检测到根目录存在未迁移的 v0.1 `workbench.db`、同名的未配对旧本地账户、或云端/本机映射不一致，客户端将停在明确提示页，不创建替代新库，完整保留旧版回退能力。

---

## 自定义 SMTP 与 Supabase Auth 邮件配置（公开注册前置条件）

Supabase 默认发信仅支持项目团队成员且每小时限额极低，开放普通用户邮箱注册与收码改密前，需在目标项目配置自定义 SMTP 与验证码邮件模板：

### 1. 自定义 SMTP 服务配置

在 **Supabase Dashboard → Project Settings → Authentication → SMTP Settings** 启用 **Enable Custom SMTP**：

- **推荐服务商**：Resend、阿里云邮件推送（DirectMail）、腾讯云 SES 或 Postmark（发往中国大陆邮箱建议核对国内投递率并完成独立发信子域备案/验证，如 `notify.zoujunyispace.cn`）。
- **DNS 解析要求**：按邮件服务商指引为发信域名完整配置 **SPF**、**DKIM** 与 **DMARC** 记录，等待验证状态全部通过后再开启发信，避免验证码邮件进入垃圾箱。
- **SMTP 参数**：
  - `Sender email`：`no-reply@<已验证发信域名>`
  - `Sender name`：`Local Workbench`
  - `Host` / `Port`：服务商提供的 TLS/STARTTLS 端口（通常为 `465` 或 `587`）
  - `Username` / `Password`：SMTP 专用 API Key 或发信凭据（仅在 Supabase 控制台安全录入，切勿写入前端或代码仓库）
  - `Minimum interval per user`：`60` 秒（与客户端 60 秒重发冷却一致）

### 2. Authentication 基础设置

在 **Authentication → Providers → Email** 与 **Auth Settings** 核对：

- **Enable Email provider**：开启
- **Confirm email**：**必须开启**（禁止未验证邮箱直接建立正式会话）
- **Minimum password length**：`10`
- **Email OTP Length**：`6` 位数字（客户端兼容 `6–8` 位数字验证码），**Email OTP Expiration** 建议 `600`–`900` 秒
- **Enable Sign Ups**：在小范围发信测试及数据库迁移验证通过后开启

### 3. 邮件模板（包含 `{{ .Token }}` 数字验证码）

在 **Authentication → Email Templates** 中，确保 **Confirm signup** 与 **Reset password** 模板正文显式展示 `{{ .Token }}`（若共用项目仍需兼顾网页链接回调，可同时保留附加链接，客户端优先引导输入 6 位验证码）：

```html
<!-- Confirm signup（注册邮箱验证码） -->
<h2>验证你的 Local Workbench 邮箱</h2>
<p>你的邮箱注册验证码为：</p>
<p style="font-size: 24px; font-weight: 700; letter-spacing: 4px;">{{ .Token }}</p>
<p>请在桌面端或移动端注册界面输入该验证码以继续设置账户名称与密码。若非本人操作，请忽略此邮件。</p>
```

```html
<!-- Reset password（找回与修改密码验证码） -->
<h2>Local Workbench 密码安全验证码</h2>
<p>你正在重设或修改登录密码，本次验证码为：</p>
<p style="font-size: 24px; font-weight: 700; letter-spacing: 4px;">{{ .Token }}</p>
<p>验证通过并保存新密码后，其他已登录设备的续期会话将被撤销。若非本人操作，请忽略此邮件。</p>
```

---

## 环境变量与本地构建

1. 移动端：将 `mobile/.env.example` 复制为 `mobile/.env.local`，填写 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_PUBLISHABLE_KEY`（`sb_publishable_...`）。
2. Windows 桌面端：编译前在当前终端进程设置 `WORKBENCH_SUPABASE_URL` 与 `WORKBENCH_SUPABASE_PUBLISHABLE_KEY`（与移动端指向同一 Supabase 项目）。客户端拒绝 `sb_secret_...` 和非受信任主机。

```powershell
npm run test:cloud-rls
npm test
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
npm run test:accounts
npm --prefix mobile run build
npm --prefix mobile test
npm --prefix mobile test -- --webkit
npm --prefix mobile run test:cloud-auth
npm --prefix mobile run test:cloud-auth -- --webkit
```

---

## 生产发布顺序与安全回滚

### 发布顺序

1. **数据库备份与核验**：确认生产项目 `lctptnppavcyuobfgkkt` 最新备份可用，核对 `workbench_private.link_approvals` 中 `JouCristian` 的既有配对记录完好。
2. **执行增量迁移**：按顺序确认历史迁移 `20261201000000_workbench_accounts.sql`、`20261202000000_workbench_sync.sql` 已就绪后，单独执行新增迁移 [`20261203000000_workbench_unified_email_accounts.sql`](../supabase/migrations/20261203000000_workbench_unified_email_accounts.sql)（包含完整事务，异常自动回滚，保留 `display_name` 兼容旧版缓存）。
3. **配置 SMTP 与邮件模板**：配置自定义 SMTP 及上述包含 `{{ .Token }}` 的两份邮件模板，先用测试邮箱实测收码延迟、错误验证码拦截与重发限频。
4. **开启注册并双端灰度验证**：先在本地新编译的 Windows 客户端验证 `JouCristian` 登录、原有工作空间无损打开与修订号递增同步，再用真实新邮箱跑通注册与双端登录。
5. **部署移动端 PWA**：确认实机验收无误后，将 `mobile/dist` 部署至 Cloudflare Pages（`https://workbench.zoujunyispace.cn`）。

### 回滚顺序

1. **停止新注册（如需）**：在 Supabase Auth 暂时关闭 `Enable Sign Ups`，已注册及既有账户不受影响。
2. **前端与客户端回滚**：
   - 移动端切回 Cloudflare Pages 上一个已验证部署（`workbench_profiles.display_name` 与原有快照表结构均保留兼容）。
   - Windows 桌面端切回上一版可执行文件：`accounts.db` 保留原 6 列 `accounts` 表、原本地密码哈希与恢复码，`legacy-backups/accounts-before-unified-<local_uid>.db` 留有迁移前快照，`workspaces/<local_uid>/workbench.db`、`cloud-link-v1.json` 与 `cloud-sync-v1.json` 均可直接被旧版读取。
3. **数据库策略回滚（仅在确有必要时）**：在事务中恢复 `workbench_profiles` 与 `workbench_publish_workspace` 的 v1/v2 策略定义，切勿删除 `workbench_profiles`、`link_approvals` 或 `workbench_workspace_snapshots` 表数据。
