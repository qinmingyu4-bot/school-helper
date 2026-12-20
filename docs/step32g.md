# 32G　上线前风险复查和处理记录

**32H · 2026-12-20　暂停发布。** [本轮验收证据与未签收事项](step32h.md) · [手册第 187–190 页](step25-acceptance.pdf#page=48) · [统一验收表](final-acceptance.md)。公开候选 fb6e3b09 配 89c8a4e4，私测候选 d3bf730b 配 83823eeb。仅限同环境隔离演练。**以下 32G 及更早版本组合全部停用。**

## 先前记录

**2026-12-20　HOLD。测试服、正式服都未部署。** 本轮对照截图中已经处理的 32A、32B 和七类风险。九个编号用于跟踪本轮工作，后续发现的问题仍必须单列。仅隔离工程结果可签字。现场条件、负责人整体验收及两次发布授权均待完成。

[执行手册](engineering-remediation.md) · [手册第 140–186 页](step25-acceptance.pdf) · [统一验收表](final-acceptance.md) · [切换及故障处置](study-rollback.md) · [第 32 步逐项核对](step32-review.md)

## 版本与结论

| 用途 | 代码与适用范围 |
| --- | --- |
| 本轮开始前 | [f1d7f3c6](https://github.com/qinmingyu4-bot/school-helper/tree/f1d7f3c6c1c3edf9f00483baf65d1d33bbf503b6)，代码备份分支 `codex/backup-step32g-f1d7f3c6`。仅供撤回分支改动。无法用它恢复用户数据 |
| 公开版、私测版 | [202584b3](https://github.com/qinmingyu4-bot/school-helper/tree/202584b30a379cd677bd7bd52db96dcd57f585f9) 和 [39a326ea](https://github.com/qinmingyu4-bot/school-helper/tree/39a326ea14d3195cee3aee73807dcc5471046479)。Git 基线，运行包、功能开关和工作台签收需现场核实 |
| 最新兼容基线 | [c5426a36](https://github.com/qinmingyu4-bot/school-helper/tree/c5426a36b18f812b5f9e89be64abd4080f28a88a)，[完整检查](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589340930)。必须保留在独立分支。旧配对中的 afb9de9c、8d62241a 已停用 |
| 整改代码候选 | [548a927a](https://github.com/qinmingyu4-bot/school-helper/tree/548a927a49925e8e364919128ef2e02607dc8a05)，[完整检查](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589346821)、[双引擎与双向归档](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589346794)、[文档协作](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589346784)。包含 64 项正式目录。后续手册归档提交不改变程序 |
| 仅供验证的私测组合 | [498a5efa](https://github.com/qinmingyu4-bot/school-helper/tree/498a5efa70c6a0a41d1f3a437be90b703b8005af)，[完整检查](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589356193)、[文档协作](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589356202)。保留 70 项原私测目录。任务文件不同，严禁充当正式版或其回退目标 |

候选、兼容基线和私测组合分别运行 1,536、1,533、1,551 个测试，三套结果独立统计。三套均无失败、取消、跳过或待办，另各通过 12 项发布规则测试。每次重新打包须对最终版本重跑。通过的测试覆盖指定场景，无法推导所有设备和用户均无故障。

## 01　32A 备份和恢复

1. 源码先保留旧分支。当前备份需在停止写入后生成，核查环境、主库、资料文件、导入和创作文件、空间和权限。在全新目录恢复当次备份。预检与恢复限时、残缺或校验失败时禁止安装。发现主库损坏，禁止自动重启写入进程。
2. 修复启动失败时自动回填外置资料的问题。新旧两端都能读取资料引用，改为保留现有格式、先核验备份及当前库。切换前比较数据库、资料读取、备份和部署脚本。[同一故障前后实测](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589232701)中，旧脚本出现两项反例，修后 18 项通过。模拟探测失败后的新增记录与引用逐字节相符，原外置文件可读，备份仍保留切换前状态。
3. [旧代码写入与双向交接](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589415752)使用合成会员、聊天、课程、笔记和资料，先后恢复两次并检查跨账号隔离。产生第二条消息后，旧快照不能通过首次接入核对。真实加密异机备份、密钥可用性、完整增量、实际数据规模与停机时限仍须现场核验。不得把任何用户资料或生产统计上传到仓库。

## 02　32B 防止同类问题复发

[回归登记表](module-map.md)由 24 条扩至 33 条。登记检查同时验证编号完整、测试文件和启用的具名测试。加入主库损坏、恢复后探活、回答末段、表格流式写入、收费说明、私测目录、受理重叠、外置资料引用和读取版本检查。登记检查和实际执行均保留。每次重跑 23F、23G、24、29、30、32 的归档与浏览器检查。

## 03　私测功能保留

旧报告 58 个文件。本轮[无写入试合并和树差异核对](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589415752)显示整包合并有 62 个冲突文件。新增 package.json、package-lock.json、public/privacy.html 和 tests/office-routes.test.js。没有把整包合并送入任一发布分支。采用当前整改版逐项适配，只有私测组合包含额外功能。下文列出逐文件去向。

- 正式目录保留 64 项。私测 70 项中，62 项逐字相同，first-visit-sign-in 与 stripe-plus-pass-checkout 仅来源提交不同，使用正式行为。
- 四项功能分开验证再组合。文件引用 [8d4cdf48](https://github.com/qinmingyu4-bot/school-helper/tree/8d4cdf48675f413984d65656d3550d498fa7abf6)，清单时间线和常驻截止红点 [e60aa085](https://github.com/qinmingyu4-bot/school-helper/tree/e60aa085aa921a5d0c18da7ea1fe57280d312278)，微信 [c6e1db48](https://github.com/qinmingyu4-bot/school-helper/tree/c6e1db4879f3117f3d27fc1dec3ea0c0475c4f99)。微信默认关闭，托管内测须符合资格。保留 sb-fix-03-role 历史记录与 beta-sample-courses 私测限定。核对可发布队列时只排除示例课，逐个核对其他 69 个编号。
- [隔离组合检查](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50588098934)覆盖双浏览器、两套 Linux Nginx、150 项目录与相关行为、草稿、日程、引用、入口、角色、支付及任务。最初一次拉取未挂分支的提交失败，补全引用再运行。组合原版 [df95b228](https://github.com/qinmingyu4-bot/school-helper/tree/df95b22874c71e162200b9820a5595a87a7f1095)、候选原版 [6b552747](https://github.com/qinmingyu4-bot/school-helper/tree/6b552747f6a25c0939b452661db8b2b52e3da7a3) 的应用、服务端及依赖与各自本轮修订一致。此次另复核恢复工具与文档。
- 正式放行前需取得实际工作台已验收、未验收及隐藏清单。首次打开可能触发导入，不能借此代签。按实际范围重建目标及专属回退版，核对配置与功能后再验。任何源分支变更都要重新比对。

## 04　旧客户端、旧后端和回退

旧网页可以先验证还能不能使用新后端。旧服务能否继续安全写入新格式是另一项检查。[两种浏览器](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589346794)以真实 1.41.1 的 public 资源连接临时新服务，验证已覆盖的输入、原始资料、日程、来源开关、权限和附件等路径。真机与长时间缓存仍待验。

**禁止把旧服务 1.41.1 直接接回新库。** 它没有新版停写回执。[合成数据回放](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589415752)确认三个反例，已删除的笔记可能被重新创建，别名请求可能被当成新任务，已取消的受理任务重试可能被错误排队。两个新版本都保留三项保护。之前的源码备份和历史配对不能替代当前兼容性试验。

1. **首次接入前。** 先验证线上运行包和备份可用。单独申请维护窗口，在入口冻结所有外部写入，应用内暂停只管整套题。核对单写进程、PM2 超时、排空关停、在途模型调用、费用和取消状态。在停写快照的隔离恢复副本上核对主库、附件、账本和所有增量。具体顺序见[切换手册](study-rollback.md)。首次接入未做现场演练时维持 HOLD。
2. **兼容切换。** c5426a36 与 548a927a 之间核对 21 条关键路径，包括受保护读写逻辑、部署与备份工具和依赖。两份归档分别跑 5 项交叉读取，覆盖本地及内存模拟数据库。[升级、主动回退、启动探测失败各三轮](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589415752)共 9 次，每次 20 题完成，模拟费用回执 9 条，未知金额记录 0 条。另做 [PM2 正常与强制退出试验](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50588098934)，强制终止时阻断并保持暂停。
3. **发生故障。** 保留最新库、文件、费用凭据及新增记录，单独处理代码。两端只在回复显示、流式处理和相应记录等存在差异。若撤回这些改动，恢复版本也会失去本轮末段修正。两端共用任务或存储逻辑出错时，暂停受影响写入、保全现场，单独修复并重建兼容配对。切勿把旧库覆盖到现有库，切勿同时启动两个写进程。
4. **恢复服务前。** 校验进程确已停止、目标提交、备份、当前数据源与环境。再核对本机健康、推送、数据库模式和网页脚本。若缺少证据，保持外部停写，禁止放量。另验登录、读写、上传、任务和账务。解锁前逐笔核对增量。

### 新发现的并发和文档问题

- [20 题再次提交超时](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50587597295)及[观察到两次保存入口](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50587478275)触发[控制时序复现](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50587905431)。任务可能在名额释放结束前报告停止。现在等续期和释放结束再注销。后台轮询与请求重叠时，同一任务和同一重试轮次共用受理，保留主动重试、取消和底层并发校验。不能从原日志认定唯一原因或重复扣费。[每版 12 轮验证](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50588004776)后重新选取配对，未延长超时。
- [WebKit 返回文件库超时](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50588269005)发生于卡片已出现后再次点击。列表可能先显示缓存，再替换卡片。补强测试等待刷新完成并独立读取已保存正文，随后保留真实点击、正文和草稿断言。[WebKit 连跑 5 轮和 Chromium 协作回归](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589021186)均通过。未认定真实设备丢失数据，真机快速点按和切网仍需验证。
- [PDF 核查](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50589529876)逐页对照第 140–180 页文字和链接，保留原记录，仅更新总页码。第 181–186 页检查文字、边界、链接及两个版本号。早先按手册编号索引独立补录 PDF 出错，现按实际文件页序校验。

## 05　隐私与收费

修复候选隐私页中英文和会员购买提示。明确区分测试支付和真实扣款，提示一次性购买、手动续费和确认金额。未改变收款开关、价格或权益。商户只读核对可以确认账号和通道状态，仍须核对前端实际展示、数据去向及回调。现场验收需核对两种语言、真实模式、可见人群、币种、税费、30 天与 120 天期限。在受控测试商户分别测银行卡和支付宝成功、失败、取消、重复、延迟、退款、争议、对账和一次发放。不得用真实付款补测。

## 06　额度剩约 36% 的中断

[三个可复现的流式异常](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50586745391)包括两类有效完成回执之后断线被错误判为中断，以及正文末段缺失。修复后仅当完整答案以已显示文字开头时补齐差额。缺少完成信号、明确失败、取消或不完整时继续报错。提示先看原对话，未新增自动请求或更改额度、模型和定价。

两次历史反馈仍分别待查。按环境、时间、请求编号和已脱敏的上游状态对应浏览器断线、任务、落库、预留与结算。证据不足时记录未知，不把剩余比例当成故障原因，不自动补扣或重发。若历史证据已过期，保留未归因结论，并对下一次获准观测的事件独立核对。

## 07　真实模型与上传

[样本包 26 个文件校验及笔记专项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50588098934)已过。样本与评分表分离，先在学习区和分栏做盲测，核对多份讲义、同名资料、漏讲、图表、扫描件、公式、原文页码和引用，覆盖刷新、中断、继续、停止及重试。记录实际采用的文件范围、答案质量、预期与实付。遗漏、假引用、异常收费、跨账号内容或重复任务都须停止。先满足质量，再比较成本。没有真实付费模型结果，不作质量和费用验收结论。

## 08　现场恢复、真实高峰和 Safari

隔离环境已核对三轮存储分段、入口恢复、双浏览器、笔记和进程切换。现场仍需在同版本核对高峰及匹配平峰的登录、学习区、日程、笔记请求量、分段耗时、失败、积压与丢样。真机覆盖旧标签、离开一段时间再返回、重开 Safari、断网切换、缓存、草稿、Docs 和停止恢复。备份在授权隔离环境还原，核对增量、时间和容量。不得从合成负载外推线上表现。第 12 步仍暂停，第 28 步不自动迁库。

## 09　五项依赖告警

同一表格压缩链。[第一套升级](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50586592970)虽清除提示却使流式工作簿写入失败，已弃用。保留 ExcelJS 4.4.0 与 archiver 5.3.2，仅将 archiver-utils 下的 glob 固定到 15.0.9。[定向复测](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50586890410)核查实际匹配和过滤、权限、公式、样式、流式写入、重新读取、导入导出及构建。此次全量和运行依赖审计均零提示，最终包须重新审计。

## 统一验收与后续

本轮按 1.41.1 之后的 MINOR 候选 1.42.0 考虑，包含分栏、资料完整性和任务恢复等新能力。[范围清单](../release-plan.json)共 20 项。既有版本标记早于后续修改，发布前须按实际基线和最终范围重做版本、依赖、缓存键、发布规则及兼容版本核查，任何检查不通过继续暂停。按[统一验收表](final-acceptance.md)单独记录证据、负责人及时间。任何部署仍须另获授权，若获准，每次切换立即、30 分钟后和下一真实高峰分别复查。未部署导致的缺项继续逐项追踪。

## 直接合并冲突的逐文件处理

范围为 548a927a 与 39a326ea 在临时树中的冲突。比对 498a5efa 与 548a927a 的实际文件，私测版有 44 个差异文件，其中 16 个在以下冲突范围内。其余 46 个冲突文件保持整改版。此表反映所选内容，原分支的直接合并冲突仍在。

| 序号 | 路径 | 隔离组合采用的内容 |
| --- | --- | --- |
| 1 | `.github/workflows/office-browser.yml` | 保留整改版 |
| 2 | `CHANGELOG.md` | 保留整改版 |
| 3 | `README.md` | 保留整改版 |
| 4 | `docs/private-beta.md` | 保留整改版 |
| 5 | `docs/regression-baseline.md` | 保留整改版 |
| 6 | `lib/ai-costs.js` | 保留整改版 |
| 7 | `lib/ai-usage.js` | 保留整改版 |
| 8 | `lib/chat-file-library.js` | 在整改版基础上适配私测功能并联测 |
| 9 | `lib/class-note-imports.js` | 保留整改版 |
| 10 | `lib/course-notes.js` | 保留整改版 |
| 11 | `lib/creative-service.js` | 保留整改版 |
| 12 | `lib/database.js` | 在整改版基础上适配私测功能并联测 |
| 13 | `lib/google-oauth.js` | 保留整改版 |
| 14 | `lib/local-backup.js` | 保留整改版 |
| 15 | `lib/private-beta.js` | 在整改版基础上适配私测功能并联测 |
| 16 | `lib/study-context.js` | 保留整改版 |
| 17 | `lib/study-grounding.js` | 保留整改版 |
| 18 | `lib/study-jobs.js` | 在整改版基础上适配私测功能并联测 |
| 19 | `lib/study-recovery.js` | 保留整改版 |
| 20 | `package-lock.json` | 保留整改版 |
| 21 | `package.json` | 保留整改版 |
| 22 | `public/admin-usage.js` | 保留整改版 |
| 23 | `public/app.js` | 在整改版基础上适配私测功能并联测 |
| 24 | `public/course-notes.js` | 保留整改版 |
| 25 | `public/daily-checklist.js` | 在整改版基础上适配私测功能并联测 |
| 26 | `public/i18n-en.js` | 在整改版基础上适配私测功能并联测 |
| 27 | `public/index.html` | 在整改版基础上适配私测功能并联测 |
| 28 | `public/landing.html` | 保留整改版 |
| 29 | `public/login-entry.js` | 在整改版基础上适配私测功能并联测 |
| 30 | `public/login.html` | 在整改版基础上适配私测功能并联测 |
| 31 | `public/plus-plans.js` | 保留整改版 |
| 32 | `public/privacy.html` | 在整改版基础上适配私测功能并联测 |
| 33 | `public/settings.js` | 在整改版基础上适配私测功能并联测 |
| 34 | `public/study-composer.css` | 保留整改版 |
| 35 | `releases/beta-updates.json` | 保留私测 70 项原目录 |
| 36 | `server.js` | 在整改版基础上适配私测功能并联测 |
| 37 | `tests/ai-costs-ui.test.js` | 保留整改版 |
| 38 | `tests/ai-costs.test.js` | 保留整改版 |
| 39 | `tests/alipay-ui.test.js` | 保留整改版 |
| 40 | `tests/auth-continuity.test.js` | 保留整改版 |
| 41 | `tests/backup-schedule.test.js` | 保留整改版 |
| 42 | `tests/browser/notes-background-import.cjs` | 保留整改版 |
| 43 | `tests/browser/office-collaboration.cjs` | 保留整改版 |
| 44 | `tests/browser/step03-browser.cjs` | 保留整改版 |
| 45 | `tests/class-note-imports.test.js` | 保留整改版 |
| 46 | `tests/coadmin-plus.test.js` | 保留整改版 |
| 47 | `tests/course-notes.test.js` | 保留整改版 |
| 48 | `tests/database.test.js` | 保留整改版 |
| 49 | `tests/deployment.test.js` | 保留整改版 |
| 50 | `tests/fixtures/office-ai.js` | 保留整改版 |
| 51 | `tests/login-http.test.js` | 保留整改版 |
| 52 | `tests/membership.test.js` | 保留整改版 |
| 53 | `tests/navigation-loading.test.js` | 在整改版基础上适配私测功能并联测 |
| 54 | `tests/office-http.test.js` | 保留整改版 |
| 55 | `tests/office-routes.test.js` | 保留整改版 |
| 56 | `tests/private-beta.test.js` | 保留整改版 |
| 57 | `tests/regression-role-quota.test.js` | 保留整改版 |
| 58 | `tests/release-queue.test.js` | 保留整改版 |
| 59 | `tests/server.test.js` | 保留整改版 |
| 60 | `tests/study-context.test.js` | 保留整改版 |
| 61 | `tests/study-jobs-http.test.js` | 保留整改版 |
| 62 | `tests/study-jobs.test.js` | 在整改版基础上适配私测功能并联测 |
