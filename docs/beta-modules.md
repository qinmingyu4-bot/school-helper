# 内测版模块与回退验证

本轮从内测部署提交 [39a326e](https://github.com/qinmingyu4-bot/school-helper/actions/runs/49299414267/job/151689404934) 拆出浏览器模块、服务端路由和存储方法。仍使用同一个 Node 进程与同一份内测存储。没有数据迁移步骤。内测包的版本标签沿用 1.24.1，验收时用 Git 提交号定位候选版本。

## 代码入口

| 入口 | 负责的工作 | 修改功能时先看 |
| --- | --- | --- |
| [public/app.js](../public/app.js) | 实例初始化、共享状态、页面切换、操作分派 | [学习资料](../public/study/materials.js)、[会话](../public/study/history.js)、[今日清单](../public/schedule/daily.js)、[工作台](../public/admin/dashboard.js) |
| [server.js](../server.js) | 配置、实例组装、准入顺序、HTTP 监听与任务启停 | [HTTP](../lib/http)、[路由](../lib/routes)、[服务](../lib/services)、[外部调用](../lib/integrations)、[自动备份](../lib/workers/backups.js) |
| [lib/database.js](../lib/database.js) | 初始化存储、装配方法、兼容现有扩展 | [账号](../lib/stores/identity.js)、[课程](../lib/stores/courses.js)、[资料与文件编号](../lib/stores/materials.js)、[会话](../lib/stores/conversations.js) |

### 前端

在 [index.html](../public/index.html) 的 core/modules.js 与 app.js 之间加载功能工厂，在 app.js 里初始化一次。沿用静态资源服务按顺序合并、按内容生成缓存键的逻辑。窗口对象只注册工厂。用户状态保留在应用闭包里。

- 用工厂参数声明要用的共享服务。页面数据使用 state，跨页面请求、草稿状态和请求代次保留在 runtime 或所属模块。
- 在操作模块里用 onAction 注册名称。共用操作可以登记多个名称。daily-*、creative-* 和 mailbox-* 按前缀接收子操作。统一入口继续处理按钮禁用、登录状态与异常提示。
- 只通过 features 调用已经初始化的模块。互相引用的回调等初始化结束后再执行。通过 [模块测试](../tests/module-boundaries.test.js) 核对入口和注册名。

### 服务端

保持主站入口、内测准入、用量统计、异常处理的顺序。按业务向路由工厂传入实例，路由只在完全不匹配时返回 [NEXT](../lib/routes/next.js)。返回 undefined、重定向或流式输出均表示已经处理，不能再尝试其他路由。学习请求先通过课程路由的用户与课程校验，再进入 study.js。

### 存储层

所有存储方法通过 this 使用同一数据库实例。不得在业务模块各自创建 LocalStore 或第二条写入队列。微信索引和账号、文件编号和计数器、会话和消息等关联更新保持原有写入边界。原有扩展的装配次序不变。

## 复测

使用 Node 22 和没有线上配置的独立检出。在当前目录及基线目录安装锁定依赖。执行以下命令时，BASELINE 是开发者自行准备的干净内测基线检出路径。测试仅向新建的临时目录写入模拟数据。

```sh
npm run check
npm test
STUDYBRIDGE_TEST_BASELINE="$BASELINE" node --test tests/database-roundtrip.test.js
node --test tests/backup-*.test.js tests/beta-checkpoint.test.js tests/verify-beta-restore.test.js
```

跨版本测试由旧代码创建账号、课程、附件和成绩，新代码并发写入绑定信息、消息、新成绩与附件编号，再由旧代码重新打开。核对新写入、旧字段、成绩冲突、重复绑定和账号隔离。未指定基线目录时仅验证同版本重开。快照恢复演练单独运行。

浏览器重点检查学习历史、附件引用、草稿、语音、今日清单、协管额度、Office 协作和课堂笔记。完整的文档转换需要独立转换服务。测试可通过 STUDYBRIDGE_NOTE_CONVERTER_SOCKET 指向专用的测试套接字。

## 发布前复核

1. 重新核对内测分支、AWS 当前指针、运行目录及 .release-commit。若基准前移，合入新变化并重新验证。核对内测功能清单和独有的示例课初始化逻辑。
2. 获得发布授权后按[内测流程](private-beta.md)验证激活前检查点、附件目录、配置和恢复结果。若身份、历史、文件编号或归属关系有未解释差异，停止切换。
3. 切换程序后复查内测准入、健康状态和登录后的读写。程序回退保留当前有效数据和会话配置，确保同一份 beta.json 只有一个写进程。数据异常时先停止写入，保存现场，在隔离目录验证恢复和新增数据对账，禁止直接覆盖线上新写入。
