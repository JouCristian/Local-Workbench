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
| 云端工作台快照                 | `public.workbench_workspace_snapshots`                                                    | Windows 经授权自动读取与按版本上传（上限 8 MB），iPhone 前台、切页时只读刷新                        |

### 权限边界与会话隔离

1. **正式会话要求密码认证（AMR 校验）**：`20261203000000_workbench_unified_email_accounts.sql` 通过 `workbench_private.password_authenticated()` 校验 JWT `amr` 必须包含 `password`，并显式拒绝 `otp`、`recovery`、`invite`、`magiclink` 等临时验证会话。只完成邮箱验证码校验的调用方即使直接访问 PostgREST，也无法读取个人资料、读取工作台快照或发布同步数据。
2. **注册流程**：依次完成「输入邮箱 → 校验邮箱数字验证码 → 校验并保存唯一账户名称 → 设置密码 → 用密码建立正式会话并吊销验证码会话」。不使用通用免密 OTP 登录代替注册；已注册确认的邮箱拒绝重复创建账户；验证码通过后中途关闭窗口或浏览器，重开可恢复未完成的名称/密码步骤。
3. **密码找回与修改**：「忘记密码」与登录态「修改密码」均向已验证邮箱发送一次性数字验证码，校验通过并更新密码后，立即以新密码建立正式会话并调用 `logout?scope=others` 撤销其他设备的续期令牌。其他设备在离线期内可继续访问本机已有 SQLite，联网重验后自动失效并要求重新登录。
4. **单一账户名称**：桌面端与移动端统一展示并编辑 `account_name`（NFKC 规范化，`3–32` 位英文字母、数字、`_` 或 `-`，首字符为字母或数字，不区分大小写唯一，保留系统名及 `joucristian` 专属保护）。改名不改变 `cloud_user_id`、`local_user_id` 或同步快照归属；数据库保留 `display_name` 列并由触发器自动同步，避免旧版 PWA 缓存失效。
5. **保护现有 `JouCristian` 与未迁移旧数据**：
   - 已配对的 `JouCristian` 登录时，核对云端 `link_approvals` 与本机 `cloud-link-v1.json` 一致后，自动备份 `accounts.db` 至 `legacy-backups/`，直接打开原 `workspaces/<local_user_id>/` 并延续原有 `cloud-sync-v1.json` 同步版本号，保留原 `password_hash`、恢复码记录与 `avatar.png`。
   - 严禁按邮箱字符串或账户名称猜测旧工作空间归属。若检测到根目录存在未迁移的 v0.1 `workbench.db`、同名的未配对旧本地账户、或云端/本机映射不一致，客户端将停在明确提示页，不创建替代新库，完整保留旧版回退能力。

---

## 邮件验证码与受控注册

Supabase 默认发信仅支持项目团队成员且每小时限额极低，开放普通用户邮箱注册与收码改密前，需在目标项目配置自定义 SMTP 与验证码邮件模板：

### 1. 自定义 SMTP 服务配置

在 **Supabase Dashboard → Authentication → Email → SMTP Settings** 核对 **Enable Custom SMTP**：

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
- **Email OTP Length**：`6` 位数字，**Email OTP Expiration**：`600` 秒
- **Enable Sign Ups**：生产迁移、注册 Hook 安装及准入验证完成前保持关闭

验证码长度和有效期属于项目级 Auth 配置，有效期也影响 Supabase 邮件中的验证链接。校验、过期和单次消费由 Supabase Auth 执行，60 秒发送间隔也由服务端执行。

### 3. 邮件模板（包含 `{{ .Token }}` 数字验证码）

在 **Authentication → Email** 中设置以下模板。两份模板都用正式 Logo、`{{ .Token }}` 和标准 `{{ .ConfirmationURL }}`，兼容数字验证码及现有邮件跳转。

- **Confirm signup** 使用主题「Local Workbench · 验证邮箱」和 [注册邮件模板](../supabase/templates/confirmation.html)。
- **Reset password** 使用主题「Local Workbench · 重设密码」和 [重设密码邮件模板](../supabase/templates/recovery.html)。

### 4. 注册白名单

[注册白名单迁移](../supabase/migrations/20261203000001_workbench_signup_allowlist.sql) 创建私有表和 `workbench_private.restrict_workbench_signup(jsonb)`。名单初始为空。将获准邮箱去掉首尾空格、转换为小写，再把其 UTF-8 字符串的 SHA-256 摘要登记到私有表。完整邮箱地址只由操作人员输入。客户端角色无权读取名单或调用 Hook。

在 **Authentication → Hooks** 设置 **Before User Created**，选择 PostgreSQL 函数 `workbench_private.restrict_workbench_signup`。注册开关关闭时，先核对 Hook 绑定和角色权限。分别用名单内外地址验证允许和拒绝结果，再开启注册。已存在的账户仍走原密码登录流程。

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
2. **执行增量迁移**：确认账户和同步历史迁移已登记，核对 dry-run 仅包含 [统一账户迁移](../supabase/migrations/20261203000000_workbench_unified_email_accounts.sql)和[注册白名单迁移](../supabase/migrations/20261203000001_workbench_signup_allowlist.sql)。保留既有快照、配对和 `display_name` 字段。
3. **验证 Auth 配置**：备份即将修改的 Auth 字段，核验现有 SMTP，设置验证码和两份模板。注册保持关闭，先验证白名单和已有账户的登录与同步。
4. **开启受控注册并双端灰度验证**：在隔离 Windows 目录和 HTTPS 预览中用获准邮箱验证注册、收信、重发间隔、过期、单次消费、密码重置、账户隔离和两端同步。
5. **部署移动端 PWA**：确认实机验收无误后，将 `mobile/dist` 部署至 Cloudflare Pages（`https://workbench.zoujunyispace.cn`）。

### 回滚顺序

1. **停止新注册（如需）**：先关闭 `Enable Sign Ups`。根据影响恢复先前的模板、验证码设置和 Hook 配置，保留既有 SMTP 和已注册账户。
2. **前端与客户端回滚**：
   - 移动端切回 Cloudflare Pages 上一个已验证部署（`workbench_profiles.display_name` 与原有快照表结构均保留兼容）。
   - Windows 桌面端切回上一版可执行文件：`accounts.db` 保留原 6 列 `accounts` 表、原本地密码哈希与恢复码，`legacy-backups/accounts-before-unified-<local_uid>.db` 留有迁移前快照，`workspaces/<local_uid>/workbench.db`、`cloud-link-v1.json` 与 `cloud-sync-v1.json` 均可直接被旧版读取。
3. **数据库策略回滚（仅在确有必要时）**：在事务中恢复 `workbench_profiles` 与 `workbench_publish_workspace` 的 v1/v2 策略定义，切勿删除 `workbench_profiles`、`link_approvals` 或 `workbench_workspace_snapshots` 表数据。
