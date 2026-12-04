# StudyBridge 私人测试版

首个上线版本与正式版 1.24.0 使用同一份应用代码。测试者先在 `/beta` 用主站管理员或 Co-admin 账号的邮箱接收一次性验证码，再以同一邮箱登录或注册独立的测试版账号。测试版账号、课程、会话、上传内容和备份单独保存。

公开部署后的固定入口为 `https://studybridge.ink/testing_server`。主站将浏览器转到 `https://beta.studybridge.ink/beta`，由测试站检查邮箱权限。入口同时支持末尾带斜杠的链接。

## 本机验收

使用 Node 22，在测试分支运行 `npm ci` 和 `npm run start:beta`，打开 <http://127.0.0.1:4361/beta>。要验收从主站跳转的流程，同时运行 `LANDING_PREVIEW_PORT=4360 npm run preview:landing`，打开 <http://localhost:4360/testing_server>。默认的本机所有者邮箱是 `owner@example.test`。未配置 SMTP 时，验证码邮件保存在本机的 `.data/private-beta/latest-email.txt`，每次发信都会更新。工作区的注册验证码也通过同一方式交付。

在主站「开发者端 → 用户」选择普通用户、Plus 用户或 Co-admin，点击「保存身份」。只有管理员能调整身份，管理员账号受保护。Co-admin 同时获得 Plus 基础会员。已付费的有效权益按现有到期规则计算。

测试站在发送和验证验证码、处理已登录浏览器请求时查询主站身份。降为普通或 Plus 后，后续请求即被拦截；重新升为 Co-admin 需要重新验证。旧版邮箱名单失效。课程、账号凭据和测试记录仍分别存储。主站身份服务不可用时暂停内测访问。

只启动本机测试站时，回环预览使用测试库里的角色和配置的本机管理员邮箱。要联调两套服务，在测试站配置中指定本机主站的 `BETA_ROLE_ORIGIN`（例如 `http://127.0.0.1:4370`），并给两套服务配置相同的专用 `BETA_ROLE_KEY`。

## 部署独立的 HTTPS 测试站

1. 使用单独的检出目录、服务进程以及持久数据目录，检出经测试的 `codex/private-beta` 提交，安装锁文件指定的依赖。
2. 在测试版目录创建权限为 600 的 `.env.beta`。也可让服务通过 `BETA_CONFIG_FILE` 指定配置文件的绝对路径。以下示例中的地址和邮箱须替换为实际值。

   ```dotenv
   APP_BASE_URL=https://beta.studybridge.ink
   BETA_ROLE_ORIGIN=https://studybridge.ink
   BETA_ROLE_KEY=...
   BETA_OWNER_EMAIL=owner@example.org
   BETA_DATA_DIR=/var/lib/studybridge-beta
   PORT=4361
   SMTP_HOST=smtp.example.org
   SMTP_PORT=587
   SMTP_USER=beta@example.org
   SMTP_PASS=...
   MAIL_FROM=beta@example.org
   ```

3. 在主站和测试站设置同一个至少 32 字符的随机 `BETA_ROLE_KEY`（可用 `openssl rand -hex 32` 生成），并发布主站的只读身份查询接口。测试站只获取当前准入凭据。以独立服务账号运行 `node scripts/start-private-beta.js`。为测试域名配置 DNS 和 HTTPS，将该虚拟主机的全部路径代理到 `127.0.0.1:4361`，转发原始 Host 和 HTTPS 协议信息，关闭代理缓存，保持流式响应可用。测试版只监听回环地址，HTTPS 配置要求提供 SMTP 和所有者邮箱。
4. 先直接验证测试域名，再按正式版发布流程上线主站固定入口。用新浏览器打开 `https://studybridge.ink/testing_server`，验证管理员收信、普通用户升级为 Co-admin 后进入、降级后已有会话被拦截。AI 和 Google 登录按下节配置。邮箱同步和推送需要各自的测试配置。支付服务的服务器回调也受入口保护，此版本未开放外部 webhook。
5. 保持单个测试版进程写入数据目录。持久保存整个 `BETA_DATA_DIR`（包括会话密钥），守护进程重启、更新代码后可继续使用原有名单和数据。

AWS 使用 `aws/studybridge-beta.service` 运行测试版。配置文件放在 `/etc/studybridge-beta/config`，仅服务账号可读；应用目录为 `/opt/studybridge-beta/current`，测试数据放在 `/var/lib/studybridge-beta`。更新时将通过检查的提交解包到独立版本目录，安装锁定依赖，切换 current 并重启服务。域名使用 `aws/studybridge-beta.nginx` 和单独的域名证书。

## AWS 内测的 AI 和 Google 登录

为便于小范围测试，内测服复用正式版的 OpenAI 项目和 Google 网页登录客户端。模型请求计入同一 OpenAI 项目。测试账号、课程、应用会话和用量记录保存在测试服。

- 在 AWS 的内测配置文件中设置模型调用密钥和正式版使用的模型选项。轮换模型密钥时同步更新两套服务。OpenAI 组织费用管理密钥只保存在正式版。
- 在 Google 登录客户端的「已获授权的重定向 URI」中保留正式站地址，并登记 `https://beta.studybridge.ink/api/auth/google/callback`。在内测配置中设置相应的 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` 和该地址作为 `GOOGLE_REDIRECT_URI`。轮换客户端密钥时同步更新两套服务。
- 配置更新后重启 `studybridge-beta`。从固定入口验证邮箱，再用同一邮箱选择「使用 Google 登录」。登录仅申请身份、邮箱和基本资料权限。Gmail 同步、浏览器推送和支付有各自的配置。

## 测试通过后发布

新功能先在测试分支开发和验收。更新已部署的测试站时，检出通过检查的测试提交、安装依赖并重启测试版服务。记录验收的提交和范围。获得所有者发布授权后，从最新 `main` 整理已验收的变更，依照项目版本规则同步版本和 release-plan，检查最终候选提交，再推送到 `main` 触发现有 AWS 流程。发布内容为代码和所需配置，测试库独立保留。
