# StudyBridge 私人测试版

主站 Admin 和 Co-admin 打开固定入口 `https://studybridge.ink/testing_server` 即可进入工作区。已登录时直接进入，未登录时先在正式站使用原有密码或 Google 登录，再自动回到测试服。首次访问自动建立独立的测试资料，已有资料按邮箱接续。

两个站点各自保存会话。主站发放一分钟内有效、绑定发起浏览器的一次性登录码，测试服在服务器之间兑换时再次检查主站身份。角色降级后，后续工作区和 API 请求都会重新检查资格。

## 本机验收

使用 Node 22，在测试分支运行 `npm ci` 和 `npm run start:beta`，打开 <http://127.0.0.1:4361/beta>。要验收从主站跳转的流程，同时运行 `LANDING_PREVIEW_PORT=4360 npm run preview:landing`，打开 <http://localhost:4360/testing_server>。默认的本机所有者邮箱是 `owner@example.test`。未配置 SMTP 时，验证码邮件保存在本机的 `.data/private-beta/latest-email.txt`，每次发信都会更新。工作区的注册验证码也通过同一方式交付。

在主站「开发者端 → 用户管理」选择普通用户、Plus 用户、Pro 用户或 Co-admin，点击「保存身份」。只有管理员能调整身份，管理员账号受保护。管理员和 Co-admin 的每周 AI 用量和上传总空间不限额，单次限制保持不变。已付费的有效权益按现有到期规则计算。

测试站在发送和验证验证码、处理已登录浏览器请求时查询主站身份。降为普通、Plus 或 Pro 后，后续请求即被拦截；重新升为 Co-admin 需要重新验证。旧版邮箱名单失效。启动时核对主站角色，首次验证访问时同步身份。新账号在邮箱注册或首次 Google 登录时即使用主站身份。Co-admin 在主站发放 Plus 名额。按已注册邮箱或区分大小写的 SB ID 赠送 Plus，与历史邀请码渠道共用名额，默认每人每月 3 个，主站管理员可按账号设为 0 至 30 个，按北京时间自然月重置。测试站的会员赠送入口链接到主站，赠送记录和名额在主站管理。AI 额度按主站身份计算。课程、账号凭据和测试记录分别存储。主站身份服务不可用时暂停内测访问。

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

3. 在主站和测试站设置同一个至少 32 字符的随机 `BETA_ROLE_KEY`（可用 `openssl rand -hex 32` 生成），并发布主站的只读身份查询接口。测试站获取当前准入凭据、角色和会员等级。以独立服务账号运行 `node scripts/start-private-beta.js`。为测试域名配置 DNS 和 HTTPS，将该虚拟主机的全部路径代理到 `127.0.0.1:4361`，转发原始 Host 和 HTTPS 协议信息，关闭代理缓存，保持流式响应可用。测试版只监听回环地址，HTTPS 配置要求提供 SMTP 和所有者邮箱。
4. 先直接验证测试域名，再按正式版发布流程上线主站固定入口。用新浏览器打开 `https://studybridge.ink/testing_server`，验证管理员直接进入、普通用户升级为 Co-admin 后进入、降级后已有会话被拦截。需要测试 AI、Google 登录、邮箱同步或推送时，在测试版配置中提供专用凭据及测试域名回调。支付服务的服务器回调也受入口保护，此版本未开放外部 webhook。
5. 保持单个测试版进程写入数据目录。持久保存整个 `BETA_DATA_DIR`（包括会话密钥），守护进程重启、更新代码后可继续使用原有名单和数据。

AWS 使用 `aws/studybridge-beta.service` 运行测试版。配置文件放在 `/etc/studybridge-beta/config`，仅服务账号可读；应用目录为 `/opt/studybridge-beta/current`，测试数据放在 `/var/lib/studybridge-beta`。更新时将通过检查的提交解包到独立版本目录，安装锁定依赖，切换 current 并重启服务。域名使用 `aws/studybridge-beta.nginx` 和单独的域名证书。

## 测试通过后发布

新功能先在测试分支开发和验收。更新已部署的测试站时，检出通过检查的测试提交、安装依赖并重启测试版服务。记录验收的提交和范围。获得所有者发布授权后，从最新 `main` 整理已验收的变更，依照项目版本规则同步版本和 release-plan，检查最终候选提交，再推送到 `main` 触发现有 AWS 流程。发布内容为代码和所需配置，测试库独立保留。

## 开发者端待发布清单

开发者和 Co-admin 均可查看并刷新「待发布更新」。Co-admin 的入口位于「Co-admin 工作台」。清单按稳定的功能 ID 核对两套部署，显示功能、改动摘要、首次上测试服日期和等待天数。日期按上海时区计算。重新核对会重新读取当前部署，比较失败时显示来源不可用。

Co-admin 和开发者可逐条勾选或取消「已验收」。正式服和测试服共用正式服的验收记录。打开工作台、切回页面或点击「重新核对」即可读取最新状态。工作台保持可见时每 30 秒自动核对。升级后首次打开测试服工作台会导入仍待发布且版本一致的历史勾选，保留正式服已明确取消的标记。清单条目的来源提交或说明更新后需重新验收。验收与部署为独立操作。

Co-admin 和开发者可隐藏暂缓处理的条目，并从「已隐藏」恢复。隐藏状态跟随功能 ID，翻看或恢复条目会保留现有验收标记。正式服支持隐藏前，测试服将隐藏状态保存在自己的数据中。升级后，打开测试服工作台会导入仍待发布的隐藏条目，同时保留正式服已明确恢复的条目。

每项可验收的更新在首次部署测试服时登记到 `releases/beta-updates.json`。填写固定 ID、中英文标题、模块和摘要、实际首次测试日期，以及已知的来源提交。同一项后续修复保留原日期。选择性发布时仅随对应功能携带该条目，保留已发布条目和 ID；撤回功能时同步撤回该条目。仅提交分支、排期或发布失败都不算上线。

内测服务读取当前运行包的清单，再读取主站实际提供的发布记录。旧正式版通过已核实的应用文件指纹识别。正式服开发者端从同机 `/opt/studybridge-beta/current/releases/beta-updates.json` 读取已激活内测包的清单；不同部署目录可设置 `BETA_RELEASE_CATALOG_FILE` 指向当前测试包清单的只读路径。清单仅包含发布元数据。
