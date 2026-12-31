# StudyBridge 3.0.0 架构与验收

这次拆分以 AWS 正式站激活的 `ff972be` 为应用基线，保留主分支到 `410947d` 的支付发布流程修正。工作区、服务端和数据层仍随同一个应用发布，沿用原来的接口、账号、会话、文件目录、存储格式和任务记录。未新增运行依赖或数据迁移。3.0.0 同时更新侧栏与设置中的 AI 额度布局，保留原有额度计算与账单规则。

## 修改功能时从哪里开始

| 入口 | 拆分前后行数 | 保留职责 | 业务代码 |
| --- | ---: | --- | --- |
| [public/app.js](../public/app.js) | 5,630 → 737 | 应用状态、请求、切页和动作分派 | [导航与渲染](../public/core)、[学习](../public/study)、[日程](../public/schedule)、[账号](../public/account)、[管理](../public/admin)、[工具](../public/tools)、[邮箱](../public/mailbox)、[社区](../public/community)、[同学](../public/classmates) |
| [server.js](../server.js) | 2,795 → 559 | 配置、依赖组装、请求入口、后台任务启停与排空 | [HTTP](../lib/http)、[路由](../lib/routes)、[服务](../lib/services)、[外部调用](../lib/integrations)、[自动备份](../lib/workers/backups.js) |
| [lib/database.js](../lib/database.js) | 1,782 → 88 | 单个存储实例、资料读写兼容接口、方法装配 | [领域数据访问](../lib/repositories)、[本地存储](../lib/local-store.js)、[云端存储](../lib/aws-dynamodb.js) |

行数统计只计算入口文件。业务逻辑移入独立模块，完整职责与故障用例见[回归目录](module-map.md)。

### 登录与分派

- 普通密码登录成功后，[登录页](../public/login-entry.js)在当前标签页暂存预期账号 ID 和时间，跳转时只带确认标记。[工作区](../public/core/boot.js)取出并删除暂存值与标记，通过一次不缓存的 `/api/me?view=workspace` 同时核实 Cookie 和账号。身份与权限只取服务端响应。标记存在但暂存值缺失、达到两分钟或账号不符时拒绝进入。标签页存储不可用时保留原有的两次检查。详见[会话确认](../public/login-session.js)。
- [接口分派](../lib/routes/dispatch.js)按路径选择处理器。团队、发布队列和同学头像路径保留原有先后顺序，仅当首个处理器明确返回 `NEXT` 时才检查第二个处理器。未匹配的请求统一返回 404。新增接口时同步核对前缀、方法、大小写和未授权响应。

### 一次学习提问的路径

1. [聊天动作](../public/study/chat-actions.js) 接收发送操作。[历史模块](../public/study/history.js) 判断当前会话能否提交，[发送模块](../public/study/send.js) 准备附件、提交问题并读取响应。回执由[回复模块](../public/study/replies.js) 按会话和任务身份合并。离开会话、重试或切换账号时必须保留原有归属检查。
2. 主服务保留准入、请求跟踪、用量统计和停止排空顺序。[课程路由](../lib/routes/courses.js) 把请求交给[课程接口](../lib/course-api.js) 校验身份及归属，再进入[学习写入](../lib/study-chat-writes.js)。课程接口不再依次尝试其他业务路由。响应结束、重定向、流式输出或拒绝访问后都不能再次处理。
3. [会话](../lib/repositories/conversations.js)和[附件](../lib/repositories/attachments.js)共用数据库实例。任务、消息、资料的联合提交仍由[聊天写入](../lib/chat-write-store.js)和[资料提交](../lib/material-commit.js)负责。不得为每个数据模块单独创建写入队列。

### 新增模块的约定

- 在 [index.html](../public/index.html) 的 core/modules.js 和 app.js 之间注册工作区工厂，在入口装配一次。现有静态服务按顺序合并脚本并按内容生成缓存键。窗口对象上只登记新模块的工厂，用户数据留在应用实例中。
- 工厂参数列出用到的依赖。页面状态放在 state，跨页面请求和代次放在 runtime，仅一个模块使用的状态留在模块内部。通过 features 调用其他模块公开的方法，避免在初始化时调用尚未装配的模块。各模块通过 onAction 或 onActions 注册按钮。统一入口处理禁用、错误和登录状态，优先匹配具体动作，再匹配动作前缀。
- [shared](../shared) 提供五组服务端共享规则入口。23 个实现继续由浏览器按已有路径使用，服务端只在读取具体规则时加载对应源码和依赖。保留旧地址和历史静态文件，后续删除前要核对外链、缓存客户端和历史版本访问。
- 数据库方法通过 this 使用同一存储。保留原型方法的参数、可枚举性及既有扩展顺序。新增方法不得覆盖已有方法。账号唯一性、文件编号、成绩版本、任务回执和付款记录沿用现有原子写入规则。

## 可复现的验收

在不含环境配置、生产数据或私测数据的独立检出中使用 Node 22 和锁定依赖。模块装配、共享规则、路由和数据库测试包含在完整回归中。

```sh
npm run check
npm test
python3 -B -m unittest discover -s tests -p test_release_policy.py
python3 -B -m unittest discover -s tests -p test_review_archive.py
bash -n scripts/deploy-release.sh
npm audit --omit=dev --audit-level=high
```

跨版本测试将候选和对照版本分别检出到同一个临时工作目录下的两个子目录，两个版本都安装锁定依赖。从候选目录执行，BASELINE 依次取正式版、上一轮重构版和本轮后端恢复候选的绝对路径。测试仅使用临时构造的数据。未指定环境变量时只验证同版本重开。

```sh
STUDY_ROLLBACK_ROOT="$BASELINE" STUDYBRIDGE_TEST_BASELINE="$BASELINE" \
  node --test tests/database-roundtrip.test.js tests/study-job-partial-resume.test.js \
  tests/study-upload-rollback.test.js tests/restore-stopped-state.test.js
```

旧版写入账号、课程、附件和成绩，新版更新资料、消息、成绩版本和附件编号，再用旧版检查数据、冲突和账号隔离。另验部分任务续跑、上传回退和停写状态还原。浏览器用临时账号覆盖学习区、日程、切换账号、协作、管理端和成绩恢复，命令示例为 `node tests/browser/study-drafts.cjs webkit`，登录场景另运行 `node tests/browser/login-session.cjs chromium` 和 `node tests/browser/login-session.cjs webkit`，需提供对应 Playwright 环境。

## 发布与回退边界

跨架构切换使用[受限的版本配对和恢复演练](architecture-recovery.md)。正式版 `ff972be` 与指定候选需要验证完整代码清单及祖先关系。回退前必须对照增量记录和最新停写快照，在隔离目录还原并核实文件。`a537563` 只覆盖上一轮前端变化，无法替代正式版回退。

3.0.0 使用 2.0.0 的线上提交与最终发布提交配对。发布计划、版本号或任一代码变动均需重新验证。B 站需独立核对其实际运行版本、配置与数据。
