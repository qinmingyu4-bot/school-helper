# StudyBridge 模块与回归目录

按用户遇到问题的位置查表。先确认负责保存状态的模块，再检查入口和对应测试。维护责任按模块划分，表中给出首选回归用例。新增入口或调整状态归属时，同一提交更新对应行和行为测试。

主服务的页面分流由 `server.js` 的 serveStatic 处理，接口由同文件的 routeApi 分派。应用脚本 `public/app.js` 的 loadPage 和 render 组织切页和显示。下表只列各功能自己的职责，接口仍在服务端独立校验身份和数据归属。

## 页面入口与身份

| 场景与入口 | 状态依据 | 维护位置与边界 | 回归测试 |
| --- | --- | --- | --- |
| 首页 / 与介绍页 `public/landing.html` | 当前会话决定去向，回访标记只提示登录 | `server.js` 保留书签参数和授权回调，`lib/production-entry.js` 处理旧端口 | `tests/page-entry.test.js`、`tests/production-entry.test.js` |
| 体验课程 /sample-course 与 `public/sample-course.html` | `public/sample-course-content.js` 的示范资料及访问参数 | `public/sample-course.js` 管理访客演示，账号示范课由 `lib/sample-courses.js` 独立创建 | `tests/page-entry.test.js`、`tests/sample-courses.test.js` |
| 隐私页 `public/privacy.html` 与本地介绍预览 | 页面及 `public/privacy.css`，预览服务有独立公开清单 | `scripts/landing-preview.js` 只开放预览资源，保持账号接口关闭 | `tests/static-assets.test.js` |
| 登录 /login 与 `public/login.html` | 服务端账号、会话和登录尝试记录 | `public/login-entry.js` 处理轻量入口，`lib/login-attempts.js` 限制重试。有查询参数时检查完整入口 | `tests/login-entry.test.js`、`tests/login-http.test.js` |
| 验证邮件、密码与 Google 登录 | 账号绑定、验证记录和会话有效性 | `lib/email-verification.js` 与 `lib/google-oauth.js` 分开验证，`lib/security.js` 处理凭据 | `tests/email-verification-http.test.js`、`tests/account-security.test.js` |
| 工作区 /app 与 `public/index.html` | 当前会话、页面参数、最新导航请求 | `public/app.js` 拒绝过期响应，`public/mobile-navigation.js` 保留移动导航行为 | `tests/auth-continuity.test.js`、`tests/navigation-loading.test.js`、`tests/mobile-navigation.test.js` |
| 个人资料、语言与外观 | 资料和外观随账号保存，语言为浏览器偏好 | `public/settings.js`、`public/appearance.js` 与 `public/i18n.js` 分开维护 | `tests/settings.test.js`、`tests/appearance.test.js`、`tests/i18n.test.js` |
| 开发者、协管、会员与邀请码 | 有效角色、会员时效和协管共享月度名额 | `public/admin-page.js` 负责页面，`lib/account-roles.js`、`lib/membership.js`、`lib/coadmin-plus.js` 分别决定角色、权益和授予额度 | `tests/page-views.test.js`、`tests/regression-login-roles.test.js`、`tests/regression-role-quota.test.js` |
| 主站进入测试站 /testing_server | 主站签发的一次性凭据、有效角色及两站独立会话 | `lib/beta-entry.js`、`lib/beta-sign-in.js` 与 `lib/private-beta.js` 处理跳转、兑换和准入。isBetaStaffRole 仅比较角色 | `tests/private-beta.test.js`、`tests/regression-hosted-roles.test.js` |

## 学习区与 AI 任务

| 场景与入口 | 状态依据 | 维护位置与边界 | 回归测试 |
| --- | --- | --- | --- |
| 课程目录与归档查询 | 当前会话的账号、课程字段和首个 archived 参数 | `server.js` 分派 GET，`lib/course-directory.js` 处理请求和只读查询，`lib/database.js` 负责范围与存储分页，`lib/sample-courses.js` 仅为私测活动列表补建示例 | `tests/course-directory.test.js`、`tests/api-compatibility.test.js`、`tests/private-beta.test.js` |
| 课程、主聊天、历史与切换 | 账号、课程、对话编号及消息记录 | `public/app.js` 的 loadStudyHistory 复核预取结果，`public/course-conversations.js` 区分对话，`lib/database.js` 保存历史 | `tests/conversations-http.test.js`、`tests/navigation-loading.test.js`、`tests/study-progress-reentry.test.js`、`tests/browser/study-progress-reentry.cjs`、`tests/browser/study-switch.cjs` |
| 输入、听写、附件与发送 | 当前对话的草稿和发送状态，已提交消息以服务端记录为准 | `public/study-drafts.js` 负责草稿隔离、未确认提交编号和待重选附件数量，`lib/study-chat-writes.js` 在重选后改走普通对话前核对原任务和别名，`public/office-study.js` 管理分栏内存中的提交编号，`public/app.js` 的 studySubmissionBlocked 共用发送条件，停止操作单独处理 | `tests/study-composer.test.js`、`tests/study-dictation.test.js`、`tests/study-drafts.test.js`、`tests/browser/study-progress-reentry.cjs`、`tests/browser/office-study.cjs` |
| 上传、查找课件与来源定位 | 文件所属课程、资料版本、原始页和附件归属 | `lib/material-files.js` 维护文件，`lib/study-index.js` 生成索引，`lib/study-source-preview.js` 定位依据 | `tests/course-uploads-http.test.js`、`tests/study-source-preview.test.js` |
| 聊天回复、模拟考试和总结 | 消息流、试卷及对应对话记录 | `public/chat-stream.js` 解析事件边界，`lib/ai-reply-stream.js` 统一判断上游文本是否完成，`lib/practice-exam.js` 维护试卷，`lib/study-chat-summary.js` 生成总结 | `tests/chat-stream.test.js`、`tests/server.test.js`、`tests/study-chat-summary.test.js` |
| 整套题排队、列表与轮询 | 任务编号、请求别名、状态和修订号 | `lib/study-dispatch.js` 按账号和已有占用排序，`lib/study-jobs.js` 复核版本与槽位，保存失败时经 `lib/study-results.js` 单独延后，`lib/study-job-store.js` 控制并发写入，`lib/study-job-status.js` 定义服务端状态，`public/study-tasks.js` 分开管理页面轮询与在途写入，校验回执与查询结果，`public/app.js` 只更新变化的消息与进度 | `tests/study-dispatch.test.js`、`tests/study-queue-quality.test.js`、`tests/study-job-store.test.js`、`tests/study-job-dedup.test.js`、`tests/study-tasks.test.js`、`tests/study-task-order.test.js`、`tests/study-progress-view.test.js`、`tests/browser/study-progress-retention.cjs` |
| 作答、复核与资料变更 | 计划中记录的资料版本、独立复核和已确认的分题结果 | `lib/study-jobs.js` 在作答前与写入前重读资料，`lib/study-verification.js` 复核，`lib/study-results.js` 读取有效结果 | `tests/study-jobs.test.js`、`tests/study-verification.test.js` |
| 中断、重启、停止与继续 | 批次归属、复核草稿、已完成答案和费用记录 | `lib/study-recovery.js` 与 `lib/study-review-draft.js` 处理恢复，复核草稿不能计为最终答案。`lib/study-jobs.js` 和 `lib/study-results.js` 只补存已完成回复，争议费用阻止重派 | `tests/study-dispatch.test.js`、`tests/study-job-partial-resume.test.js`、`tests/study-cancellation.test.js`、`tests/study-job-accounting.test.js` |
| 学习模式、强度与模型路由 | 当前权益、思考档位和任务要求 | `public/study-thinking.js` 维护档位，`lib/ai-routing.js` 选择模型，执行时仍需核验权益 | `tests/study-modes.test.js`、`tests/ai-routing.test.js`、`tests/study-jobs.test.js` |
| 练习、错题与复习计划 | 课程主题、测验记录、考试日期和可用时间 | `lib/learning-loop-store.js` 保存进度，`lib/learning-loop.js` 与 `lib/review-planner.js` 处理练习和排期 | `tests/learning-loop-http.test.js`、`tests/product-completion.test.js` |

## 日程、工具与交流

| 场景与入口 | 状态依据 | 维护位置与边界 | 回归测试 |
| --- | --- | --- | --- |
| 日程导入、修改和今日清单 | 已确认的日程项、完成时间和所属时区 | `public/schedule-page.js` 负责页面，`lib/schedule-management.js` 维护变更，`public/schedule-calendar.js` 与 `public/daily-checklist.js` 展示同一批记录 | `tests/page-views.test.js`、`tests/regression-schedule.test.js`、`tests/daily-checklist.test.js`、`tests/schedule-floating-time.test.js` |
| 成绩页 `public/grades.html` 和工作区成绩规划 | 账号的成绩计划、课程规则及原文依据 | `public/grade-loader.js` 在工作区按需加载，`public/grade-planner.js` 展示，`lib/grade-planner-service.js` 处理规则，`lib/grade-planner-store.js` 持久化 | `tests/grade-loader.test.js`、`tests/grade-opening.test.js`、`tests/grade-planner-http.test.js` |
| 成绩预览 `public/grade-planner-preview.html` | 预览浏览器的本地数据，识别结果待确认 | `scripts/grade-planner-preview.js` 仅供回环预览，`public/grade-planner-preview.js` 独立保存预览状态 | `tests/grade-preview-http.test.js` |
| 课堂笔记、文件导入与批注 | 课程文档、原文件、页码、批注版本和导入任务 | `public/course-notes.js` 编辑，`lib/course-notes.js` 保存，`lib/class-note-imports.js` 处理导入 | `tests/course-notes-http.test.js`、`tests/regression-learning-flow.test.js`、`tests/backup-imports.test.js` |
| 文档、表格、演示与协作 | 项目权限、文档修订和未提交草稿 | `public/office-loader.js` 按需加载，编辑源在 `client/office-editor.mjs`，写入由 `lib/office-service.js` 处理 | `tests/office-startup.test.js`、`tests/office-http.test.js`、`tests/office-collaboration.test.js` |
| Office 文件和公式 | 文件内容、工作表坐标、公式和样式 | `lib/office-import.js`、`lib/office-formulas.js`、`lib/office-export.js` 分别处理读入、重算和导出 | `tests/office.test.js`、`tests/office-content-revision.test.js` |
| 创作工具与 CheatSheet | 所选课程、生成任务、文件及印刷参数 | `public/tools-page.js` 负责页面，`public/creative-tools.js` 保存输入，`lib/creative-service.js` 管理任务，`lib/cheatsheet-pdf.js` 核验打印结果 | `tests/page-views.test.js`、`tests/creative-tools.test.js`、`tests/creative-http.test.js`、`tests/cheatsheet-print.test.js` |
| 社区、同学和私聊 | 社区范围、关系、会话成员、消息和已读位置 | `public/classmates-page.js` 负责页面，`lib/community-store.js`、`lib/classmate-store.js` 和 `lib/direct-message-store.js` 分管内容、关系与私信 | `tests/page-views.test.js`、`tests/community-store.test.js`、`tests/classmates-store.test.js`、`tests/direct-message-store.test.js` |
| 推送和未读提醒 | 已授权设备订阅、账号时区与未读记录 | `lib/push-service.js` 投递，`public/push-worker.js` 响应通知，`public/classmate-notifications.js` 控制页内提示 | `tests/push-worker.test.js`、`tests/classmate-notifications.test.js` |
| 邮箱助手、通知与日程确认 | 邮箱授权、提取结果和待确认的变更版本 | `lib/mailbox-service.js` 读取，`lib/mailbox-changes.js` 校验目标，`public/mailbox-assistant.js` 展示确认操作 | `tests/mailbox-http.test.js`、`tests/mailbox-ui.test.js`、`tests/product-completion.test.js` |
| 帮助与反馈 | 帮助资料、用户提交和投递状态 | `lib/product-help.js` 维护帮助，`lib/feedback-store.js` 保存反馈，`lib/feedback.js` 处理通知 | `tests/product-help-http.test.js`、`tests/feedback.test.js` |

## 收费、存储与运维

| 场景与入口 | 状态依据 | 维护位置与边界 | 回归测试 |
| --- | --- | --- | --- |
| 购买、回调与会员到账 | 已验证的渠道事件、订单和权益有效期 | `lib/billing-service.js` 与 `lib/alipay-service.js` 核验各自渠道，`lib/billing-store.js` 持久化。模拟回调不能代替商户沙盒 | `tests/billing-http.test.js`、`tests/alipay-http.test.js` |
| AI 额度、成本与后台图表 | 个人用量、调用账本和官方账单分列 | `lib/ai-provider-result.js` 将文本完成条件同时用于个人额度和服务成本判定，`lib/ai-usage-store.js` 与 `lib/ai-cost-store.js` 分开保存记录，`lib/ai-official-costs.js` 读取账单，`public/admin-usage.js` 统一 UTC 日标签 | `tests/ai-usage-http.test.js`、`tests/ai-cost-reconciliation.test.js`、`tests/ai-costs-ui.test.js` |
| 数据读写和空间配额 | 运行时选择的存储、已提交版本和文件占用 | `lib/database.js` 接入 `lib/local-store.js` 或 `lib/aws-dynamodb.js`，配额由 `lib/storage-quota.js` 核算 | `tests/data-integrity.test.js`、`tests/storage-quota.test.js` |
| 资源打包、缓存和旧链接 | 入口引用顺序、资源内容摘要和旧地址兼容记录 | `lib/static-assets.js` 生成资源包，`scripts/check.js` 做构建检查，退役依据见 `docs/legacy-assets.md` | `tests/static-assets.test.js`、`tests/web-performance.test.js` |
| 待发布清单与发布检查 | 两端已部署清单、主站验收记录和候选版本 | `lib/release-queue.js` 对照清单，`scripts/check-release-policy.py` 核验发布计划。验收标记不能触发发布 | `tests/release-queue.test.js`、`tests/test_release_policy.py` |
| 健康、备份与恢复 | 存储健康、备份清单、摘要和隔离恢复结果 | `lib/service-health.js` 监测，`lib/local-backup.js` 和 `scripts/release-backup.js` 负责备份。恢复必须另验新增数据 | `tests/health-http.test.js`、`tests/local-backup.test.js`、`tests/release-backup.test.js` |
| 中断切换和程序回退 | 任务、费用和当前快照，适配版本见 `docs/study-rollback.md` | `lib/study-transition.js` 协调停收与恢复，`scripts/verify-study-bootstrap.js` 复用持久化检查。历史前端归档只供查证 | `tests/study-transition.test.js`、`tests/legacy-archive.test.js` |
| 停止服务与接管 | 在途请求、后台写入、本次关停回执、PM2 退出状态 | `server.js` 和 `lib/service-drain.js` 排空业务。`lib/study-transition.js` 在排空后回执，`scripts/study-transition.js` 与 `scripts/deploy-release.sh` 在升级和失败回退前核查，异常不启动下一进程 | `tests/service-drain.test.js`、`tests/backup-schedule.test.js`、`tests/deployment.test.js`、`tests/performance/study-handover.cjs` |

## 历史演示的边界

根目录 `index.html` 与 `app.js` 属于单独的静态演示。三份笔记试验页 `previews/StudyBridge_Compact_Notes.html`、`previews/StudyBridge_Scroll_Bidirectional.html` 和 `previews/StudyBridge_Scroll_Feedback_Trial.html` 不在主服务公开目录内。第一份供 `scripts/desktop-notes-preview.cjs` 生成桌面预览，见 `tests/course-notes-preview.test.js`。其余演示不能用来判断正式入口是否正常。

## 旧故障与回归用例

例如，隐私页有内容却没有样式时，先分清主服务与本地预览。查看上表「隐私页」的公开清单。执行 `node --test --test-name-pattern="local landing preview" tests/static-assets.test.js`，检查返回的样式地址、状态码和类型，确认账号接口仍关闭。文件存在也可能返回 404，不能只查目录。

| 编号 | 症状或风险 | 维护位置 | 测试文件 | 用例全名 |
| --- | --- | --- | --- | --- |
| R01 | 隐私页样式在预览中返回 404 | `scripts/landing-preview.js` | `tests/static-assets.test.js` | local landing preview serves the privacy page styles and keeps non-preview routes closed |
| R02 | 旧书签请求已停用脚本时返回 404 | `lib/static-assets.js` | `tests/static-assets.test.js` | older entry links still return the disabled shims and validate cached copies |
| R03 | 旧归档拼接后内容损坏 | `docs/rollback/appjs-1.1.26.gz.b64` | `tests/legacy-archive.test.js` | archived 1.1.26 frontend matches the four original segments without executing it |
| R04 | 切页后旧请求覆盖当前页面 | `public/app.js` | `tests/navigation-loading.test.js` | late study responses cannot overwrite courses or redraw a newly edited profile |
| R05 | 弱网下重复提交登录 | `public/login-entry.js` | `tests/login-entry.test.js` | cold sign-in accepts SB ID, blocks duplicate submissions and confirms the session |
| R06 | 重试时重复解题或重复写入 | `lib/study-jobs.js` | `tests/study-jobs.test.js` | failed questions retry without re-solving completed questions; repeated acceptance does not duplicate uploads/messages |
| R07 | 换课件后仍按旧资料派发 | `lib/study-jobs.js` | `tests/study-jobs.test.js` | a source changed after planning blocks dispatch before the first answer call |
| R08 | 答题中换课件后仍接受旧引用 | `lib/study-jobs.js` | `tests/study-jobs.test.js` | source edits during model execution prevent stale citations from being accepted |
| R09 | 发送后切回课程出现重复问答 | `public/app.js` | `tests/study-progress-reentry.test.js` | history before acknowledgement retains the saved pair, its files and a separate identical prompt |
| R10 | 旧回执让正在返回的完成进度被忽略 | `public/study-tasks.js` | `tests/study-progress-reentry.test.js` | a stale acknowledgement keeps the in-flight completion read for the same saved job |
| R11 | 新建回执将用户拉回已离开的对话 | `public/app.js` | `tests/navigation-loading.test.js` | a late creation cannot redirect a different page, chat, visit or account |
| R12 | 删除后重读目录并缓存已删历史 | `public/app.js` | `tests/navigation-loading.test.js` | deleting the current chat reads the directory once and never caches deleted history again |
| R13 | 切走后附件读取或发送失败留下空白消息 | `public/app.js` | `tests/study-drafts.test.js` | failed attachment or POST while away removes only the original pending pair |
| R14 | 快速返回后旧轮询再次查进度或显示落后结果 | `public/study-tasks.js` | `tests/navigation-loading.test.js` | a quick return to Study invalidates both the previous timer and its in-flight poll |
| R15 | 离开时丢失停止或重试的操作状态 | `public/study-tasks.js` | `tests/study-task-order.test.js` | pausing during a retry or cancel keeps the write unique and refuses a pre-write snapshot |
| R16 | 返回后历史加载失败，任务卡停止按钮没有发出请求 | `public/study-tasks.js` | `tests/navigation-loading.test.js` | the cached task can still be stopped once if history fails on return |
| R17 | 长讲义进入真实请求结构时被遗漏 | `lib/study-context.js` | `tests/study-upload-integrity.test.js` | 23F exam mode carries the entire course through the actual streaming request |
| R18 | 分栏把正文中的章节误判成指令 | `public/office-study.js` | `tests/study-upload-integrity.test.js` | 23G Docs streams retain Study uploads and classify lecture references only in the question |
| R19 | 流式出错缺请求号或泄露内部错误 | `lib/request-trace.js` | `tests/request-trace.test.js` | real HTTP and streaming failures are traceable without logging private input or returning raw errors |
| R20 | 一份结果读取失败导致其他用户无法完成 | `lib/study-jobs.js` | `tests/study-job-isolation.test.js` | a missing result defers Alice's settlement while Bob completes three sets, then resumes without re-solving |
| R21 | 两次不同内容的提交互相覆盖 | `lib/study-jobs.js` | `tests/study-job-dedup.test.js` | conflicting submissions never borrow a reply or overwrite another staged input |
| R22 | 分栏展示半条回答为完成 | `public/office-study.js` | `tests/office-study.test.js` | Docs never treats partial streams or service errors as a finished response |
| R23 | 关闭提示并分批重选时丢掉原编号 | `public/study-drafts.js` | `tests/study-drafts.test.js` | unconfirmed attachment retries survive notice dismissal and incremental reselection |
| R24 | 未实际恢复本次备份就切换代码 | `scripts/release-backup.js` | `tests/deployment.test.js` | a corrupted rehearsal copy prevents installation and preserves the original snapshot and service |
| R25 | 主库受损后自动重启 | `scripts/deploy-release.sh` | `tests/deployment.test.js` | live data corruption after preflight leaves the writer stopped and admission paused |
| R26 | 旧版未通过健康校验就恢复接单 | `scripts/deploy-release.sh` | `tests/deployment.test.js` | recovery requires a healthy predecessor with the expected database and frontend before resume |
| R27 | 完整终帧仍只显示部分回答 | `lib/ai-reply-stream.js` | `tests/chat-stream.test.js` | terminal response restores only an exact missing suffix without replaying deltas |
| R28 | 依赖替换导致流式工作簿写入失败 | `package.json` | `tests/office-routes.test.js` | streaming workbook archive reopens with formulas, cached answers and styles |
| R29 | 隐私页中英文混淆测试与实际扣款 | `public/privacy.html` | `tests/static-assets.test.js` | local landing preview serves the privacy page styles and keeps non-preview routes closed |
| R30 | 内测示例课程误计为可发布项 | `lib/release-queue.js` | `tests/release-queue.test.js` | read live deployments on subsequent checks and distinguish missing evidence from empty |
| R31 | 请求与轮询重叠时保存两次 | `lib/study-jobs.js` | `tests/study-jobs.test.js` | an accepting job has only one question writer when polling overlaps the request |
| R32 | 失败回退改写主库里的外置资料引用 | `scripts/deploy-release.sh` | `tests/deployment.test.js` | failed activation preserves external material references and new writes byte for byte |
| R33 | 两版读法不同仍停写切换 | `lib/material-files.js` | `tests/deployment.test.js` | changed private material reader blocks the switch before stopping the writer |
| R34 | 外置文件变化却放行切换 | `scripts/release-backup.js` | `tests/deployment.test.js` | a changed external file blocks activation and restart while preserving the increment |
| R35 | 启动失败后旧页面拿不到脚本 | `scripts/stage-client-assets.js` | `tests/deployment.test.js` | old and new entry scripts both survive an activation failure |
| R36 | 未认识的旧资源被覆盖 | `scripts/stage-client-assets.js` | `tests/deployment.test.js` | unrecognized assets abort before stopping the writer without touching existing files |
| R37 | 还原后导入任务归属错误 | `lib/backup-imports.js` | `tests/local-backup.test.js` | a damaged requeued import cannot publish a daily restore |

## 修改时怎么检查

1. 新页面放入对应场景，写明状态来自哪里、谁负责保存、怎样复现和验证。修复旧故障时先增加会失败的行为测试，再登记编号和用例全名。保留原编号。用例重命名要同步更新表格。新增时同步更新 tests/module-map.test.js 的最后保留编号，标准测试会拒绝缺号和已停用的用例。
2. 安装锁定的开发依赖后运行 `npm run check`。脚本 `scripts/check-entry-assets.js` 从公开目录所有 HTML 查找本地引用和关联样式中的字体、图片。脚本 `scripts/check-module-cycles.js` 使用已有的 esbuild 解析根目录及 lib、public、client、scripts 内的 JS、CJS、MJS。本地循环会列出完整路径。第三方包、打包产物和测试代码不参与模块关系判断。
3. 运行 `npm test`。目录测试 `tests/module-map.test.js` 检查入口、维护路径和登记的具名测试声明。登记项采用顶层 test 直接声明和固定名称，便于定位误删、改名或停用。功能结果以真实执行的断言为准。资源和模块检查本身的反例见 `tests/entry-assets.test.js` 与 `tests/module-cycles.test.js`。发布规则另由 Python 测试执行。
4. 运行时拼接的地址、全局变量依赖、加载顺序以及是否允许访问，仍要用接口和浏览器验证。任何一项失败先定位原因，保留既有回归检查。目录仅列已登记的故障和风险，持续补充。

## 工作区样式归属

先看页面自己的样式，再查主题和屏幕宽度。修改单个页面时，优先在该页已有规则中改动。通用按钮、卡片、双栏布局和工作区外框保留在 `public/workspace-base.css`。主题配色仍由 `public/appearance.css` 和 `public/display-modes.css` 处理。

| 页面 | 首选维护文件 | 本次合并的内容 | 容易漏查的场景 |
| --- | --- | --- | --- |
| 日程 | `public/schedule-import.css` | 旧列表行、子项和窄屏布局放在一起，标题和说明共用长词换行规则 | 录入长标题，检查时间、按钮和窄屏换行。月历仍由 `public/schedule-calendar.css` 负责 |
| 同学 | `public/classmates.css` | 沿用联系人列表、聊天面板和消息气泡已有布局，保留联系人上边距与本人消息对齐，移除申请行的重复换行规则 | 好友申请、未读提示、本人和对方消息、图片及滚动。浅深色选中态仍经过工作区主题规则 |
| 工具 | `public/workspace-refinements.css` | 工具选项卡的排列、换行和间距归在一处，与社区选项卡共用按钮伸缩设置。创作面板不再指定导航换行 | 窄屏笔记页由 `public/course-notes.css` 单独控制横向滚动。检查活动项、焦点和禁用按钮 |
| 后台 | `public/admin.css` | 状态网格与其窄屏规则一起迁移。用户和邀请码行使用现有管理容器列宽，保留长文本换行与子项最小宽度 | 宽屏和窄屏下的健康状态颜色、长邮箱、邀请码与操作按钮。分别检查管理员和协管视图 |
| 学习区 | `public/study-composer.css` | 主应用和示例课共用输入区尺寸，保留定位和附件字号。移除旧的 72 和 84 像素发送按钮最小宽度，消息流继续负责等待动画 | 正常发送、等待、停止、附件、软键盘和示例课。触屏控件与平板规则分别查看输入区和 `public/tablet-layout.css` |

`public/index.html` 与 `public/sample-course.html` 沿用原样式清单，`lib/static-assets.js` 按入口顺序打包。不要单独回退基础样式。按页面将来源文件和接收文件一起恢复，再重建并复测受影响的入口。若多批修改共用同一文件，应按提交逆序回退，避免覆盖其他批次。这里仅涉及静态样式，无需恢复数据库。

静态检查覆盖样式解析、入口引用、模块边界和部分窄屏规则。验收时还需在实际浏览器核对上表场景，尤其关注移动端和深色模式。
