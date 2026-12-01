# Local Workbench 云端账户 v1

## 身份与存储

| 职责                           | 存储                                                                                                | 标识                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Windows 本地认证及资料         | `accounts.db`。沿用用户名的规范化索引、Argon2id 和随机盐。记住登录的凭据仍由 Windows 凭据管理器保存 | 原有 `accounts.uid`                            |
| Windows 任务、项目、日程及头像 | `workspaces/<local_user_id>/`，继续由当前本地会话访问                                               | `local_user_id`                                |
| 邮箱与云端密码                 | Supabase Auth                                                                                       | Supabase `auth.users.id`                       |
| 云端资料                       | `public.workbench_profiles`                                                                         | `cloud_user_id`，与 `auth.users.id` 一致       |
| 管理员批准                     | `workbench_private.link_approvals`                                                                  | 唯一的 `local_user_id` 与 `cloud_user_id` 配对 |
| 已确认的本机关联               | 当前工作空间内 `cloud-link-v1.json`，原子写入，禁止覆盖冲突                                         | 已确认的 UUID 对                               |

现有 `accounts.db` 和业务库的结构无需迁移。绑定过程中仅读取当前账户的显示名称，用户确认后将该名称写入自己的云端资料，再保存本机关联。工作空间、头像文件、本地密码及恢复码继续由 Windows 管理。本机关联记录可离线读取。PWA 从云端读取资料，并按云端 UUID 隔离本机演示聊天、任务标记和日程标记。工作台和日程仍使用演示数据。

## Supabase 配置

1. 先确认项目引用、所属组织、是否承载个人网站，以及可用备份。优先使用独立项目。共用项目时，`auth.users` 及邮件、Site URL 和重定向设置是项目级资源，修改前需核对个人网站的流程。本迁移仅创建 Workbench 前缀的对象和私有 schema，不调整其他业务的表、策略或用户。
2. 在经批准的目标上应用 [`20261201000000_workbench_accounts.sql`](../supabase/migrations/20261201000000_workbench_accounts.sql)。迁移包含事务，遇到同名对象会失败并回滚。共用项目时只执行该文件，避免将未知迁移一起推入项目。
3. 在 Dashboard 的 Auth 邮箱设置中启用邮箱登录和邮箱确认，密码最短设为 10。审核邮件发送额度和 SMTP 配置。生产站点使用 `https://workbench.zoujunyispace.cn`。在允许的重定向地址中添加 `https://workbench.zoujunyispace.cn/auth/callback?mode=signup` 和 `https://workbench.zoujunyispace.cn/auth/callback?mode=recovery`。开发项目可额外允许对应的 `http://localhost:5173/auth/callback?mode=…`，生产项目使用正式域名。共用项目保留现有 Site URL 和既有回调，除非另行评估和获批。
4. 独立项目可使用下列邮件模板链接。单次令牌放在 URL fragment，浏览器在应用启动时清除。页面会请用户点一次「继续」再使用令牌，减少邮件扫描预取造成的链接失效。用户从邮箱打开 Safari 时也可验证，随后可在独立 PWA 或桌面端用密码登录。密码重置在打开邮件链接的浏览器完成。 [Supabase 邮件模板](https://supabase.com/docs/guides/auth/auth-email-templates)

   ```html
   <!-- Confirm signup -->
   <a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}">验证邮箱</a>
   <!-- Reset password -->
   <a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}">重置密码</a>
   ```

   共用项目先验证网站的邮件模板兼容性。若模板有分支能力，限定 Workbench 流程使用上面的链接，并保留网站原有内容。回调支持 Supabase 的 PKCE `code`，但 PKCE 需要发起请求时浏览器中的验证码，不能作为跨浏览器或独立 PWA 邮件交接的唯一方案。关停回调页上的第三方分析收集，检查邮件跟踪没有重写或记录一次性片段。

5. 将移动端 `.env.example` 复制成 `mobile/.env.local` 并填写公开项目 URL 和 `sb_publishable_…`。桌面端从进程环境读取根目录 `.env.example` 中列出的两个值，在 Tauri 编译时注入。两个客户端使用同一个项目。应用拒绝 `sb_secret_…`、旧式 JWT 和非 Supabase HTTPS 主机。数据库管理密码和管理员密钥仅留在受控部署环境。
6. PWA 会话由 Supabase SDK 按项目在浏览器存储。它续签访问令牌并在退出时清理本机副本，认证请求不走 Service Worker 缓存。已运行的同源脚本拥有浏览器存储权限。保留 HTTPS，审查同源脚本和新增依赖。移动端头像仅展示该 Supabase 项目公开 Storage 中的 HTTPS 图片，头像为空时显示默认图标。桌面端关联只在确认过程保留短期访问令牌，后续本地使用无需云端会话。

## 首次关联现有账户

1. 用移动端或浏览器注册并验证要关联的邮箱，先选择一个临时账户名称。`JouCristian` 为旧账户保留，公开注册无法直接占用。完成以上操作后，从移动端「我的 → 个人资料」取得云端 UID。
2. 在 Windows 正常登录原账户，从「个人资料」复制原本地 UID。用「关联云端账户」验证本地密码和已确认的邮箱，核对双方身份。当前无批准时预览会要求管理员确认。
3. 管理员须通过受控渠道核对这两个 UID 和已验证邮箱。获得用户批准后，在明确目标项目上用事务写入配对，再将同一个云端资料的 `account_name` 更名为 `JouCristian`。以下命令是人工审批模板。在执行前将三个占位符替换为经核验的值。重复运行匹配的配对无副作用，冲突会回滚。

   ```sql
   BEGIN;
   DO $workbench$
   DECLARE
     cloud_id uuid := '<核对过的云端 UID>';
     local_id uuid := '<核对过的 Windows 本地 UID>';
     verified_email text := '<核对过的云端邮箱>';
   BEGIN
     IF NOT EXISTS (
       SELECT 1 FROM auth.users u WHERE u.id = cloud_id
       AND u.email = verified_email AND u.email_confirmed_at IS NOT NULL
     ) THEN RAISE EXCEPTION 'Cloud identity was not verified'; END IF;

     INSERT INTO workbench_private.link_approvals(cloud_user_id, local_user_id, reserved_account_name)
       VALUES (cloud_id, local_id, 'joucristian') ON CONFLICT (cloud_user_id) DO NOTHING;
     IF NOT EXISTS (
       SELECT 1 FROM workbench_private.link_approvals a
       WHERE a.cloud_user_id = cloud_id AND a.local_user_id = local_id
       AND a.reserved_account_name = 'joucristian'
     ) THEN RAISE EXCEPTION 'Link approval conflicts'; END IF;

     UPDATE public.workbench_profiles p SET account_name = 'JouCristian' WHERE p.id = cloud_id;
     IF NOT FOUND THEN RAISE EXCEPTION 'Complete cloud profile registration first'; END IF;
   END;
   $workbench$;
   COMMIT;
   ```

4. 返回桌面端重新验证，核对「本地 UID」「云端 UID」「云端邮箱」和显示名称，再点击「确认关联」。客户端在提交时重新读取批准。若账户或批准变化，重新检查预览。PWA 重新登录或刷新资料后可见当前 Windows 显示名称。任务、日程和项目持续显示演示数据。

## 验收与发布顺序

```powershell
npm test
npm run test:cloud-rls
npm run tauri build -- --debug --no-bundle
npm run test:accounts
npm --prefix mobile run build
npm --prefix mobile test
npm --prefix mobile test -- --webkit
npm --prefix mobile run test:cloud-auth
npm --prefix mobile run test:cloud-auth -- --webkit
```

本地 SQL 测试在临时 PostgreSQL 中执行同一份迁移，使用 Supabase 等价的匿名和登录角色验证两账户隔离、未经验证的用户、保留名称、不可变 UID 及管理员批准。获得批准并在隔离 Supabase 项目完成迁移后，再用两组已验证的测试账户运行 `npm --prefix mobile run test:cloud-rls-live`。向该进程传入 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`WORKBENCH_RLS_A_EMAIL`、`WORKBENCH_RLS_A_PASSWORD`、`WORKBENCH_RLS_B_EMAIL`、`WORKBENCH_RLS_B_PASSWORD`。该测试只使用两组测试账户与公开密钥。

预发布需核对实际收信、无效和重复链接、会话续期和退出，再用 iPhone Safari 与主屏幕独立 PWA 检查登录及冷启动。通过中国大陆网络在实际设备上访问 Supabase Auth，检查登录和令牌续期。记录延迟和错误类别，避免采集请求载荷和身份凭据。若直连存在问题先评估代理的令牌处理、缓存与源站约束。通过这一步并获用户确认后，再用 Cloudflare Pages 的现有项目发布生产构建。

## 回滚

切回上一个已验证的 Cloudflare Pages 部署，并保留 Auth 与 Workbench 表供后续恢复。桌面端可回退到原版本，本地登录和业务库仍可使用。若需停止首次认领，优先撤销新关联审批和应用入口，保留既有账号及用户数据。需要回滚已完成的个别关联时，由管理员先核对两端 UUID，备份该用户的关联文件和对应云端记录，再按批准的范围处理。保留个人网站的 Auth 配置和数据表。
