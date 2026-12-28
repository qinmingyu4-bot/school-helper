# StudyBridge 现有 API 对照清单

第 21 步的核对对象是 [server.js 中的 routeApi](https://github.com/qinmingyu4-bot/school-helper/blob/faaa6040e6acfd69f595cbe0c2a3b227b6ab0d8a/server.js#L2324-L4476)。下列行号固定指向该提交。当前步骤不移动路由，不改变接口、权限、数据库或外部服务。

## 如何使用

- 共 192 条方法与路径记录。按客户端可调用的路径列出，按方法区分，部分有限枚举如头像和封面分别列出。ANY 代表分派未限定方法，不表示建议使用任意方法。动态编号以 `:id` 等形式表示。未把查询参数组合、额外尾段和意外别名算作新接口。
- 这是源码核对结果和重点 HTTP 样例的组合。表格不代表逐条端到端测试。请求栏注明主要字段，响应栏注明旧端所需字段或服务端实际返回值。错误栏列举代表性结果，前置校验、上游故障和共享失败分支也可能先返回。找不到处理分支时末尾返回 404 和 `API route not found.`。普通错误一般为 `{ error }`，上传空间限制还可能含 code 和 storage。涉及流式响应时须核对结束事件。
- 第 22 步开始前按本表选出具体路径和相应的代码、测试、旧调用方。相同测试数据先过原处理，再过候选处理，比较状态码、关键字段、错误、顺序、写入次数和账号边界。结果不清楚的路径暂缓迁移。
- 不能用 GET 判断不会写入。课程列表在测试站可能补示例课，文件库可能补编号，社区可能补索引，读取队列可能导入旧标记，读取创作或 AI 用量可能修复中断任务。需要分别核对正式、私测、空库与旧数据。对照测试只用隔离副本或合成账号。

## 本轮接口复核

第 55 轮在既有 GET /api/courses/:id/messages 上加可选 transcript=1。沿用账号、课程和会话权限，最多 80 条一页。返回 transcript 范围、pageBefore、nextBefore 及可见文字和附件名，禁用缓存。关闭历史分页时该模式返回 409。旧请求保持原样，旧接口未回应新范围字段时前端拒绝导出。

后续 34 步把 15 条社区路径交给 lib/community-api.js。保留旧学校字段，内部使用带前缀的频道键，避免学校 All 与总频道互通。回复和通知错误编码返回 400。显式跨站的反馈等受保护命令即使缺少 Origin 也拒绝，保留无这两项请求头的旧端校验。已保存的反馈可重放，受限请求不再读诊断日志。

表中行号是拆分前的定位依据。登录与验证由 lib/auth-api.js 接手，管理账号由 lib/admin-accounts-api.js 接手，重置申请共用 lib/manual-password-reset.js，创作请求交 lib/creative-api.js。会话到期值缺失、无效或已过期时要求重新登录。下方保留路径和历史样例，当前合成请求与真实验收分别记在[同一进度表](step32-review.md#32c--逐步审查)。

## 已执行的样例

运行 `node --test tests/api-compatibility.test.js`。测试复用本机回环服务和临时数据库，设置独立账号、会话和临时密码。子进程禁止外连。没有真实扣款、真实 AI 请求、外发邮件或向用户推送。以下请求仅在隔离账号上执行。

| 场景 | 断言 | 相关旧端 |
| --- | --- | --- |
| 正常登录 | 普通、Plus、Pro、协管和开发者的登录与工作区返回相同 id、role、membershipTier、profile.sbId、preferences，保留额度字段，不返回密码摘要 | 工作区初始化、用量和权限菜单 |
| 空数据 | 空 courses、messages、jobs 仍为数组，取消不存在的任务返回 404，不新建任务 | 课程选择、聊天历史与进度卡 |
| 过期和未登录 | 首个过期请求和无会话写课程均为 401，账户和成绩入口保留各自错误文案，登录后仍无课程 | 登录恢复、成绩规划 |
| 无权限 | 普通及两种会员不能访问管理概览或邀请码。协管只进入授权工作台，管理员可读取总览 | 管理入口读 actorId、quota、csrfToken 或 users、creator、membershipCsrfToken |
| 异常输入 | 空白课程名返回 400，未改变列表。发放名额时的无效编号、账号变化、角色限制和缺少校验值分别检查，拒绝后账本不变 | 建课、协管和会员 |
| 并发和重放 | 两个相同请求产生相同邀请码 ID，并发只扣一个名额。用同一编号更换操作返回 409，目标账号身份不变 | 协管重试读取 invite.id、changed 和 quota.remaining |
| 部分完成 | 20 条日程先保存 12 条。错误批次不产生半条写入。带 2 条重叠记录补入时只新增 8 条，整批再试新增 0 条。原编号保留，其他账号不可见 | 日程读取 saved、duplicates、items、docId |

其余已有回归可从 `tests/regression-*.test.js`、`tests/*-http.test.js`、`tests/server.test.js`、`tests/office-routes.test.js` 开始。支付通道和 AI 服务仅覆盖现有夹具约定，不替代真实商户沙盒或模型质量验收。

## 单独跟进的旧行为

**第 22 步。** 课程目录 GET 的查询位于 `lib/course-directory.js`。仅首个 archived 为小写 true 才取归档，原数据顺序内示例课靠后。私测活动列表的首次初始化独立于查询，POST 仍由原路由处理。

**21-F2 后续修正。** 两套会员字段都拒绝修改其他开发者。旧字段仅保留开发者本人普通和 Plus 之间的调整，现行字段连本人也不能改。协管的会员与角色继续分开，混合字段仍优先按现行身份规则检查。

**21-F1 后续修正。** 下方保留最初清单。注册新密码现同重置和设置，允许长度 8–128，超长返回 400 且不核销验证码。登录与当前密码验证保留历史范围，超过 1,024 的老账号仍走邮箱验证重置。

1. **21-F1，认证模块。** 注册和登录的密码长度校验不一致。注册服务校验下限，登录校验另有上限，重置与改密另有范围。极长密码可能注册后不能再次登录。单独确认注册、登录、找回和改密的兼容范围，保留既有账号登录与恢复能力。覆盖边界值、错误提示、被拒时不产生账户和正常用户登录。未改变密码规则。
2. **21-F2，账号管理模块。** 新旧会员更新字段分别使用不同的管理员保护条件。两条路径仍要求开发者登录。旧路径只涉及会员等级，不能据此推断普通账号可提权。先列出旧调用方和预期保护范围，复测管理者、普通账号、协管的允许与拒绝结果、并发冲突和拒绝后零写入。当前暂停相关路径迁移。
3. **迁移前另核对。** 旧学校社区调用方、非标准尾段、重置申请完成与密码修改的分步写入、文档正文变更后的原件关联都要逐项确认。普通聊天没有覆盖所有模式的通用重放承诺，日程与邀请码测试结果不能外推到聊天或支付。

## 成绩、额度、帮助、支付、Office、创作与发布（41）

| 入口行号 | 方法与路径 | 身份与限制 | 请求字段 | 成功码与返回字段 | 错误码与示例 | 写入与副作用 |
| --- | --- | --- | --- | --- | --- | --- |
| 2332 | `GET /api/grade-planner` | 登录本人，排除样例课程、日程及通用聊天 | 无 | 200，旧端取 userId、csrfToken、courses 中的 id、name、term、version、categories 等，另返 configured、syllabusConfigured、provider | 401 登录已过期 | 读取课程和成绩，缺省计划版本为 0，生成会话绑定的成绩令牌 |
| 2334 | `GET /api/grade-planner/:courseId/locations` | 登录且课程归本人 | 路径 courseId | 200，locations、checkedCount、partialCount | 401 未登录，404 课程不存在，部分原件不可读仍可返回 200 | 扫描课程资料及原 PDF，在进程中缓存识别出的查询入口，不改成绩 |
| 2336 | `GET /api/grade-planner/:courseId/materials` | 登录且课程归本人 | 路径 courseId | 200，materials 含 id、name、canExtract、suggested、reason、readable，另取 version、maxDocuments、syllabusConfigured | 401 未登录，404 课程不存在 | 筛选已有资料，读取计划版本与识别能力，不调用 AI |
| 2344 | `PUT /api/grade-planner/:courseId` | 本人课程，成绩 x-csrf-token，有 Origin 时须同源 | JSON ≤300000 字节，version、categories，选填 source、ruleSources、sourceReview，最多 20 类、每类 100 项，非空时权重合计 100% | 200，plan，旧端用 plan.version 更新草稿版本 | 400 规则无效，401 未登录，403 令牌错误，404 课程不存在，409 版本或资料变更，413 请求超限 | 校验后按版本保存并加一，上次提交内容完全一致且仅差一版可返回已有记录 |
| 2345 | `POST /api/grade-planner/:courseId/recognize` | 本人课程，成绩 x-csrf-token，有 Origin 时须同源，两个识别入口同进程合计并发 2，90 秒发出中止信号 | JSON ≤12 MiB，kind 为 grades 或 syllabus，name、mime、dataUrl，原件 ≤8 MiB，自动保存大纲需 autoSave=true、version | 200，截图取 rows，大纲取 savedPlan 或 categories、warnings、reviewReason | 400 文件无效，401 未登录，403 令牌错误，404 无课程，409 版本变更，413 超限，429 繁忙或额度不足，502 识别失败，503 未配置 | 发送文件给 AI 并计量，截图仅预览，大纲规则明确且无冲突时可自动写入 |
| 2345 | `POST /api/grade-planner/:courseId/extract-materials` | 本人课程，成绩 x-csrf-token，有 Origin 时须同源，与 recognize 共用并发 2 和 90 秒中止机制 | JSON ≤16000 字节，documentIds 为 1–8 个不重复的本课资料编号，version，选填 autoSave | 200，savedPlan 或 categories、sources、sourceReview、warnings、reviewReason | 400 选材无效，401 未登录，403 令牌错误，404 无课程，409 资料或版本已变，413 超限，429 繁忙，502 识别失败，503 未配置 | 调用 AI 并计量，复核来源和版本，autoSave=true 且规则明确时可合并保存 |
| 2355 | `GET /api/me/ai-usage` | 登录本人，协管按不限额显示 | 无 | 200，usage 含 userId、tier、unlimited、limitUsd、usedUsd、remainingUsd、pendingUsd、estimatedUsd、resetsAt、canUpgrade、upgradePrice | 401 未登录，付款状态读取失败时降级为不可升级 | 先核对中断的创作任务及额度返还，必要时更新周账期和过期预留，首次查看不启动计费周 |
| 2368 | `POST /api/product-help` | 登录，application/json，拒绝 Sec-Fetch-Site 为 cross-site，同进程每用户一小时窗口最多 30 次且不可并发 | JSON ≤32768 字节，message 非空且 ≤1500 字符，选填 language、history，最多 12 条 user 或 assistant，每条 content ≤2000 字符 | 200，旧端读取 reply，另返 topic、platformFunded=true | 400 消息无效，401 未登录，403 请求来源或格式不符，413 超限，429 繁忙或限流，503 帮助暂不可用 | 平台承担 AI 分类成本，返回预设主题回复，进程内计数，不写入学习聊天 |
| 2378 | `POST /api/billing/webhook` | 无用户会话要求，仅已配置的 Stripe 测试环境，校验签名、事件环境及账号 | 原始请求体 ≤256 KiB，stripe-signature 请求头 | 200，received=true，支付平台读取，旧前端不调用 | 400 签名或环境错误，409 并发冲突，413 通知过大，503 服务不可用 | 对账测试订阅或会员卡，按事件编号去重，未知事件或无对应客户也确认，不发正式权益 |
| 2378 | `POST /api/billing/alipay/webhook` | 无用户会话要求，独立 Stripe 签名及收款账号校验，测试和正式环境分开 | 原始请求体 ≤256 KiB，stripe-signature 请求头 | 200，received=true，支付平台读取，旧前端不调用 | 400 签名或环境错误，409 状态冲突，413 通知过大，503 付款服务不可用 | 核验后更新订单、退款及权益到期时间，保留最近 64 个事件编号去重，正式通道可影响真实权益 |
| 2393 | `GET /api/billing/alipay` | 登录本人，关闭销售时仍可读状态 | 无 | 200，alipay 含 userId、csrfToken、mode、visible、previewOnly、configured、canCheckout、canRefresh、realCharges、termsVersion、passes、message | 401 登录过期，409 收款账户变更，503 状态不可用 | 读取本地付款记录与售卖配置，无下单动作 |
| 2402 | `POST /api/billing/alipay/checkout` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配付款站点，价格获批且开放给当前用户，私测环境禁正式通道 | ≤4096 字节，仅 userId、plan 为 month 或 semester、consent=true、requestId 为 8–100 个字母数字下划线或连字符、当前 termsVersion | 200，url，旧端校验后跳转 Stripe Checkout | 400 未确认条款，401 未登录，403 令牌或来源错误，409 账号变化或订单冲突，413 超限，503 未开放 | 可创建或复用一次性付款会话并记录订单及条款版本，正式模式可能真实收费，返回链接不代表付款成功 |
| 2404 | `POST /api/billing/alipay/refresh` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配付款站点，服务须已配置 | ≤4096 字节，仅 userId | 200，alipay 含 userId、csrfToken、realCharges、passes 的 status、expiresAt、pending、latest | 400 额外字段，401 未登录，403 令牌错误，409 账号或并发冲突，413 超限，503 对账失败 | 向支付平台核对订单和退款并更新本地记录，正式模式可更新会员有效期 |
| 2404 | `POST /api/billing/alipay/cancel` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配付款站点，限待付款会话 | ≤4096 字节，仅 userId | 200，alipay 含 userId、csrfToken、passes.pending、passes.latest | 400 额外字段，401 未登录，403 令牌错误，409 账号变化或订单不可关闭，413 超限，503 对账失败 | 先对账，再关闭仍开放的付款会话并复核，已结清的订单不发起退款 |
| 2407 | `GET /api/billing` | 登录本人，订阅通道只有测试或停用模式 | 无 | 200，billing 含 userId、csrfToken、mode、configured、livePaymentsEnabled=false、plan、subscription、passes、hasCustomer、canCheckout、message | 401 未登录，503 订阅状态不可用 | 读取测试订阅和会员卡状态，不修改正式权益 |
| 2417 | `POST /api/billing/checkout` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，限已配置测试订阅 | ≤4096 字节，仅 userId、consent=true、requestId 为 8–100 个字母数字下划线或连字符 | 200，url，旧端校验后跳转 Stripe Checkout | 400 缺少确认，401 未登录，403 令牌或来源错误，409 账号变化或已有订阅，413 超限，503 未配置 | 核价并创建或复用测试客户及按月订阅会话，保存结账状态 |
| 2418 | `POST /api/billing/pass-checkout` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，限已配置测试会员卡 | ≤4096 字节，仅 userId、plan 为 month 或 semester、consent=true、requestId 为 8–100 个字母数字下划线或连字符 | 200，url，旧端校验后跳转 Stripe Checkout | 400 参数错误，401 未登录，403 令牌错误，409 账号或订单冲突，413 超限，503 测试付款未配置 | 创建或复用一次性测试订单及结账链接，不开通真实权益 |
| 2420 | `POST /api/billing/portal` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，须有测试客户 | ≤4096 字节，仅 userId | 200，url，旧端校验后跳转 Stripe 账单管理 | 400 多余字段，401 未登录，403 令牌错误，409 客户不存在或账号变化，413 超限，503 配置错误 | 创建测试账单管理会话，操作期间占用账号锁 |
| 2421 | `POST /api/billing/pass-cancel` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，仅测试会员卡 | ≤4096 字节，仅 userId | 200，billing 含 userId、csrfToken、passes.pending、passes.latest | 400 多余字段，401 未登录，403 令牌错误，409 账号变化或订单不可关闭，413 超限，503 服务未配置 | 核对并关闭尚未支付的测试会员卡会话，保留已完成订单 |
| 2421 | `POST /api/billing/refresh` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，仅测试模式 | ≤4096 字节，仅 userId | 200，billing 含 userId、csrfToken、subscription、passes | 400 多余字段，401 未登录，403 令牌错误，409 账号或订阅冲突，413 超限，503 对账失败 | 同步 Stripe 测试订阅、账单和会员卡状态 |
| 2421 | `POST /api/billing/cancel` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，测试订阅须为 active、trialing 或 past_due | ≤4096 字节，仅 userId | 200，billing 含 userId、csrfToken、subscription.cancelAtPeriodEnd、currentPeriodEnd | 400 多余字段，401 未登录，403 令牌错误，409 账号变化或不可调整，413 超限，503 同步失败 | 核对测试订阅，设置到期停止续订，再同步本地状态 |
| 2421 | `POST /api/billing/resume` | 登录本人，JSON、付款 x-csrf-token，有 Origin 须匹配订阅站点，测试订阅须为 active、trialing 或 past_due | ≤4096 字节，仅 userId | 200，billing 含 userId、csrfToken、subscription.cancelAtPeriodEnd、currentPeriodEnd | 400 多余字段，401 未登录，403 令牌错误，409 账号变化或不可调整，413 超限，503 同步失败 | 核对测试订阅，取消到期停续设置，再同步本地状态 |
| 2428 | `GET /api/office` | 登录，仅本人作品 | 无 | 200，projects 列表含 id、name、kind、version、updatedAt，协作项目另含 ownerId、sharing | 401 未登录，500 存储异常 | 排除已删除作品，按更新时间降序读取元数据，不返回正文或分享凭据 |
| 2430 | `POST /api/office/:id/sharing` | 登录且本人所有，id 为 office_ 加 1–80 个字母数字下划线或连字符，JSON，拒绝 cross-site | actorId 必须匹配当前账号，enabled 为布尔值 | 200，project 含 model、version、sharing，另返 token，关闭时为空串 | 400 设置无效，401 未登录，403 来源或账号变化，404 作品不存在，409 并发冲突，503 读取失败 | 发布新快照并递增版本，开启时轮换分享凭据，关闭时清除分享哈希，协作模式仍保留 |
| 2430 | `POST /api/office/:id/sync` | 登录本人或持有效分享凭据的协作者，JSON，拒绝 cross-site，作品须已启用协作 | actorId、ownerId、peer、since，协作者传 token，选填 initial、steps 最多 500 项、changes，有修改须传 batch | 200，project、entries、peers、accepted、resetRequired，初次或版本太旧时带 model，旧端检查是否需保留草稿 | 400 批次或参数无效，401 未登录，403 分享失效，404 所有者格式错误，409 版本或结构冲突，422 合并失败，503 同步繁忙 | 更新在线成员，合并成功时保存快照和日志，最近 200 批按 peer 与 batch 去重，200 仍须核对 accepted |
| 2438 | `POST /api/office/import` | 登录，传入非空 ownerId 时须匹配，原文件 ≤12 MiB、解压 ≤64 MiB、条目 ≤2500 | kind 为 docs、sheets 或 slides，name 须对应 docx、xlsx 或 pptx，data 为 Base64 数据网址，选填 ownerId | 200，name、model、warnings | 400 格式不符、含宏或超出文件限制，401 未登录，403 账号变化，413 请求体过大 | 解包、转换并规范化编辑模型，不自动保存作品 |
| 2443 | `POST /api/office/export` | 登录，传入非空 ownerId 时须匹配 | kind 为 docs、sheets 或 slides，model，选填 name、ownerId | 200，返回 docx、xlsx 或 pptx 二进制附件，旧端读取文件流，附 MIME、文件名、长度 | 400 模型格式无效，401 未登录，403 账号变化，413 请求体过大 | 临时生成下载文件，不保存项目或修改版本 |
| 2451 | `POST /api/office/assist` | 登录，传入非空 ownerId 时须匹配，需 AI 配置及可用额度 | kind、prompt 截至 4000 字符，选填 ownerId、context，operation=revise 时文档传 blocks 最多 500 块共 2 万字符，表格或演示传 source | 200，按模式返回 text、slides 最多 12 页、edits 或 changes，允许空修改 | 400 范围或提示无效，401 未登录，403 账号变化，413 请求过大，429 额度不足，502 输出格式错误，503 AI 未配置 | 生成预览，调用模型时记用量，部分幻灯片编辑有模型回退，不直接保存作品 |
| 2510 | `GET /api/office/:id` | 登录，仅本人，id 为 office_ 加 1–80 个字母数字下划线或连字符 | 路径 id | 200，project 含 id、kind、name、version、model 和协作状态 | 401 未登录，404 作品不存在或已删，503 快照暂不可读 | 读取元数据与内容快照，可更新进程缓存，不改作品 |
| 2511 | `DELETE /api/office/:id` | 登录且本人所有，必须核对账号 | 路径 id，JSON 请求体 ownerId 必填 | 200，ok=true，旧端按请求成功移除列表项 | 401 未登录，403 账号不符，404 作品不存在，409 并发更新 | 保存删除标记并保留编号，清理快照、缓存和在线成员，已有删除标记可重试清理 |
| 2517 | `PUT /api/office/:id` | 登录本人，传入非空 ownerId 时须匹配，新建时未删除作品须少于 200 份，协作作品须走 sync | 路径 id，kind、model、version，新建用 0，选填 name、ownerId，已有作品不可改类型 | 200，project 含 id、kind、name、version、updatedAt，返回元数据不含 model | 400 模型、类型或数量无效，401 未登录，403 账号变化，409 已删除、协作模式或版本冲突，413 请求超限 | 先写新快照，再按版本更新元数据，成功后清理旧快照，失败时尝试清理新快照 |
| 2528 | `GET /api/creative/capabilities` | 登录用户 | 无 | 200，documents、images、video=false、configured | 401 未登录 | 读取服务能力标志，不提交生成任务，configured 只反映 AI 配置是否存在 |
| 2529 | `GET /api/creative` | 登录，仅本人 | 无 | 200，jobs 含 id、kind、format、status、files、error 等，只有 ready 任务展示文件 | 401 未登录，500 存储异常 | 逐项核对状态，可能标记重启中断的任务为失败并补办额度返还 |
| 2530 | `POST /api/creative` | 登录，需 AI 配置，每人每小时最多 10 次、同时 1 个，同进程并发 6，历史最多 100 条 | kind 为 document 或 image，prompt 1–6000 字符，选填 format、size、quality、parentId、courseId、cheatsheet、attachments，最多 4 个新附件，每个 ≤12 MiB、合计 ≤16 MiB | 202，job 含 id、status=preparing、kind、format、files，旧端后续轮询 | 400 参数或附件无效，401 未登录，403 禁止视频，404 原作品不可用，409 记录已满，413 请求超限，429 限流，503 未配置 | 占用提交次数、保存任务和参考文件，后台调用 AI 并写成品，失败可退额度，受理不保证完成，未按客户端请求号去重 |
| 2534 | `GET /api/creative/:id/files/:fileId` | 登录本人，仅 ready 任务且文件属于该任务 | 路径 id、fileId，可选 inline=1，仅 png、mp4、pdf 允许内嵌 | 200，二进制内容，旧端按网址预览或下载，含 MIME、文件名、长度 | 401 未登录，404 任务未就绪、文件不存在或不可读 | 读取任务时可能核对中断及返额，文件响应禁止缓存 |
| 2544 | `POST /api/creative/:id/cancel` | 登录本人，原实现忽略多余编号，已知客户端未使用，外部调用未知 | 路径 id，不读取请求体，额外尾段改为 404 且不取消 | 200，job 为发出中止前的快照，旧端后续刷新查看最终状态 | 401 未登录，404 任务不存在 | 有运行中的控制器才请求中止，后台清理未完成文件并记为 canceled，主动取消不进入失败返额分支 |
| 2545 | `GET /api/creative/:id` | 登录，仅本人任务 | 路径 id | 200，job 含 id、status、files、error、summary 等，ready 前 files 为空 | 401 未登录，404 任务不存在 | 轮询时可能将服务重启中断的任务标记为 failed 并补办额度返还 |
| 2549 | `DELETE /api/creative/:id` | 登录本人，须无活动控制器 | 路径 id，不读取请求体 | 200，ok=true，旧端据此移除作品 | 401 未登录，404 任务不存在，409 请先取消生成任务 | 先核对任务状态，再删除所属文件和任务记录，删除后重复请求会找不到任务 |
| 2553 | `GET /api/release-inventory` | 仅非私测服务开放，此分支不要求登录 | 无 | 200，version、ids，供测试服核对已发布清单，旧前端不直接调用 | 私测环境无此路由，已通过入口校验时 404，旧服务缺失时核对方可回查已知 app.js 版本 | 读取当前版本和随程序发布的清单，不执行部署 |
| 2556 | `GET /api/admin/release-queue` | 登录开发者或协管，托管测试服另由主站复核 | 无 | 200，version、checkedAt、pending 含 id、revision、title、detail、area、betaDate、days、accepted、hidden 等，有待发布项才附 csrfToken，也可能只返 unavailable | 401 未登录，403 权限不足，503 主站复核失败，清单不可读可能为 200 且 unavailable 标明来源 | 比对正式服与测试服清单，托管测试服可将旧验收和隐藏标记传给主站，主站可补写缺失标记，不发布代码 |
| 2561 | `PUT /api/admin/release-queue` | 登录开发者或协管，application/json、队列 x-csrf-token，有 Origin 时须同源 | JSON ≤2048 字节，id、revision 为字符串，accepted 或 hidden 仅选其一且须为布尔值 | 200，旧端按提交字段读取 accepted 或 hidden | 400 标记无效，401 未登录，403 权限或令牌错误，409 待发布版本已变，413 超限，503 清单或主站不可用 | 按 revision 保存验收状态或按 id 保存隐藏状态，托管测试服优先写主站，旧主站不支持隐藏时可回退本地，不触发上线 |

## 身份、登录、个人资料、推送与邮箱（46）

| 入口行号 | 方法与路径 | 身份与限制 | 请求字段 | 成功码与返回字段 | 错误码与示例 | 写入与副作用 |
| --- | --- | --- | --- | --- | --- | --- |
| 2579 | `ANY /api/health` | 无需应用登录，按路径匹配，私测有入口校验 | 无 | 200，旧状态页读取 ok、db，另有 database、workers、schedulePush | 503，ok 为 false，数据库超时或后台任务异常，沿用健康结构 | 数据库结果缓存 30 秒，本地创建并删除探测文件，云端仅检查读取 |
| 2584 | `GET /api/auth/config` | 无需应用登录 | 无 | 200，注册页读取 emailVerificationRequired、inviteRequired，另含 inviteGrantsPlus、resendAfter、expiresIn | 无独立业务错误，私测入口未通过可返回 403 | 只读注册与验证码策略 |
| 2588 | `GET /api/auth/google/config` | 无需应用登录 | 无 | 200，登录页读取 enabled，未配置返回 false | 无独立业务错误，私测入口未通过可返回 403 | 只读配置是否齐备 |
| 2592 | `GET /api/auth/google/start` | 无需应用登录，须启用 Google 登录，回跳目标限指定入口 | 查询 mode 默认 login，另可传 register、inviteCode、continue、page、section、scheduleItem、classmateChat | 302，浏览器按 Location 进入授权页 | 未配置也为 302，回登录页并附 authError | 写 10 分钟授权 Cookie，生成 state 和 PKCE 校验参数 |
| 2611 | `GET /api/auth/google/callback` | 同浏览器有效 state 与授权 Cookie，Google 邮箱已验证，私测邮箱须匹配 | 查询 state、code，注册信息及跳转目标随 state 恢复 | 302，回应用并附 googleAuth=ok 或转到 /testing_server | 302，授权超时、未取到 code、身份冲突等通过登录页 authError 告知 | 换取授权并查个人资料，关联或创建用户，可能消耗邀请码，创建会话并清授权 Cookie |
| 2615 | `POST /api/auth/send-verification` | 无需应用登录，私测限已验证邮箱，注册发码同邮箱间隔 60 秒 | email，选填 inviteCode | 200，ok、message、emailCode、resendAfter、expiresIn、emailDelivery，旧端按 email、page、disabled 处理 | 400 邮箱或邀请码无效，403 私测邮箱不符，409 已注册，429 过频含 Retry-After，503 发送失败 | 需要验证时保存验证码摘要并发信，非生产配置可允许页面回填，未启用时不发信 |
| 2638 | `POST /api/auth/request-manual-reset` | 无需应用登录，邮箱格式需有效 | email | 200，ok、message，旧设置页仅按成功状态提示，未注册也返回相同结果 | 400 邮箱格式无效 | 有效待办复用，新申请绑定用户、邮箱与密码版本，密码不变 |
| 2668 | `POST /api/auth/request-password-reset` | 无需应用登录，application/json，最多 16 KiB，按来源地址每 15 分钟最多 10 次 | email 字符串 | 200，ok、resendAfter、expiresIn，旧端用 resendAfter 倒计时，返回时邮件未必送达 | 400 邮箱无效，413 请求过大，415 格式不符，429 请求过频，503 邮件未配置或限流容量不足 | 异步查账号并仅向已注册邮箱发重置码，发送失败不改变已返回的状态 |
| 2691 | `POST /api/auth/reset-password` | 无需应用登录，application/json，最多 16 KiB，六位验证码绑定账号当前密码状态 | email、emailCode、password、passwordConfirm，新密码 8 至 128 个字符且不能沿用原密码 | 200，ok，旧端回登录页 | 400 验证码无效、过期或密码不符，409 密码并发变更，413 请求过大，415 格式不符，503 密码服务繁忙 | 验证码输错五次后需重发，成功修改密码摘要并递增版本，使旧会话与重置码失效，不自动登录 |
| 2723 | `POST /api/auth/register` | 无需应用登录，私测限匹配邮箱，按配置要求邮箱验证，邀请码可选 | name 取前 80 字符、email、password 至少 8 字符、passwordConfirm、inviteCode、emailCode，查询可传 view=workspace | 201，旧端读 user.id 后复查会话，user 含 role、membershipTier、profile、preferences | 400 名称、邮箱或密码不符，403 私测邮箱、邀请码或验证码不符，409 邮箱重复或写入冲突，503 密码服务繁忙 | 启用验证时先核销验证码，创建用户与 SB ID，按条件核销邀请并授予权益，写会话及回访 Cookie |
| 2773 | `POST /api/auth/login` | 无需应用登录，最多 16 KiB，同账号与来源地址合计 15 分钟内失败及处理中最多 10 次 | identifier 为邮箱或最多 64 字符的 SB ID，缺省兼容 email，另传 password，超过 1024 字符验证失败，查询可传 view=workspace | 200，旧端读 user.id 并复查会话，user 含 role、membershipTier、profile、preferences | 401 凭据不符或密码版本已变，403 私测邮箱不符，413 请求过大，429 过频，503 服务繁忙 | 可补齐 SB ID，创建 14 天会话，设置登录及回访 Cookie，成功时重置相应失败次数 |
| 2813 | `GET /api/push` | 本人会话，设备只匹配当前账号 | 查询可传 endpoint，最多 2048 字符 | 200，configured、publicKey、userId、enabled、leadMinutes、scheduleEnabled、messagesEnabled、csrfToken | 401 未登录，400 订阅地址超长，405 不支持的方法 | 读推送配置与旧设备会话有效性，未配置返回 configured=false |
| 2821 | `POST /api/push/time-zone` | 本人会话及推送 x-csrf-token，Origin 存在时须同源 | userId、endpoint、timeZone，时区最多 100 字符且须有效 | 200，enabled、csrfToken，旧端仅在 enabled 为真时记录已同步 | 400 时区或订阅无效，401 未登录，403 校验失败，409 登录账号改变 | 活动设备时区变更时更新版本并释放处理租约，设备不存在或会话失效返回 enabled=false |
| 2822 | `POST /api/push/test` | 本人会话、推送 x-csrf-token、有效设备，Origin 存在时须同源，30 秒冷却 | userId、endpoint | 200，accepted、csrfToken，旧端按成功状态提示已交给系统 | 400 地址无效，401 未登录，403 校验失败，409 账号变更或设备未开启，429 冷却中，502 投递失败，503 未配置 | 写入冷却时间并向设备发送真实测试通知，上游返回 404 或 410 时移除失效设备 |
| 2823 | `POST /api/push` | 本人会话及推送 x-csrf-token，Origin 存在时须同源，限定浏览器推送服务，至少一种通知开启 | userId、subscription 含 endpoint 和 keys.p256dh、keys.auth，可传 timeZone、language、scheduleEnabled、messagesEnabled、leadMinutes 取 0、5、15、30、60 或 1440 | 200，enabled、leadMinutes、scheduleEnabled、messagesEnabled、csrfToken，旧端再读取设备状态 | 400 订阅、时区、选项或提醒时间无效，401 未登录，403 校验失败，409 账号改变，503 未配置 | 按设备地址新建或更新订阅并绑定当前会话，保存通知偏好 |
| 2823 | `DELETE /api/push` | 本人会话及推送 x-csrf-token，Origin 存在时须同源 | JSON 传 userId、endpoint | 200，enabled=false、csrfToken，旧端再取消浏览器订阅并刷新 | 400 订阅地址无效，401 未登录，403 校验失败，409 账号改变 | 按设备版本删除本人订阅，无匹配也返回关闭状态 |
| 2826 | `POST /api/auth/logout` | 会话可缺失 | 无 | 200，ok，旧端按成功状态退出 | 无会话也成功，存储异常可返回 500 | 删除当前会话，结束对应同学消息流，清除登录 Cookie |
| 2837 | `POST /api/me/activity` | 本人会话 | 无需正文，可传 x-studybridge-context 请求头，旧端发送 student 或 admin | 200，ok、userId、role、membershipTier，旧端按账号更新权益和管理入口 | 401 未登录 | 独立记录 lastSeenAt，正常间隔不足 60 秒跳过写入，student 另计前台活跃 |
| 2845 | `GET /api/me` | 本人会话，私测身份及密码版本须有效 | 可选查询 view=workspace | 200，user 含 id、name、email、role、membershipTier、createdAt、profile、preferences，可含 paidMembershipExpiresAt | 401 未登录或会话失效 | 读取当前身份，workspace 视图将内嵌资料图片转为版本链接，鉴权可补 SB ID 或清理过期会话 |
| 2851 | `GET /api/me/storage` | 本人会话 | 无 | 200，storage 含 tier、usedBytes、limitBytes、extraBytes、remainingBytes、status、requestedAt、requestId、lastBlockedAt、blockedBytes | 401 未登录 | 汇总本人已用空间及配额，无扩容写入 |
| 2857 | `POST /api/me/storage/request` | 本人会话，application/json，最多 1 KiB，Origin 存在时须同源 | actorId 须与本人一致 | 200，storage，旧端按 requestedAt 禁用重复申请并刷新用量 | 400 JSON 无效，401 未登录，403 请求格式或来源不符，409 账号改变，413 请求过大 | 首次记录 requestedAt 和 requestId，已有申请则复用，不扣款也不直接扩容 |
| 2867 | `GET /api/me/profile-images/avatar/:version` | 本人会话，限当前内嵌头像 | 路径 version 为 24 位小写十六进制，可传 If-None-Match | 200 图片字节、Content-Type、Content-Length、ETag，匹配时 304，旧端用 profile.avatarUrl | 401 未登录，404 图片不存在或版本已变 | 只读，私有缓存需重新验证 |
| 2867 | `HEAD /api/me/profile-images/avatar/:version` | 本人会话，限当前内嵌头像 | version 为 24 位小写十六进制，可传 If-None-Match | 200 图片类型、长度、ETag，匹配时 304，无正文，未见旧端显式调用 | 401 未登录，404 图片不存在或版本已变 | 校验版本并读取元数据，私有缓存需重新验证 |
| 2867 | `GET /api/me/profile-images/cover/:version` | 本人会话，限当前内嵌封面 | version 为 24 位小写十六进制，可传 If-None-Match | 200 图片字节、Content-Type、Content-Length、ETag，匹配时 304，旧端用 profile.backgroundUrl | 401 未登录，404 图片不存在或版本已变 | 只读，私有缓存需重新验证 |
| 2867 | `HEAD /api/me/profile-images/cover/:version` | 本人会话，限当前内嵌封面 | version 为 24 位小写十六进制，可传 If-None-Match | 200 图片类型、长度、ETag，匹配时 304，无正文，未见旧端显式调用 | 401 未登录，404 图片不存在或版本已变 | 校验版本并读取元数据，私有缓存需重新验证 |
| 2867 | `GET /api/classmates/:id/profile-images/avatar/:version` | 登录且本人属于该同学关系，限对方当前内嵌头像 | id 为同学关系编号，version 为 24 位小写十六进制，可传 If-None-Match | 200 图片字节、Content-Type、Content-Length、ETag，匹配时 304，旧端用 peer.avatarUrl | 401 未登录，404 关系、图片或版本不匹配 | 查同学关系和对方资料，私有缓存需重新验证 |
| 2867 | `HEAD /api/classmates/:id/profile-images/avatar/:version` | 登录且本人属于该同学关系，限对方当前内嵌头像 | 同学关系 id、24 位小写十六进制 version，可传 If-None-Match | 200 图片类型、长度、ETag，匹配时 304，无正文，未见旧端显式调用 | 401 未登录，404 关系、图片或版本不匹配 | 查同学关系和对方资料，私有缓存需重新验证 |
| 2867 | `GET /api/classmates/:id/profile-images/cover/:version` | 登录且本人属于该同学关系，限对方当前内嵌封面 | 同学关系 id、24 位小写十六进制 version，可传 If-None-Match | 200 图片字节、Content-Type、Content-Length、ETag，匹配时 304，旧端用 peer.backgroundUrl | 401 未登录，404 关系、图片或版本不匹配 | 查同学关系和对方资料，私有缓存需重新验证 |
| 2867 | `HEAD /api/classmates/:id/profile-images/cover/:version` | 登录且本人属于该同学关系，限对方当前内嵌封面 | 同学关系 id、24 位小写十六进制 version，可传 If-None-Match | 200 图片类型、长度、ETag，匹配时 304，无正文，未见旧端显式调用 | 401 未登录，404 关系、图片或版本不匹配 | 查同学关系和对方资料，私有缓存需重新验证 |
| 2899 | `GET /api/mailbox` | 本人会话，仅当前有效邮箱连接版本的草稿 | 可传查询 before，最多 200 字符，每批至多 20 条 | 200，connections 含 provider、configured、connected、analysisEnabled、email、syncing、reconnectRequired、error 等，另有 drafts、nextBefore、intervalSeconds、csrfToken | 401 未登录，400 分页位置过长 | 读授权和草稿，涉及变更时查课程及文档并附候选日程，不触发邮箱同步 |
| 2905 | `GET /api/mailbox/gmail/callback` | 原用户、原会话、Gmail 授权 Cookie 与 state 匹配，限 10 分钟，核对连接版本 | 查询 state、code 或 error，授权码最多 10000 字符 | 302，跳到 /app?page=email，旧端读取 mailbox=connected | 401 未登录，拒绝或异常仍 302，分别附 mailbox=denied 或 failed | 换取授权并加密保存，清授权 Cookie，常规重绑清旧提取记录并默认关闭分析，同邮箱切换 Gmail 客户端有保留逻辑 |
| 2905 | `GET /api/mailbox/outlook/callback` | 原用户、原会话、Outlook 授权 Cookie 与 state 匹配，限 10 分钟，核对连接版本 | 查询 state、code 或 error，授权码最多 10000 字符 | 302，跳到 /app?page=email，旧端读取 mailbox=connected | 401 未登录，拒绝或异常仍 302，分别附 mailbox=denied 或 failed | 换取授权并加密保存，清授权 Cookie，重绑清旧提取记录，自动分析默认关闭 |
| 2931 | `POST /api/mailbox/gmail/start` | 本人会话、application/json、邮箱 x-csrf-token，须明确同意 Gmail 读取授权 | userId、consent=true，可传 timeZone，默认 UTC | 200，旧端读取 url 并跳转 | 400 未同意或时区无效，401 未登录，403 请求校验失败，409 账号改变，503 接入未配置 | 查当前连接版本，写 10 分钟授权 Cookie，生成授权地址，尚未完成绑定 |
| 2931 | `POST /api/mailbox/outlook/start` | 本人会话、application/json、邮箱 x-csrf-token，须明确同意 Outlook 读取授权 | userId、consent=true，可传 timeZone，默认 UTC | 200，旧端读取 url 并跳转 | 400 未同意或时区无效，401 未登录，403 请求校验失败，409 账号改变，503 接入未配置 | 查当前连接版本，写 10 分钟授权 Cookie，生成授权地址，尚未完成绑定 |
| 2938 | `POST /api/mailbox/gmail/analysis` | 本人会话、application/json、邮箱 x-csrf-token，须已绑定 Gmail | userId、enabled 布尔值 | 200，connection，旧端随后重新读取授权和分析状态 | 400 未绑定或开关无效，401 未登录，403 请求校验失败，409 账号改变或开启前须重绑 | 更新分析许可及时间，打开时尝试异步同步，关闭时保留游标与去重记录，已发请求仍可能完成 |
| 2938 | `POST /api/mailbox/outlook/analysis` | 本人会话、application/json、邮箱 x-csrf-token，须已绑定 Outlook | userId、enabled 布尔值 | 200，connection，旧端随后重新读取授权和分析状态 | 400 未绑定或开关无效，401 未登录，403 请求校验失败，409 账号改变或开启前须重绑 | 更新分析许可及时间，打开时尝试异步同步，关闭时保留游标与去重记录，已发请求仍可能完成 |
| 2939 | `POST /api/mailbox/gmail/disconnect` | 本人会话、application/json、邮箱 x-csrf-token | userId | 200，ok，旧端移除对应草稿显示并重读授权状态 | 400 JSON 无效，401 未登录，403 请求校验失败，409 账号改变 | 停用本站 Gmail 连接，清本地授权和该版本草稿及分析记录，保留已确认日程 |
| 2939 | `POST /api/mailbox/outlook/disconnect` | 本人会话、application/json、邮箱 x-csrf-token | userId | 200，ok，旧端移除对应草稿显示并重读授权状态 | 400 JSON 无效，401 未登录，403 请求校验失败，409 账号改变 | 停用本站 Outlook 连接，清本地授权和该版本草稿及分析记录，保留已确认日程 |
| 2940 | `POST /api/mailbox/gmail/sync` | 本人会话、application/json、邮箱 x-csrf-token，Gmail 已连接并开启自动分析，手动请求间隔 60 秒 | userId | 202，connection，旧端提示受理并重新加载，完成状态另查 | 400 未绑定，401 未登录，403 请求校验失败，409 账号改变、需重绑或分析关闭，429 请求过频 | 写手动请求时间，尝试异步读取 Gmail 并分析生成草稿，保留服务退避限制 |
| 2940 | `POST /api/mailbox/outlook/sync` | 本人会话、application/json、邮箱 x-csrf-token，Outlook 已连接并开启自动分析，手动请求间隔 60 秒 | userId | 202，connection，旧端提示受理并重新加载，完成状态另查 | 400 未绑定，401 未登录，403 请求校验失败，409 账号改变、需重绑或分析关闭，429 请求过频 | 写手动请求时间，尝试异步读取 Outlook 并分析生成草稿，保留服务退避限制 |
| 2943 | `POST /api/mailbox/drafts/:id/resolve` | 本人会话、application/json、邮箱 x-csrf-token，须匹配当前连接及草稿版本 | id 解码后最多 200 字符，userId、generation、action 取 confirm 或 dismiss。确认需非空 items 和唯一 index，可修订 title、kind、course、startsAt、endsAt、timeZone、location、notes，变更或取消还需 targetId、targetVersion | 200，旧端读 draft、changed、saved、duplicates | 400 编号、选择或事项无效，401 未登录，403 请求校验失败，404 草稿不存在，409 连接或目标日程已变 | 确认时同时更新草稿并新增、修改或取消日程，忽略仅标记草稿，重复处理不再次写入日程 |
| 2953 | `GET /api/me/membership` | 本人会话 | 无 | 200，membership.userId、tier、csrfToken，旧端核对账号并更新会员等级 | 401 登录过期 | 读取本人当前权益，生成本会话兑换用令牌 |
| 2959 | `POST /api/me/membership/redeem` | 本人会话、application/json、会员 x-csrf-token，限 standard 实际兑换 | userId、inviteCode 去空白后 1 至 128 字符，可传查询 view=workspace | 200，旧端读 user.membershipTier、redeemed，已有更高权益时返回 false | 400 码无效、已使用或停用，401 未登录，403 请求校验失败或核销时失效，409 账号改变或并发冲突 | 成功时同时核销邀请码和升级 Plus，非 standard 不消耗邀请码 |
| 2985 | `GET /api/me/security` | 本人会话 | 无 | 200，security.hasPassword、googleLinked、needsGoogleReauth、csrfToken，旧端据此显示改密与重登录入口 | 401 登录过期 | 只读账号状态，生成本会话修改密码用令牌 |
| 2991 | `POST /api/me/password` | 本人会话、application/json、密码 x-csrf-token，已有密码须验证原密码，失败和处理中每账号 15 分钟最多 5 次。无密码须在 10 分钟内经已绑定 Google 登录 | userId、currentPassword 按需、password、passwordConfirm，新密码 8 至 128 字符且不得沿用旧密码 | 200，旧端刷新 security 下的 hasPassword、googleLinked、needsGoogleReauth、csrfToken | 400 原密码或新密码不符，401 未登录，403 请求校验失败，409 账号或密码已变或 code=GOOGLE_REAUTH_REQUIRED，429 尝试过多，503 密码服务繁忙 | 更新密码摘要及版本，旧会话失效，创建新会话并删除当前旧会话，重置验证次数、刷新 Cookie |
| 3035 | `PUT /api/me/profile` | 本人会话，SB ID 区分大小写且为 1 至 8 位英文字母或数字 | name 必填并取前 80 字符，school、major 各至 120，campus、faculty 各至 100，sbId，avatarUrl、backgroundUrl 各最多 2200000 字符，查询可传 view=workspace | 200，旧端用 user 更新姓名、profile、偏好及账号状态 | 400 姓名缺失、图片过大或 ID 格式无效，401 未登录，409 ID 冲突或更新失败 | 合并个人资料，省略图片字段时保留原图，school、major 缺省为空，未传校区或院系时仅同校沿用旧值 |

## 社区、后台、协管与偏好（39）

| 入口行号 | 方法与路径 | 身份与限制 | 请求字段 | 成功码与返回字段 | 错误码与示例 | 写入与副作用 |
| --- | --- | --- | --- | --- | --- | --- |
| 3056 | `GET /api/community/channels` | 登录，无学校或专业归属要求 | 无 | 200 schools、majors，名称去重并排序 | 401 Please log in first. | 读取频道。DynamoDB 最多取 100 条频道记录，本地从未删除的帖子汇总 |
| 3067 | `GET /api/community` | 登录，学校和专业可指定名称 | 查询 channel 默认 all，school 或 major 可传 value，省略取个人资料，名称最长 90 字。search 去空白后最多 80 字，before 用上一页 POST# 游标，最多 240 字 | 200 channel 含 type、key、label，posts 最多 40 条，另有 nextBefore、indexing | 401 未登录，400 学校或专业无效、搜索词过长、分页参数无效 | 搜索主题和正文。DynamoDB 每次最多查 100 条索引，旧数据未迁完时会补写帖子、索引及进度。空页仍可能有下一页 |
| 3079 | `POST /api/community/posts` | 登录，频道类型不可重复 | content 去空白后 3–1600 字，topic 最多 40 字，anonymous 仅 true 生效。channels 为 1–3 个含 type、value 的对象，类型 all、school、major，名称最多 90 字。兼容旧 channel、channelValue | 201 post 含 id、channels、channelType、channelKey、channelLabel、topic、content、anonymous、authorName、mine、createdAt、updatedAt、editedAt、editRevision、likeCount、likedByMe。现端发帖后重读列表 | 401 未登录，400 正文长度或频道无效，413 请求体过大 | 写帖子、作者和频道索引，初始点赞为空，记录社区操作。旧单频道写法额外进入全部社区，新数组按选择发布 |
| 3104 | `GET /api/community/posts/:id` | 登录，按帖子编号读取，不另核对频道 | 路径 id | 200 post 含内容、公开作者名、频道、mine、editRevision、likeCount、likedByMe 等，匿名时显示匿名同学 | 401 未登录，404 帖子不存在或已删除 | 只读，不自动标记通知 |
| 3107 | `PATCH /api/community/posts/:id` | 登录且为原作者，管理员无代改分支 | 路径 id，editRevision 为非负安全整数。至少改一项 channels、content、topic、anonymous。频道同发帖，正文 3–1600 字，主题最多 40 字且空值回落到问问题，匿名须为布尔值 | 200 post，旧端用返回的新版本、频道和内容更新列表 | 401 未登录，400 缺版本或无改动，403 只能编辑自己的帖子，404 已删除，409 其他页面已改动 | 校验版本后加一，写 editedAt 和 updatedAt。DynamoDB 同步更新索引、移除已取消频道的帖子引用 |
| 3133 | `DELETE /api/community/posts/:id` | 登录，原作者或管理员，协管无额外删除权 | 路径 id | 200 deleted 为 true，旧端按成功移除帖子和相关通知 | 401 未登录，403 只能删除自己的帖子，404 已删除或不存在，409 并发更新 | 用删除标记替代原记录，保留编号和时间以免旧数据回填复活。未级联清除回复、通知和频道索引，读取时过滤 |
| 3139 | `DELETE /api/community/posts/:postId/replies/:id` | 登录，回复作者或管理员，帖子须存在 | 路径 postId 和解码后的回复 id，查询 createdAt。DynamoDB 未传时取回复编号中波浪号前的 ISO 时间，本地按编号读取 | 200 deleted 为 true，旧端按成功删除对应回复 | 401 未登录，400 回复日期无效，403 只能删除自己的回复，404 帖子或回复不存在 | 写回复删除标记，相关通知在查询时过滤 |
| 3148 | `POST /api/community/posts/:id/replies` | 登录，帖子须存在 | 路径 id，content 去空白后 1–1600 字，anonymous 仅 true 生效 | 201 reply 含 id、postId、content、anonymous、authorName、createdAt、mine | 401 未登录，400 回复长度无效，404 帖子不存在，409 讨论正在更新 | 生成回复编号并保存，非自回时给帖主写未读通知，记录社区操作 |
| 3155 | `GET /api/community/posts/:id/replies` | 登录，帖子须存在 | 路径 id，查询 before 用上一页返回的时间和编号游标，不带 POST# 前缀，最长 240 字 | 200 replies、nextBefore，单页最多 50 条，页内从早到晚，旧端合并并去重 | 401 未登录，400 分页参数无效，404 帖子不存在 | 只读，隐藏已删除回复和匿名作者姓名 |
| 3168 | `GET /api/community/notifications` | 登录，仅本人通知 | 查询 before 用上一页 NOTICE# 游标，最长 240 字 | 200 notifications、nextBefore，每页至多 30 条，含 id、postId、createdAt、read、topic、authorName、content | 401 未登录，400 分页参数无效 | 读取并关联原帖和回复，过滤已删除内容，不标记已读 |
| 3174 | `PATCH /api/community/notifications/:id/read` | 登录，仅本人通知 | 路径 id，解码后查找，无需正文 | 200 read 为 true，旧端同步本地已读标记 | 401 未登录，404 通知不存在或不属于本人 | 将 read 设为 true，重复设置仍为已读 |
| 3182 | `PATCH /api/community/posts/:id/like` | 登录，帖子须在所选频道 | 路径 id，查询 channel 默认 all、value 可选，学校或专业名最多 90 字。正文 liked 可选布尔值，省略则切换 | 200 post，旧端读取 likedByMe、likeCount | 401 未登录，400 点赞状态或频道无效，404 帖子不存在或不在此频道，409 并发更新 | 按用户去重写点赞列表、计数和更新时间。显式 liked 可重复设定，省略时重试可能再次翻转 |
| 3195 | `GET /api/community/school` | 登录，个人资料须能生成学校键 | 无，学校来自 profile.school | 200 school、schoolKey、posts，至多 40 条，不返回游标。旧学校专用入口的现用调用方待核 | 401 未登录，400 请先填写学校 | 读取学校帖子。DynamoDB 旧数据未迁完时可补写索引和进度 |
| 3209 | `POST /api/community/school/posts` | 登录，学校从个人资料取得 | content 转字符串去空白并截至 1600 字，至少 3 字。topic 默认问问题并截至 40 字，anonymous 仅 true 生效 | 201 post，含频道、内容和点赞状态。旧学校专用入口的现用调用方待核 | 401 未登录，400 学校缺失或正文过短，413 请求体过大 | 按旧学校格式写一条帖子，进入全部社区与学校频道，记录社区操作 |
| 3234 | `PATCH /api/community/school/posts/:id/like` | 登录，个人资料须有有效学校键 | 路径 id，不读取正文中的 liked | 200 post 含 likeCount、likedByMe。旧学校专用入口的现用调用方待核 | 401 未登录，400 未填学校，404 帖子不存在或频道不匹配，409 并发更新 | 使用学校键切换本人点赞并更新时间，重复调用会再次翻转 |
| 3244 | `POST /api/feedback` | 登录，application/json，若有 Origin 须同源。每人滚动 24 小时最多 5 次新提交 | 8 KiB 内，userId 须匹配本人，clientId 为 UUID。note 去空白后最多 1000 字，手动反馈必填。可传 area、action、code、requestId、occurredAt | 201 id，旧端展示反馈编号，同一用户在窗口内重试同一 clientId 返回原编号 | 401 未登录，400 请求或描述无效，403 类型或来源不符，409 反馈已更新，413 超限，429 提交达到上限 | 保存反馈、账号快照、诊断信息及限额记录，保留期 90 天。有收件配置时邮件入队，不代表送达 |
| 3252 | `GET /api/admin/feedback` | 仅管理员 | 查询 before 为上一页末条反馈编号，可省略 | 200 issues、nextBefore，最多 20 条，末页游标为空串。列表读取 id、user、area、action、code、note、status、count、firstAt、lastAt、source、diagnostics、mail | 401 未登录，403 非管理员，400 反馈分页位置无效 | 只读当前保留期内的反馈 |
| 3252 | `PATCH /api/admin/feedback/:id` | 仅管理员，application/json，若有 Origin 须同源 | 路径 id 最多 100 字符，正文 2 KiB 内。actorId 须匹配本人，action 为 resolve、reopen 或 retry-mail | 200 issue，旧端替换对应反馈并更新状态、邮件状态 | 401 未登录，403 权限或来源不符，400 操作无效，404 已过期或不存在，409 账号变化或写冲突，413 超限，503 未配置收件地址 | 修改解决状态和处理人，或将失败、未配置的邮件重新入队。相同状态不重复更新 |
| 3258 | `GET /api/admin/feedback/:id` | 仅管理员 | 路径 id 最多 100 字符，先解码 | 200 issue，旧端按编号定位列表外的反馈，读取账号、描述、诊断和处理状态 | 401 未登录，403 非管理员，400 编号无法解码，404 编号格式不符、过期或不存在 | 只读，不改处理状态 |
| 3268 | `GET /api/admin/ai-costs` | 仅管理员 | 查询 period 取 7、30、90、180、365 或 all，缺省或空值取 7 | 200 period、from、through、since、aiCosts。旧端读取 calculatedUsd、platformUsd、sources、official、reconciliation、differenceUsd 等 | 401 未登录，403 非管理员，400 Invalid AI cost period.。官方费用读取失败可仍返回 200 并标记 unavailable | 汇总费用，首次可初始化统计起点。有配置时可能查询官方费用，不生成学习内容 |
| 3274 | `GET /api/admin/storage` | 仅管理员 | 无 | 200 totalBytes、warning、full、blocked、requests、accounts。账号行含 userId、name、tier、usedBytes、limitBytes、status、requestId、lastBlockedAt 等 | 401 未登录，403 非管理员 | 汇总全体用户空间与权益，明细只列接近上限、已满、申请中或近七天受阻的账号，不修改配额 |
| 3280 | `POST /api/admin/users/:id/storage/grant` | 仅管理员，application/json，若有 Origin 须同源，x-csrf-token 取 overview 的 membershipCsrfToken | 路径 id 为 1–100 位字母、数字、下划线或连字符。正文 1 KiB 内，actorId 须匹配管理员，requestId 须匹配待处理申请 | 200 ok 为 true，旧端随后重读空间总览 | 401 未登录，403 权限、来源或令牌无效，404 账号不存在，409 账号或申请已变更，413 超限 | 增加 1 GiB 并清空申请时间和编号。重复处理旧申请返回冲突，不重复加量 |
| 3295 | `GET /api/admin/usage` | 仅管理员 | 查询 days 只接受 7 或 30，省略为 7，空串无效 | 200 days、since、from、through、calendar、activeUsers、completed、failed、features、trend、firstStudy、retention.day1 和 day7 等 | 401 未登录，403 非管理员，400 Choose a 7-day or 30-day range. | 汇总 UTC 日期窗口内的使用记录与用户，统计起点缺失时可初始化 |
| 3295 | `GET /api/admin/users/:id/usage` | 仅管理员 | 路径 id 为 1–100 位字母、数字、下划线或连字符，查询 days 只接受 7 或 30，省略为 7 | 200 时间窗口、user 含 name、createdAt、membershipTier、lastSeenAt，另有 activeDays、courses、materials、completed、failed、aiRequests、usageReports、inputTokens、outputTokens、features、modes、aiCosts、steps、errors，最近错误最多 12 条 | 401 未登录，403 非管理员，400 日期范围无效，404 Account not found. | 读取目标活动、付费权益和费用，记录管理员查阅事件。使用及费用统计起点缺失时可初始化 |
| 3321 | `POST /api/internal/beta-role` | 仅非私测站，服务间 Bearer 鉴权，配置密钥至少 32 字符 | 2 KiB 内，email 规范化后校验 | 200 grant、role、membershipTier，测试站读取。未知邮箱按 student、standard、空授权返回 | 403 Forbidden，400 Invalid email，413 超限 | 查主站账号、有效角色及付费权益，不创建登录会话 |
| 3328 | `POST /api/internal/beta-release-review` | 仅非私测站，服务间 Bearer 鉴权，配置密钥至少 32 字符，并复核 email 与当前 grant | 64 KiB 内。读取传 legacy 数组及可选 legacyHiddenIds 数组。更新传 mark，含字符串 id、revision 和布尔 hidden 或 accepted，二选一 | 200 读取返回 checkedAt、version、pending，行含 revision、accepted、hidden，清单缺失时可返回 unavailable。更新返回 hidden 或 accepted | 403 授权变更，400 标记或数组无效，409 待发布版本变化，413 超限，503 更新时清单不可用 | 读取也可能补录当前待发布项的旧验收与隐藏标记，不覆盖已有决定。更新按 revision 记验收、按 id 记隐藏，不触发部署 |
| 3342 | `POST /api/internal/beta-sign-in` | 仅非私测站，服务间 Bearer 鉴权，配置密钥至少 32 字符 | 2 KiB 内，code、verifier 为 43 位 URL 安全令牌，校验一次性码与验证值 | 200 email、name、access，测试站读取 access 中的 grant、role、membershipTier | 403 登录码过期、校验失败或权限变化，400 JSON 无效，413 超限 | 一次性码在主站进程内有效 60 秒，兑换后先移除再复核当前授权，重启后失效 |
| 3354 | `GET /api/admin/overview` | 仅管理员 | 无 | 200 users 含 id、name、email、role、membershipTier、inviteCode、createdAt、lastSeenAt、stats，另有 invites、resetRequests、creator、membershipCsrfToken，托管测试站可有 accountManagementUrl | 401 未登录，403 非管理员 | 读取全体账号、邀请码和活动，逐用户汇总课程、文档及消息。DynamoDB 每门课和通用聊天各最多取 1000 条消息，本地按全部记录计数。此处会员分类按账号记录计算 |
| 3384 | `GET /api/admin/system-status` | 仅管理员 | 查询 probe 仅字符串 1 主动检测 | 200 version、deploy、database、backup、ai 含 lastRequest、google、email、autoSync，依赖异常可通过状态字段呈现 | 401 未登录，403 非管理员，500 未处理的状态读取异常 | 本地库另返 database.pendingFileCleanups，按未清理批数计，未暴露文件名。常规查看读取缓存或未检测状态。主动检测可请求 AI 服务，60 秒内复用结果，并发复用同一请求 |
| 3418 | `PATCH /api/admin/users/:id/membership` | 仅管理员，托管测试站拒绝，application/json，x-csrf-token 取 overview 的 membershipCsrfToken | 路径 id 为 1–100 位字母、数字、下划线或连字符。actorId 须匹配本人。优先 accessLevel 和 expectedLevel，允许 standard、plus、pro、co-admin。旧字段 membershipTier 和 expectedTier 只允许 standard、plus | 200 user、changed，旧端读取 user.role、user.membershipTier。已是目标分类时 changed 为 false | 401 未登录，403 权限或令牌无效、新分支保护管理员，400 分类无效，404 用户不存在，409 账号或预期分类已变更 | 写身份、会员、操作者及时间。角色变化时更新测试站授权版本，协管同时为 Plus。旧字段分支仅改会员，未见同等管理员身份检查 |
| 3435 | `POST /api/admin/plus-grants` | 仅协管，管理员不可用，托管测试站须去主站。application/json，若有 Origin 须同源，x-csrf-token 取 invites 的 csrfToken | 16 KiB 内，只接受 actorId、email、requestId、month。本人及已注册邮箱必填，操作编号可省略自动生成，传入须为 1–80 位字母、数字、下划线或连字符。month 非空时核对北京时间月份 | 200 changed、quota 含 month、limit、remaining，已是 Plus 或有效付费权益时 changed 为 false 且不扣名额 | 401 未登录，403 权限或令牌不符，400 目标或字段无效，409 账号、月份或操作变化、名额耗尽，413 超限 | 普通用户升级为 Plus 与名额同次写入，和发码共用每协管每月 3 次。已成功的同月同编号同目标重试复用结果，不重复扣减 |
| 3436 | `GET /api/admin/invites` | 管理员或协管。协管只见本人创建的 student 邀请码 | 无 | 200 invites 按创建时间倒序，含 id、code、label、role、active、uses、maxUses、createdAt、updatedAt。另有 csrfToken、actorId，协管返回 quota 或托管测试站的 mainGrantUrl | 401 未登录，403 非管理员或协管 | 过滤密码重置记录，计算剩余名额，不占用名额 |
| 3436 | `POST /api/admin/invites` | 管理员或协管。协管须 application/json、有 Origin 时同源、x-csrf-token 取 invites 的 csrfToken，托管测试站协管须到主站。管理员分支未执行该组校验 | 16 KiB 内，label 去空白截至 80 字，role 默认 student，admin、coadmin 和 co-admin 归为协管，禁止 pro。协管只可发 student 码，须匹配 actorId，可传 month 与 1–80 位 requestId，省略编号则自动生成 | 201 invite，协管另有 quota 含 month、limit、remaining。管理员端重读总览，协管端按 invite.id 去重 | 401 未登录，403 权限或令牌无效、角色禁止，400 操作编号无效，409 协管月份变化、重试意图不同或名额耗尽，413 超限 | 新码仅可用一次。协管发码与月额度同次写入，和直接升级共享每月 3 次，同月同编号同标签可重试。管理员分支直接新建 |
| 3496 | `POST /api/admin/password-resets/:id` | 仅管理员，须找到待处理的重置请求 | 路径 id，无需正文 | 200 temporaryPassword、resetRequest，旧端只展示临时密码并重读总览 | 401 未登录，403 非管理员，404 请求或账号不存在，400 已完成，409 密码或请求并发更新 | 校验绑定关系与新申请的密码版本。密码、版本和完成回执一并提交，冲突 409，提交成功才返回临时密码。旧申请缺版本时无法追溯当时密码状态 |
| 3516 | `DELETE /api/admin/invites/:id` | 仅管理员，排除密码重置记录 | 路径 id | 200 deleted 为 true、id，旧端重读总览 | 401 未登录，403 非管理员，404 Invitation code not found. | 删除邀请码记录，不撤销已获会员权益，不冲销已记入的协管月额度 |
| 3523 | `PATCH /api/admin/invites/:id` | 仅管理员，更新分支未单独排除密码重置记录 | 路径 id，正文 active 按布尔转换，缺省为 false，非空字符串也会为 true | 200 invite，含 active、uses、maxUses 等，旧端重读总览 | 401 未登录，403 非管理员，400 JSON 无效，404 邀请码不存在，409 DynamoDB 并发更新 | 更新 active、updatedAt，maxUses 固定为 1，不清除使用记录 |
| 3532 | `PUT /api/me/appearance` | 登录，仅本人 | 只接受 theme、mode、logo、showReplySources。theme 必须取已登记主题，mode 可选 light 或 dark，logo 可选 monochrome 或 color，showReplySources 可选布尔值 | 200 appearance，旧端保存以请求成功为准，恢复时读取规范化结果 | 401 未登录，400 主题、标识、模式或字段无效，413 请求体过大 | 整体保存本人外观设置，省略默认选项，未提供的可选项恢复默认 |
| 3535 | `GET /api/me/appearance` | 登录，仅本人 | 无 | 200 appearance，含 theme，非默认值才附 mode 为 dark、logo 为 color、showReplySources 为 true | 401 Please log in first. | 读取并规范化，缺失或未知主题回落 default，不回写 |
| 3542 | `PUT /api/me/preferences` | 登录，仅本人 | 查询 view 可为 workspace。正文 englishTerms 仅 false 关闭，englishAnswers、chineseExplanations 仅 true 开启，customInstruction 转字符串去空白后截至 500 字 | 200 user，旧端读取 user.preferences 并替换用户快照。workspace 视图将内嵌头像和背景改为版本化链接或空值 | 401 未登录，400 请求体须为 JSON 对象，409 账号资料并发更新，413 请求体过大 | 规范化后整体替换 preferences 并更新账号时间。未提交字段恢复默认，其他字段不写入偏好 |

## 同学、私聊、日程与语音（17）

| 入口行号 | 方法与路径 | 身份与限制 | 请求字段 | 成功码与返回字段 | 错误码与示例 | 写入与副作用 |
| --- | --- | --- | --- | --- | --- | --- |
| 3551 | `GET /api/classmates/events` | 登录，心跳复核会话和适用的测试站授权 | 无 | 200 SSE，classmates 事件含 chatId，消息另有 type、messageId、senderId | 401 Please log in first.，流中失效则断开 | 登记进程内连接，25 秒心跳，断开清理，提示 2 秒重连 |
| 3557 | `GET /api/classmates/unread` | 登录，本人 | 无 | 200 hasUnread 布尔值 | 401 Please log in first. | 只查未读，不标记已读 |
| 3563 | `GET /api/classmates` | 登录，本人关系及待处理申请 | 无 | 200 classmates 含 id、peer、lastMessage、unreadCount，requests.incoming/outgoing 含 from/to，另有 school、candidates | 401 Please log in first. | 只读，先排有消息的同学。候选排除自己、已连接及待处理对象，有学校时按同校筛选，最多 30 人 |
| 3628 | `POST /api/classmates` | 登录，不可添加自己 | sbId 兼容 studentId，ID 为空时可用 email，非空畸形 ID 直接报错 | 新申请或接受反向申请 201，已有关系或同向待处理 200。status 为 pending 或 connected，按结果含 request、classmate | 401，400 You cannot add yourself.，404 未找到账号，409 同学申请刚刚发生变化，请刷新后重试。 | 建申请，反向申请自动接受并建立关系，重复同向申请复用，均通知双方 |
| 3656 | `PATCH /api/classmate-requests/:requestId` | 登录，仅接收方处理 | action 为 accept 或 ignore | 200 status 为 connected 或 ignored，request，接受时另有 classmate | 401，400 Please choose accept or ignore.，403 非接收方，404 Friend request not found.，409 已作相反处理 | 更新申请，接受时建立关系，同动作重放复用结果，通知双方 |
| 3669 | `GET /api/classmates/:chatId/attachments/:messageId` | 登录，须属于该会话 | 查询 index 为 0–5，download=1 强制下载 | 200 二进制，图片默认内联，其他下载，Content-Disposition 带文件名 | 401，400 Invalid attachment index.，404 Attachment not found. 含无权或读取失败 | 仅读指定附件，不标已读，禁止缓存 |
| 3691 | `GET /api/classmates/:chatId/messages` | 登录，会话成员 | 无 | 200 messages 最近 80 条，含 id、content、createdAt、senderId、mine、可选 attachments。readMessageIds 包含全部对方未读编号 | 401，404 Classmate chat not found. | 只读，未读编号不限于返回的 80 条 |
| 3711 | `POST /api/classmates/:chatId/read` | 登录，会话成员 | messageIds 字符串数组，最多 10000 项，每项最多 100 字符，可为空 | 200 markedCount、unreadCount | 401，404 会话不存在，400 Please provide valid message IDs. | 只将该会话内对方尚未读的指定消息写入 readAt。重复编号去重，本次有变更才通知本人 |
| 3727 | `POST /api/classmates/:chatId/messages` | 登录，会话成员 | content 去空白后截取 1200 字符，或 attachments 含 fileName、fileData。可选 clientId 长 8–100。最多 6 件，单件 12 MiB、合计 20 MiB | 201 message 含 id、content、createdAt、senderId、mine 和可选 attachments，附件含 url、name、size、kind、mime | 401，404 会话不存在，400 请填写消息或选择图片、文件。另有 413 附件超限，409 这条消息的内容已经变更，请重新发送。 | 保存消息及附件。相同会话、发送者及 clientId 的相同内容重放仍为 201，复用原消息但仍通知双方。未传 clientId 不保证去重 |
| 3743 | `GET /api/schedule/items` | 登录，仅本人 | 无 | 200 courses 排除示范及已归档课程，items 含 id、docId、courseId、title、kind、startsAt 等 | 401 Please log in first. | 只读，items 从非示范课程的日程文档生成，可能含已归档课程的安排 |
| 3751 | `POST /api/schedule/manage` | 登录，仅本人日程 | operation 为 edit 或 delete，items 含 courseId、docId，1–80 项。编辑另传 patch，支持 title、date、startTime、endTime、location、notes、plannedDate、goalProgress、completed | 200 changed、items，删除不返回已删安排 | 401，400 安排编号无效。另有 404 安排不存在或无法访问，409 并发变更 | 同批编号去重，更新或删除日程文档。自有课程下重复删除已不存在的文档会跳过 |
| 3758 | `POST /api/schedule/import` | 登录，指定课程须属于本人 | items 1–80 条，含 title、kind、startsAt、可选 endsAt、courseId、course、location、notes、evidence、warning、recurrence 及清单字段。timeZone 可逐项或整批提供，另有 source | 200 saved、duplicates、course、courses、items，items 仅含本次保存项 | 401，400 每批请选择 1–80 条安排。另有 404 Course not found. | 核对批内及已存重复项，只写新增日程，目标未匹配时可创建 Schedule & Deadlines 课程。整批重复仍为 200 |
| 3770 | `POST /api/schedule/parse-text` | 登录，需要 AI 服务 | text 1–6000 字符，selectedDate 可省，timeZone 默认 UTC | 200 items 含 duplicateReview、selected，另有 duplicateCount、clarification、timeZone | 401，400 所选日期无效。另有 503 未配置 AI，502 AI 整理未成功，原文已保留。请重试或手动填写；尚未添加任何安排。 | 调用 AI 并核对已存安排，可能换模型复核，有用量记录。仅生成草稿，不保存安排 |
| 3799 | `POST /api/schedule/transcribe` | 登录，需要语音服务 | fileData 为 Base64 或数据 URL，音频不超过 8 MiB，请求不超过 12 MiB | 200 text | 401，400 语音文件为空、无效或超过 8 MB。另有 503 未配置，502 语音转写超时，请重试或输入文字。另有 额度错误透传 | 转写并核算用量，不新增安排 |
| 3799 | `POST /api/study/transcribe` | 登录，需要语音服务 | fileData 同日程语音，可选 courseName 供默认转写模型参考 | 200 text | 401，400 无效音频，503 未配置，502 没有成功转成文字，请检查录音是否清晰后重试。另有 额度错误透传 | 使用学习区转写提示并核算用量，不发聊天消息 |
| 3814 | `POST /api/schedule/calendar` | 登录，范围与本人学校及课程校区匹配 | scopeId、year 2000–2100、season、courseCodes 数组最多 200 项，可选 revalidate | 200 calendar 可空、notice，有结果时读取 teachingPeriods、timeZone 和停课范围 | 401，400 请选择课表所属校区 / 学院、年份和学期。另有 校历未匹配仍可返回 200 | 读取校历，允许搜索时可联网复核、更新校历存档与缓存，不写个人日程 |
| 3831 | `POST /api/schedule/extract` | 登录，需要 AI 服务 | fileName 兼容 name、title，fileData 兼容 dataUrl，timeZone 默认 UTC。文件 12 MiB、PDF 8 MiB。Accept 可选 text/event-stream | 200 JSON 或 SSE progress、result。items、courses、createdCourses、duplicateCount、fileName、timeZone、calendar、calendarNotice、termHint、calendarScopes、calendarMatch、importFromDate、previewCount、timings | 401，400 时间表时区无效。另有 422 未读到文字，503 未配置。识别失败 JSON 通常 502，流已开始时仍为 200，以 error 事件的 diagnosticStatus 和 error 为准 | AI 识别、查校历、核对重复。确认导入前已可创建课程并登记用量，不直接保存提醒。流中断不等于已撤销课程创建 |

## 课程、笔记、资料、聊天与学习任务（49）

| 入口行号 | 方法与路径 | 身份与限制 | 请求字段 | 成功码与返回字段 | 错误码与示例 | 写入与副作用 |
| --- | --- | --- | --- | --- | --- | --- |
| 3956 | `GET /api/courses` | 登录，本人 | 查询 archived=true 仅取存档，默认未存档 | 200 courses[]，示范课靠后，空为 [] | 401 Please log in first. | 测试站读取未存档列表时会补建示范课 |
| 3966 | `POST /api/courses` | 登录 | name 去空格截至 120 字符，term 可选 | 201 course 含 id、name、term | 400 Course name is required. | 创建新课程并记使用情况，无请求编号去重 |
| 3983 | `GET /api/note-imports` | 登录，本人 | 无 | 200 imports[] 含 id、name、state、courseId、reason、error | 401 Please log in first. | 读取队列，初始化时可清理到期记录并恢复未完成任务 |
| 3994 | `POST /api/note-imports/:id` | 登录，本人的 UUID，单账号在途上限 4 | 查询 name，application/octet-stream 文件流，最大 50 MB | 202 直接返回 id、name、state 等，非完成回执 | 400 Unsupported file format.，409 Upload in progress.，413 超限，415 Expected a file.，429 队列已满 | 暂存并排队处理，可能自动归档至课程，已有同编号任务返回现状 |
| 3999 | `GET /api/note-imports/:id` | 登录，本人任务 | 路径编号 | 200 id、name、state、courseId、reason、error | 404 Import not found. | 查任务状态，可触发队列初次恢复 |
| 4000 | `PATCH /api/note-imports/:id` | 登录，本人任务和课程，排除主聊天与日程 | courseId | 202 id、state、courseId 等 | 404 Import not found. 或 Course not found. | choose 状态转 filing 并触发归档，其他状态返回现状 |
| 4004 | `DELETE /api/note-imports/:id` | 登录，本人任务，限 ready、choose、failed | 路径编号 | 200 removed=true | 404 Import not found.，409 Import is in progress. | 移除队列记录与临时文件，不删除已归档课件 |
| 4007 | `POST /api/note-import` | 登录，旧版转换入口 | fileName、fileData，兼容 name、dataUrl，Word 或 PPT | 200 fileName、fileType、fileSize、fileData，PDF 数据地址 | 400 Invalid Office file.，408 超时，413 输出超限，422 转换失败，429 忙，503 服务不可用 | 请求本机转换服务，不直接写入课程文档 |
| 4019 | `POST /api/course-materials` | 登录，本人课程，排除主聊天和日程 | fileName、fileType、fileData、title、courseId 可选，PDF | 200 needsCourse、courseId、courseIds、detectedCodes、reason，归档则 201 document、courseId、courseName | 400 Please upload a PDF.，404 Course not found.，409 空间不足，413 文件过大 | 未选择课程时只返回匹配信息，选定后共用 documents 写入和索引逻辑 |
| 4048 | `POST /api/courses/:courseId/notes` | 登录，本人课程，排除主聊天和日程 | title、paperTemplate、orientation、requestId 可选 UUID | 201 document，复用时 200 document、reused=true | 400 Invalid paper template. 或 Invalid notebook request ID.，403 Choose a course to create a note. | 建一页空白笔记，有编号时按账号、课程和编号复用 |
| 4073 | `GET /api/courses/:courseId/note-original/:documentId` | 登录，本人文档有原件 | 路径编号 | 200 原文件字节，附件名及 MIME 见响应头 | 404 Original file unavailable. | 只读原始 PDF 或 Office 等原件 |
| 4085 | `PUT /api/courses/:courseId/note-paper/:documentId` | 登录，本人空白笔记 | paperTemplate、expected 原模板 | 200 paperTemplate | 400 Invalid paper template.，404 Blank notebook not found.，409 并发换纸冲突 | 更新模板，现值已是目标模板时允许重复请求 |
| 4096 | `GET /api/courses/:courseId/note-source/:documentId` | 登录，本人空白笔记或带源 PDF 的文档 | 路径编号 | 200 内嵌 PDF 字节流 | 404 Note source not found. 或 PDF not found. | 读取源 PDF 或临时生成空白纸张 |
| 4108 | `POST /api/courses/:courseId/notes/:documentId` | 登录，本人空白笔记 | expectedPages 现有页数 | 201 page 为更新后页数 | 404 Blank notebook not found.，409 Notebook changed.，413 This notebook is full. | 按预期页数追加一页，上限 250 页 |
| 4112 | `GET /api/courses/:courseId/notes/:documentId` | 登录，本人可批注文档 | 查询 all=true 优先，否则 page 从 1 开始 | 200 pages[] 或单页 version、items，空页为 0 和 [] | 400 Invalid page.，404 Note source not found.，413 整本批注超过 16 MiB | 读取批注，单页另见 4115 行 |
| 4116 | `PUT /api/courses/:courseId/notes/:documentId` | 登录，本人可批注文档 | 查询 page，正文 version、items[]，至多 2000 项 | 200 version、items、updatedAt、page | 400 Invalid notes.，404 Note source not found.，409 This page changed on another device. | 按当前版本保存单页，版本加一，拒绝覆盖新批注 |
| 4120 | `PUT /api/courses/:courseId/archive` | 登录，本人课程，排除主聊天和日程 | archived 布尔值 | 200 course 含存档状态 | 400 课程存档状态无效，404 Course not found.，409 并发更新冲突 | 切换课程存档状态，重复设为现状不改时间 |
| 4128 | `GET /api/courses/:courseId/history` | 登录，本人已存档课程 | 查询 documentId 优先，其次 conversationId，均可省略 | 200 内嵌 PDF、messages[] 或 course、documents[]、conversations[] | 409 这门课程尚未存档，404 Document not found. 或 Conversation not found. | 只读，目录过滤日程，指定对话读取全部消息 |
| 4155 | `GET /api/courses/:courseId/learning-loop` | 登录，本人课程，排除主聊天和日程 | 路径编号 | 200 learning 含 version、topics、documents、recent、recommendations 等 | 400 请先选择一门课程，404 Course not found. | 汇总状态、资料有效性和复习建议 |
| 4156 | `GET /api/courses/:courseId/learning-loop/quiz` | 登录，本人课程和练习 | 查询 id | 200 quiz 含 questions，未交卷且未求助时隐藏答案和解析 | 404 练习记录不存在。 | 只读 |
| 4157 | `GET /api/courses/:courseId/learning-loop/source` | 登录，本人课程和主题 | 查询 topicId | 200 sources[] 含 documentId、quote、pages、excerpt | 404 学习主题不存在，409 课程资料已更新 | 读取并核对引用与资料版本 |
| 4161 | `POST /api/courses/:courseId/learning-loop/recommendations` | 登录，本人课程和可推荐主题 | topicId、timeZone、minutes、from、to | 200 recommendation、slots[]，可为空 | 400 请先关联有效资料。或安排时区无效。 | 计算候选时段，不创建日程 |
| 4162 | `POST /api/courses/:courseId/learning-loop/extract` | 登录，本人课程 | version、documentIds[]，1–6 份可读资料 | 200 learning 含 draft.id、draft.topics | 400 请选择本课程的 1–6 份资料，409 学习记录已更新，502 生成内容不合格，503 AI 服务尚未配置 | 调用生成服务，校验出处和版本后写入主题草稿 |
| 4163 | `POST /api/courses/:courseId/learning-loop/topics` | 登录，本人课程 | version、action 按操作取 confirm、discard、add、rename、delete、bind，配套 draftId、topics、topicId、title、documentId、quote | 200 learning 含 topics、draft | 400 学习主题操作无效，404 学习主题不存在，409 版本冲突，502 引用不符 | 修改主题和草稿，改名或重新绑定出处会重置掌握记录 |
| 4164 | `POST /api/courses/:courseId/learning-loop/quiz` | 登录，本人课程，关联有效出处 | requestId、topicId、可选 taskId | 200 quiz 含 id、questions、topicId | 404 复习安排不存在，409 学习请求编号已被使用，502 练习题重复或复核失败，503 AI 服务尚未配置 | 生成并保存练习和近期记录，已存相同编号且主题与任务相同时复用 |
| 4165 | `POST /api/courses/:courseId/learning-loop/submit` | 登录，本人课程和练习 | quizId、answers[]，每题填 0–3 | 200 quiz 含 score、answers、submittedAt 及解析 | 400 请先完成每一道题，404 练习记录不存在，409 学习主题已更新 | 记分、更新掌握状态及下次复习时间，可能完成关联日程，重复交卷返回原记录 |
| 4166 | `POST /api/courses/:courseId/learning-loop/help` | 登录，本人课程和练习 | quizId | 200 quiz 含 helped、答案和解析 | 404 练习记录不存在。 | 未提交且未求助时记一次求助，本轮不计为独立答对 |
| 4167 | `POST /api/courses/:courseId/learning-loop/plan` | 登录，本人课程和主题 | requestId、topicId、startsAt、minutes 为 5–120、timeZone | 200 learning 含 plans | 400 请选择未来的复习时间，404 学习主题不存在，409 这个时间已有安排 | 新增复习计划和日程文档，已有 requestId 直接返回当前状态 |
| 4168 | `POST /api/courses/:courseId/learning-loop/preferences` | 登录，本人课程 | prompts 布尔值优先，否则 snooze=true | 200 learning 含 prompts 或 snoozedUntil | 400 学习提醒设置无效。 | 修改提醒偏好或推迟 24 小时 |
| 4175 | `DELETE /api/courses/:courseId` | 登录，本人课程，不可删主聊天 | 路径编号 | 200 ok=true | 403 General chat is not a course.，404 Course not found. | 先取消各对话任务，清索引，删除课程和相关资料、消息等，不应以真实数据试删 |
| 4182 | `GET /api/courses/:courseId/documents` | 登录，本人课程空间 | 查询 summary=1 按摘要读取 | 200 documents[] 含 id、title、type 等 | 404 Course not found. | 只读文档列表 |
| 4183 | `GET /api/courses/:courseId/documents/:documentId` | 登录，本人文档 | 路径编号 | 200 document 含正文 text | 404 Document not found. | 读取文档内容 |
| 4191 | `POST /api/courses/:courseId/documents` | 登录，本人非主聊天课程，校验存储配额 | title、type、text 或 fileName、fileType、fileData、fileText | 201 document 含 id、title、type、text 和可选源文件标记 | 400 Document text is required.，403 主聊天不支持，409 UPLOAD_STORAGE_LIMIT，413 单文件超限 | 写文档及可用 PDF 或图片，异步建索引。部分解析失败仍返回 201 保存占位文字，422 仅作监测记录 |
| 4259 | `PUT /api/courses/:courseId/documents/:documentId` | 登录，本人非主聊天课程，校验配额 | title、text、type，缺省标题和类型用默认值 | 200 document | 400 Document title and text are required.，404 Document not found.，409 存储配额不足 | 以现有 updatedAt 更新并重建索引，改正文可能移除未独立保留的 PDF 或图片 |
| 4259 | `PATCH /api/courses/:courseId/documents/:documentId` | 登录，本人非主聊天课程，校验配额 | 与 PUT 同样处理，需 text，可传 title、type | 200 document | 400 Document title and text are required.，404 Document not found.，409 存储配额不足 | 与 PUT 共享更新逻辑，不是只改传入字段，改正文可能清除原始资料或页映射 |
| 4293 | `DELETE /api/courses/:courseId/documents/:documentId` | 登录，本人非主聊天课程 | 路径编号 | 200 ok=true | 403 主聊天不支持，404 Course not found. | 清索引和文档、批注及对应资料，不按文档是否存在另发 404 |
| 4302 | `GET /api/courses/:courseId/conversations` | 登录，本人非主聊天课程 | 路径编号 | 200 conversations[] 含 id、title | 400 主聊天不属于课程对话目录，404 Course not found. | 只读对话目录 |
| 4303 | `POST /api/courses/:courseId/conversations` | 登录，本人非主聊天课程 | title 省略时为新对话，1–120 字符 | 201 conversation 含 id、title | 400 对话标题需为 1–120 个字符。 | 创建对话，无请求编号去重 |
| 4309 | `DELETE /api/courses/:courseId/conversations/:conversationId` | 登录，本人非主聊天课程 | 路径编号 | 200 ok=true | 404 Conversation not found. | 先取消任务，删除对话及其消息、任务和关联资料，清理学习索引 |
| 4316 | `PATCH /api/courses/:courseId/conversations/:conversationId` | 登录，本人非主聊天课程 | title，1–120 字符 | 200 conversation 含 id、title | 400 对话标题需为 1–120 个字符，404 Conversation not found. | 修改对话标题 |
| 4324 | `POST /api/courses/:courseId/chat-summary` | 登录，ownerId 匹配本人，主聊天仅 default | ownerId、conversationId、language | 200 project.id、project.name | 400 这段聊天还没有可总结的内容，403 登录账号已变更，404 对话不存在，502 总结格式无效，503 AI 服务暂不可用 | 生成并保存 Office 文档，同一摘要键复用已有或进行中的结果 |
| 4337 | `GET /api/courses/:courseId/file-library` | 登录，本人课程或主聊天 | 查询 conversationId 默认 default | 200 files[] 含 number、name、kind、excerpt | 404 Conversation not found. | 读取可供引用的文件目录，为尚未编号的文件组分配并持久化稳定编号 |
| 4344 | `GET /api/courses/:courseId/messages` | 登录，本人课程或主聊天 | 查询 conversationId 默认 default | 200 messages[] 含 id、role、content 和可选 displayText、attachments | 404 Conversation not found. | 默认读取 80 条，旧附件显示信息按需补入返回值，不写回 |
| 4349 | `GET /api/courses/:courseId/study-source/:jobId` | 登录，本人任务且匹配现存对话 | 查询 conversation、question、part、ref，可选 pdf=1 | 200 name、location、excerpt、formulas、pages、initialPage、pdf 或内嵌 PDF | 400 出处定位无效，404 找不到这条出处，409 资料已更新 | 核对原资料版本，读取引用或 PDF |
| 4372 | `GET /api/courses/:courseId/study-jobs/:jobId` | 登录，本人任务且关联对话仍在 | 路径编号 | 200 job 含 id、conversationId、revision、status、completed、total、messageId、assistantId、questions、batches、remaining、content、needsInput、error、progress | 404 任务不存在。 | 读取进度和已保存结果，不重新开始任务 |
| 4373 | `POST /api/courses/:courseId/study-jobs/:jobId` | 登录，本人任务且关联对话仍在 | action 为 cancel 或 retry | 200 job 含 status、revision、remaining、content | 400 任务操作无效，404 任务不存在，409 资料变化或需补充题目 | 取消运行或恢复未完成部分。终态重复取消、执行中或已完成时重试返回原任务 |
| 4379 | `GET /api/courses/:courseId/study-jobs` | 登录，本人课程或主聊天 | 查询 conversationId 默认 default | 200 jobs[]，同单个任务公开字段 | 404 Conversation not found. | 取列表前 12 项及其余活动任务，不发起任务 |
| 4387 | `GET /api/courses/:courseId/attachments/:reference` | 登录，本人课程或主聊天，引用解码后以 CHAT# 起始 | 路径编码引用，查询 index 为一或两位数字 | 200 内嵌图片字节、MIME、文件名 | 400 Invalid attachment reference.，404 Attachment not found. 或 Image preview is unavailable. | 只读对应附件图片 |
| 4406 | `POST /api/courses/:courseId/chat` | 登录，本人现存对话，主聊天仅 default，深度及极限限 Plus、Pro、协管和开发者 | conversationId、message、mode、attachments 取前 8 项、thinkingEffort、learningStyle、stream、background、requestId，或 practice 含 ownerId、paperId、action 为 submit 或 explain、answers、language | 201 messages、model，流式 200 事件 status、start、delta、done 或 error，复用试卷 200 messages，后台 202 job、message | 400 Message is required.，403 思考强度受限，404 Conversation not found.，409 请求冲突，503 批改不可用。流内错误看 diagnosticStatus | 保存提问和附件，可调用 AI 并写回复。整套题命中时按请求编号管理后台任务，普通发送不保证去重，流中断可保留 interrupted 消息 |

## 2.0.0 保留的 1.43 和 1.44 接口

| 行 | 接口 | 权限 | 请求 | 响应 | 错误 | 影响 |
| --- | --- | --- | --- | --- | --- | --- |
| 131 | `GET /api/admin/membership-gifts` | 管理员或有赠送权限的协管 | 无 | 200 actorId、csrfToken、quota（管理员为 null）、本人最近 20 条直接赠送记录 history。托管测试站仅返回 actorId 和 mainGrantUrl | 401 未登录，403 无权限 | 不扣名额 |
| 131 | `POST /api/admin/membership-gifts` | 同上，仅主站或本地，JSON、同源检查和本接口 x-csrf-token | actorId、requestId、identifier（邮箱或 SB ID），协管必传北京时间 month | 200 changed、quota、history | 400 账号或参数无效，403 权限或令牌无效，409 月份、账号、名额或重试冲突 | 普通用户升级为 Plus，协管与邀请码共用名额，已是 Plus 不重复扣减 |
| 2318 | `GET /api/admin/team` | 开发者或协管，按账号逐项过滤 | days 为 7 或 30，scope 可选 stats、access 或仅开发者 permissions | 200 本站汇总、结构化反馈和团队建议，或权限与操作记录 | 401 未登录，403 越权，409 权限变化 | 仅 B 本地存储。人数为 1–2 的功能与会员分组不返回。 |
| 2318 | `POST /api/admin/team` | 本站 JSON、会话令牌、actorId 和对应写权限 | 4096 字节以内，op 为 policy、triage、suggest、stage | 200 ok | 400 参数错误，403 越权，404 目标不存在，409 账号或版本变化 | 授权、建议进度仅开发者可改。协管可按权限提交团队建议和跟进反馈。最近 200 次变更供开发者查看。 |
| 76 | `GET /api/admin/audience` | 仅管理员 | view 可选 online | 200 now、total、onlineCount、daily、undated 或 now、online | 401 未登录，403 非管理员 | 最近 90 天按 UTC+8 注册日期统计现有账号。最近 120 秒登录或上报前台活动的账号按用户 ID 去重。仅 online 视图返回在线账号名称和活动时间。服务端共用最多 10 秒快照，跨日刷新 |
| 77 | `GET /api/admin/server-monitor` | 仅管理员 | minutes 可选 15、60、1440，默认 15 | 200 at、start、windowMinutes、intervalMs、groupSize、cores、memory、disk、metrics、points | 401 未登录，403 非管理员，503 无近期样本 | 本进程每 15 秒采集所在主机 CPU、内存及数据分区，内存保留 24 小时。统计用原始样本，趋势按组均值返回，缺失标 null。无主机名、路径或用户资料，禁止缓存 |
| 2702 | `POST /api/study/lecture-caption` | Plus、Pro 或管理角色，owner 必须为当前账号，需启用 AI 服务 | owner、refine。实时转写提供 pcm（16 kHz 单声道 PCM16 的 Base64，最长 8 秒），精翻提供 text（最多 900 字符）。可选 previous、translated 各保留末尾 300 字符 | 200 text、translation，不缓存 | 400 参数或账号不匹配，401 未登录，403 会员等级不足，422 片段过长，502 处理失败，503 服务未配置 | 使用现有转写和翻译计费。仅在浏览器保存录音和字幕，服务端不写入笔记 |
