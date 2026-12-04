# StudyBridge 私人测试版

测试版从正式版 1.23.3（cb8ce02）建立，运行同一个应用。测试者先在 `/beta` 用获准邮箱接收一次性验证码，再登录或注册自己的测试版 StudyBridge 账号。测试版账号、课程、会话、上传内容和备份单独保存。

公开部署后的固定入口为 `https://studybridge.ink/testing_server`。主站将浏览器转到 `https://beta.studybridge.ink/beta`，由测试站检查邮箱权限。入口同时支持末尾带斜杠的链接。

## 本机验收

使用 Node 22，在测试分支运行 `npm ci` 和 `npm run start:beta`，打开 <http://127.0.0.1:4361/beta>。要验收从主站跳转的流程，同时运行 `LANDING_PREVIEW_PORT=4360 npm run preview:landing`，打开 <http://localhost:4360/testing_server>。默认的本机所有者邮箱是 `owner@example.test`。未配置 SMTP 时，验证码邮件保存在本机的 `.data/private-beta/latest-email.txt`，每次发信都会更新。工作区的注册验证码也通过同一方式交付。

所有者通过邮箱验证后会进入 `/beta/access`。填写测试者的邮箱并点击「授予访问权限」，然后把测试版入口发给对方。对方自行验证邮箱。点击「撤销」后，该邮箱的现有访问凭据在下一次请求时失效。再次授权时需重新验证。授权持续到撤销，浏览器访问凭据有效期为 14 天。工作区的账号角色与准入名单分开管理。

## 部署独立的 HTTPS 测试站

1. 使用单独的检出目录、服务进程以及持久数据目录，检出经测试的 `codex/private-beta` 提交，安装锁文件指定的依赖。
2. 在测试版目录创建权限为 600 的 `.env.beta`。也可让服务通过 `BETA_CONFIG_FILE` 指定配置文件的绝对路径。以下示例中的地址和邮箱须替换为实际值。

   ```dotenv
   APP_BASE_URL=https://beta.studybridge.ink
   BETA_OWNER_EMAIL=owner@example.org
   BETA_DATA_DIR=/var/lib/studybridge-beta
   PORT=4361
   SMTP_HOST=smtp.example.org
   SMTP_PORT=587
   SMTP_USER=beta@example.org
   SMTP_PASS=...
   MAIL_FROM=beta@example.org
   ```

3. 以独立服务账号运行 `node scripts/start-private-beta.js`。为测试域名配置 DNS 和 HTTPS，将该虚拟主机的全部路径代理到 `127.0.0.1:4361`，转发原始 Host 和 HTTPS 协议信息，关闭代理缓存，保持流式响应可用。测试版只监听回环地址，HTTPS 配置要求提供 SMTP 和所有者邮箱。
4. 先直接验证测试域名，再按正式版发布流程上线主站固定入口。用新浏览器打开 `https://studybridge.ink/testing_server`，验证所有者收信、授权、工作区登录和撤销。需要测试 AI、Google 登录、邮箱同步或推送时，在测试版配置中提供专用凭据及测试域名回调。支付服务的服务器回调也受入口保护，此版本未开放外部 webhook。
5. 保持单个测试版进程写入数据目录。持久保存整个 `BETA_DATA_DIR`（包括会话密钥），守护进程重启、更新代码后可继续使用原有名单和数据。

## 测试通过后发布

新功能先在测试分支开发和验收。更新已部署的测试站时，检出通过检查的测试提交、安装依赖并重启测试版服务。记录验收的提交和范围。获得所有者发布授权后，从最新 `main` 整理已验收的变更，依照项目版本规则同步版本和 release-plan，检查最终候选提交，再推送到 `main` 触发现有 AWS 流程。发布内容为代码和所需配置，测试库独立保留。
