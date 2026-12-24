# StudyBridge 公开状态站

独立进程仅检查正式服。无需 StudyBridge 账号、API 密钥或业务数据库。监测与反馈不经过 B 服，也不会改动主站。页面支持简体中文、英文和深浅色模式。

## 本机运行

在项目根目录使用 Node 22.13+（建议 Node 24）。

```sh
node --test tests/public-status.test.js
node status/server.js
```

打开 <http://127.0.0.1:4396/>。首次启动要等第一轮检查结束。刷新页面只读取缓存，不会向主站额外发请求。默认由一个进程同时提供网页和采样。如需重启网页而不中断采集，可分别运行 `node status/monitor.js` 与 `STATUS_WEB_ONLY=1 node status/server.js`。同一数据目录只运行一个采样器。

## 公开部署

使用独立于主站的主机和持久化本地磁盘，让主站停机期间也能查看记录和提交反馈。仅需复制本目录及根目录的 `public/typography.css`、`public/brand/{book-bridge-monochrome,icon-monochrome}.svg`、`public/fonts/`（含字体许可），保留相对路径。使用专用低权限用户运行，配置进程守护、磁盘告警和独立的状态站可用性检查。

- `STATUS_DATA_DIR` 默认为项目根目录下的 `.data/status`。线上设置为发布目录以外的私有绝对路径，目录权限 0700。数据库使用 SQLite WAL。迁移时停掉写入进程或使用 SQLite 的一致性备份，切勿将数据库或日志加入版本库或公开目录。
- `STATUS_PORT` 默认 4396，始终监听 IPv4 回环。通过独立的 HTTPS 域名反向代理至该端口，设置 `STATUS_ORIGIN` 为用户实际访问的完整源（无末尾斜杠）。仅使用同机可信代理并保证代理覆盖 X-Real-IP 时开启 `STATUS_PROXY=1`。限制请求体和速率，关闭请求体日志。公开接口不支持跨域读取。
- 上线后核对 `/api/status?range=live` 的 last 持续更新、首页曲线和匿名反馈。线上历史从该监测点开始。不要将开发机测试样本混入正式监测记录。

## 数据口径

每 30 秒并行请求正式站首页、登录页及 `/api/health`。前两项检查响应状态和页面标题，不执行登录。接口项检查健康接口是否按预期响应。若该接口因某个组件异常返回规范的 503，单独标记该组件。存储、学习任务、邮件同步和日程提醒来自[健康检查](../docs/health-monitoring.md)，无法读取、启动中或禁用显示未知。页面不会展示原始健康数据。

单点完整响应时间含网络耗时。达到 2 秒标慢，8 秒超时、连接失败或响应不符合要求记为不可用。无法验证个人网络、AI 回答耗时、端到端登录或推送送达。监测点断网也可能触发异常，排障时应交叉核对。可用率以正常和缓慢次数除以有效检测次数。历史条按最严重状态显示，响应图取区间内有用时数据的算术平均值。UTC+8 对齐最近 60 个半分钟、48 个半小时、56 个三小时、60 个半日或 90 个自然日，包含当前未结束的区间。

停止采样超过 60 秒后显示状态未知。无采样不计入可用率。连续异常合并，恢复时间以首次后续检查为准。监测缺口会结束之前的记录并注明后续未知。保留 91 天原始采样，公开最近 90 天内最多 200 条异常和 100 个维护窗口。

## 运营

在同一机器使用相同的 STATUS_DATA_DIR 运行。维护计划仅供公告，不改变实测可用率。使用带时区的 ISO 时间和可公开的中英文文字。以下为示例。

```sh
node status/manage.js schedule 2027-01-20T03:00:00+08:00 2027-01-20T03:15:00+08:00 '存储维护，期间文件访问可能受影响。' 'Storage maintenance may affect file access.'
node status/manage.js windows
node status/manage.js cancel WINDOW_ID
```

反馈独立保存在本机私有收件箱，未接入主站工单或邮件。仅在受控终端查看。报告包含随机编号、时间、服务、分类、用户描述和可选邮箱。用进程随机密钥生成的来源摘要用于每小时限流，数据库不记录来源 IP。单来源每小时 5 条，全站每小时 200 条。处理后用完整编号标记完成，正常采样时自动清理超过 90 天的记录。

```sh
node status/manage.js reports
node status/manage.js done REPORT_ID
```

## 当前 AWS 安装

域名为 https://status.studybridge.ink/ 。主站和 B 站只提供页脚入口。当前状态站与主站同机，主应用重启不影响状态进程，主机或 Nginx 整体故障会同时影响两站。同机响应时间不代表远程用户的网络延迟。后续可按上文迁移到独立主机。

- 运行目录为 `/opt/studybridge-status/current`，独立系统账号为 `studybridge-status`。使用 `deploy/studybridge-status.service` 启动并设置开机自启。服务只监听本机，SQLite 和私有反馈位于 `/var/lib/studybridge-status`。主站发布不会覆盖该目录，也不会自动更新状态服务。
- 在 Nginx 中先加载 `deploy/http.conf`。解析生效后用现有 StudyBridge Certbot 的 webroot `/var/www/studybridge-acme` 签发独立证书，再将 `deploy/https.conf` 接在 HTTP 配置后面，检查配置并平滑重载。续签由 `studybridge-certbot.timer` 处理。保留其他站点配置。
- 更新时只复制本页列出的静态资源、状态站程序与部署文件至新的只读发布目录，切换 current 并重启 studybridge-status。检查两次采样、HTTPS、反馈来源校验与主站入口。回滚时还原旧链接和对应配置，保留数据库。
- 在运行目录下使用 `sudo -u studybridge-status env STATUS_DATA_DIR=/var/lib/studybridge-status /usr/bin/node status/manage.js reports` 查看私有反馈。其他运营命令也应以同一用户和数据目录执行。
