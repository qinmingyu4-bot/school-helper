# 第 13 步 · 历史资源清单与修复复查

2026 年 12 月 15 日。按原审查报告第 3、6 页重建。只核对依赖，未改动或删除 54 个文件。正式发布仍暂停。

## 对照范围

- 原报告版本 `ef83d02`，正式服部署基线 [202584b](https://github.com/qinmingyu4-bot/school-helper/actions/runs/49323352430)，测试服部署基线 [39a326e](https://github.com/qinmingyu4-bot/school-helper/actions/runs/49299414267)，整改候选 `0c69e52`。四份清单路径及文件内容完全一致。三份工作副本分别核过 926、952 和 970 个 Git 文件。
- 复查时对各提交运行 `git ls-tree -r <提交> -- public`。按 public 顶层脚本和样式文件名筛选 `patch|fix|hotfix|rescue|router`，得到 53 个 JS 和 1 个 CSS。递归忽略大小写会额外匹配 PDF 字体 FoxitFixed，4 个字体均排除。用 Git 文件对象号核对内容。
- 对每个版本搜索完整文件名、动态加载器、运行时路径拼接、全局停用标记、测试、预览脚本、运维脚本、部署工作流和历史记录。匹配时区分 `hotfix.js` 与带前缀的文件。三个版本各有 11 个 HTML，均未直接引用名单中的文件。检查 `public/office-loader.js`、`public/push-notifications.js` 及名单外的 `public/student-navigation-master.js`。
- 运行中的 4 个入口由 `lib/static-assets.js` 合并 JS、CSS。独立 HTTP 核对每版 21 个页面请求、6 条跳转、8 个资源包和 26 项样式关联资源。模拟学生与协管账号，不访问用户数据。请求图与打包结果未命中候选文件。直接探测时 54 条旧地址均可返回内容。未读取生产访问日志，不能据此判定外部直链无人使用。
- `Dockerfile` 将 public 整体打包，`scripts/check.js` 递归检查 JS 语法，两者均不能证明某个文件已在页面中执行。按 README 的说明，`.github/legacy-workflows` 是历史归档，不随当前工作流自动执行。表中「归档」仅统计提及文件名的旧工作流文件数。当前发布脚本、活动工作流和测试未直接引用这些文件名。

## 浏览器验证边界

本机浏览器未能启动，转到 GitHub 隔离环境运行测试。独立验证分支仅含测试与工作流，不合入发布版本。[首轮记录](https://github.com/qinmingyu4-bot/school-helper/actions/runs/49446118669)中，外层文字断言未覆盖成绩组件的 Shadow DOM，测试端外层工具栏还可能令该断言误通过。WebKit 另记录一次通知流连接异常。改为在成绩组件及独立成绩页都核对可见标题，等待学生页面的通知流建立再离开，不屏蔽报错。

[复测记录](https://github.com/qinmingyu4-bot/school-helper/actions/runs/49446610092)覆盖 Chromium、WebKit 各 3 份原始代码快照，每组记录 19 个访问或操作点，含学生和协管登录、8 个导航目标、返回与直达。每组均看到 8 个资源包，未请求历史名单中的文件，未出现脚本异常或非 API 静态资源错误。没有复现通知异常。该测试使用模拟账号、标准应用模式，停用 Service Worker。无法代替旧客户端访问记录、真机挂起、真实商户或实际部署验证。

## 逐项处置

三份被查快照的处置相同。保留 19 个，其中 13 个有旧代码或工具指向，另 6 个自身会加载其他文件。待查 35 个，其中 7 个仅有停用标记，28 个仍有实现。确认可直接移除 0 个。表中的入向和出向路径以仓库根目录为准，页面直接引用均为 0。所有待查项继续原样保留。

| 编号 | 路径 | 处置 | 入口或证据 | 归档 |
| --- | --- | --- | --- | ---: |
| 01 | `public/admin-boundary-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 02 | `public/admin-console-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 03 | `public/admin-invite-user-map-hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 04 | `public/admin-refresh-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 05 | `public/admin-scroll-fix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 06 | `public/assistant-typing-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 07 | `public/classmate-chat-bubble-fix.js` | 保留 | 被引用于 `public/student-core-router.js:33`、`public/student-navigation-master.js:31`、`public/student-page-shell-fix.js:25` | 1 |
| 08 | `public/classmates-add-feedback-hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 09 | `public/classmates-patch.js` | 保留 | 被引用于 `public/student-page-shell-fix.js:23` | 1 |
| 10 | `public/classmates-performance-patch.js` | 保留 | 被引用于 `public/student-core-router.js:34`、`public/student-navigation-master.js:32`、`public/student-page-shell-fix.js:26` | 1 |
| 11 | `public/classmates-request-patch.js` | 保留 | 被引用于 `public/student-core-router.js:32`、`public/student-navigation-master.js:30`、`public/student-page-shell-fix.js:24` | 2 |
| 12 | `public/developer-access-fix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 4 |
| 13 | `public/email-reply-patch.js` | 保留 | 被引用于 `public/student-core-router.js:42`、`public/student-navigation-master.js:40`、`public/student-page-shell-fix.js:32` | 0 |
| 14 | `public/google-auth-patch.js` | 保留 | 加载 `stable-pages-router.js:151` | 4 |
| 15 | `public/hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 16 | `public/layout-fix.css` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 17 | `public/layout-fix.js` | 保留 | 被引用于 `repair-system-status.js:149`。自身仅写停用标记 | 15 |
| 18 | `public/math-readable-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 19 | `public/navigation-final-fix.js` | 保留 | 加载 `studybridge-direct-pages.js:6` | 1 |
| 20 | `public/no-course-notice-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 21 | `public/page-restore-patch.js` | 待查 | 只写停用标记 `__studybridgePageRestorePatch`，未见读取 | 0 |
| 22 | `public/profile-fields-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 23 | `public/profile-onboarding-fix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 2 |
| 24 | `public/profile-onboarding-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 25 | `public/profile-page-patch.js` | 保留 | 被引用于 `public/student-navigation-master.js:15` | 0 |
| 26 | `public/profile-school-overview-hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 27 | `public/rescue-router.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 28 | `public/rescue.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 29 | `public/sbid-policy-hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 30 | `public/schedule-dashboard-patch.js` | 保留 | 被引用于 `public/student-core-router.js:50`、`public/student-navigation-master.js:49`、`public/student-page-shell-fix.js:39`、`scripts/schedule_completion_hotfix.py:301` | 1 |
| 31 | `public/schedule-notification-patch.js` | 保留 | 被引用于 `public/student-core-router.js:51`、`public/student-navigation-master.js:50`、`public/student-page-shell-fix.js:40`、`scripts/schedule_completion_hotfix.py:316` | 1 |
| 32 | `public/schedule-patch.js` | 保留 | 被引用于 `public/student-core-router.js:49`、`public/student-navigation-master.js:48`、`public/student-page-shell-fix.js:38`、`scripts/schedule_completion_hotfix.py:71,72` | 1 |
| 33 | `public/school-community-patch.js` | 保留 | 被引用于 `public/student-core-router.js:25`、`public/student-navigation-master.js:22`、`public/student-page-shell-fix.js:17` | 4 |
| 34 | `public/school-datalist-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 35 | `public/sidebar-direct-router.js` | 保留 | 加载 `studybridge-direct-pages.js:6` | 4 |
| 36 | `public/sidebar-role-boundary-hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 37 | `public/six-zone-router-equalizer.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 38 | `public/stable-pages-router.js` | 保留 | 被引用于 `public/google-auth-patch.js:151`。自身仅写停用标记 | 0 |
| 39 | `public/student-core-router.js` | 保留 | 按路由加载 8 个文件，见本文件第 341 行 | 0 |
| 40 | `public/student-final-router.js` | 待查 | 只写停用标记 `__studybridgeStudentFinalRouterShim`，未见读取 | 0 |
| 41 | `public/student-nav-hardening-patch.js` | 保留 | 加载 `studybridge-direct-pages.js:17` | 2 |
| 42 | `public/student-navigation-hotfix.js` | 待查 | 只写停用标记 `__studybridgeNavigationHotfix`，未见读取 | 1 |
| 43 | `public/student-navigation-rescue-v2.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 44 | `public/student-navigation-rescue.js` | 待查 | 只写停用标记 `__studybridgeStudentNavigationRescue`，未见读取 | 0 |
| 45 | `public/student-page-shell-fix.js` | 保留 | 按路由加载 9 个文件，见本文件第 272 行 | 0 |
| 46 | `public/student-sidebar-force-router.js` | 待查 | 只写停用标记 `__studybridgeForceRouter`，未见读取 | 0 |
| 47 | `public/student-stable-router.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 1 |
| 48 | `public/study-attachment-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 2 |
| 49 | `public/study-chat-bottom-fix.js` | 待查 | 只写停用标记 `__studybridgeLegacyStudyBottomPatchDisabled`，未见读取 | 2 |
| 50 | `public/study-scroll-hardening-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 2 |
| 51 | `public/studybridge-rescue.js` | 待查 | 只写停用标记 `STUDYBRIDGE_LEGACY_RESCUE_DISABLED`，未见读取 | 1 |
| 52 | `public/studybridge-tools-hotfix.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |
| 53 | `public/system-status-patch.js` | 保留 | 被引用于 `repair-system-status.js:168,173` | 6 |
| 54 | `public/us-school-library-patch.js` | 待查 | 未查到具名入口，需核对旧网址和兼容调用 | 0 |

## 第 14 步之前

先查表内 21、40、44、46 号。四个文件只写停用标记，无其他具名引用或对应旧工作流。优先核对 21 号 `page-restore-patch.js` 的旧链接与支持中的客户端。44 号与 43 号 v2 不能互换。旧页面仍可直连，缺乏依据时保持原状。归档工作流、兼容版本或当前分支变更后重查。

只有排除实际依赖才可在隔离分支试删一项。对照构建、入口资源、旧链接、缓存重开、登录、导航、课程、聊天、日程和工具。出现 404、空白、功能退化或新增脚本错误，撤回该独立提交并复测。程序回退不覆盖数据库。

## 复查前 11 步

正式服基线至整改候选涉及 95 个文件，增加 7,353 行，删除 253 行。业务与基础功能增加 1,478 行、删除 179 行，其中 850 行在 7 个新模块。测试净增 5,029 行，文档 379 行，工具及配置 393 行。没有把这些数值当作复杂度评分。

| 位置 | 证据与取舍 | 跟进时点 |
| --- | --- | --- |
| `public/app.js` 净增 130 行 | 草稿存储已独立。多个位置更新发送按钮，需保留语音、停止回答、取消整套题及发送状态未知的差异。 | 第 15 步核对规则，第 18 步处理异步页面状态。 |
| `server.js` 净增 21 行 | 需保留服务端校验。任务列表第 12 条以后仍要返回活跃任务。 | 第 21 步以接口对照测试保护。 |
| `lib/study-jobs.js` 净增 151 行 | 结果读取、复核草稿已独立。作答前与提交前都需再次核对资料版本，避免期间的替换。请求查重和存储层并发保护均保留。 | 第 15 步可共用判定函数，两次独立读取仍保留。 |
| `public/study-tasks.js`、`lib/study-job-store.js`、`server.js` 与首次切换脚本 | 运行态枚举早已有多处。补充了前端和切换程序的终态判断。隔离测试对照 4 种运行态、5 种终态、1 种未知值，前端和首次切换程序都拒绝未知值。 | 第 15 步优先核对同义规则。离线程序要能独立运行。 |
| `lib/backup-imports.js` 与 `public/upload-limits.js` | 备份工具独立运行，保留独立上限。合成数据 50 MiB 上传和备份清点均接受。多 1 字节时声明、实际流和备份均拒绝。 | 调整上限时同测两端及旧快照。 |
| `lib/study-review-draft.js` 与 `scripts/verify-study-bootstrap.js` | 支持旧草稿、已取消任务与历史费用核验。费用不明时继续拦截切换。 | 只有旧任务、备份恢复和支持的回退程序不再依赖且双向演练通过，才评估退役。 |

## 预览缺陷及未决项

1. 三份快照的本地介绍页预览都可打开隐私页，但请求 `/privacy.css?v=1.2.2` 得到 404。应用自己的页面与样式返回 200。复用已有预览资源清单，只补一个静态路径。新增测试先复现 404 再通过，同时确认本地预览仍拒绝 `/app.js` 和 `/api/me`。修复后重跑候选副本的 170 个 HTTP 请求，未见资源缺失。回退只需撤销预览清单的这一项并重新检查预览。未改托管页面或收费功能。
2. 正式版 `public/privacy.html` 的第 8 节和英文支付段落仍写仅测试、不实际收费。与负责人说明的收款状态不一致。请在统一发布前单独核实实际收款范围和对外说明，同步检查中英文。当前未查线上商户、发起交易或修改条款。

<a id="step14"></a>

## 第 14 步 · 旧链接验证未通过，保留 21 号（2026 年 12 月 15 日）

上表为第 13 步快照。本次以 `8965e38` 为基线，追溯到旧版 `public/index.html` 第 540 行加载的 `public/layout-fix.js` 曾请求 `/page-restore-patch.js`。三个版本的引用见下表。提交 `2c2ac1f` 移除了加载，`6c17f21` 将脚本改为停用标记。现有入口未发现主动调用。尚无证据证明今天仍有用户请求它或遇到页面故障。

| 历史提交 | 加载器行号 | 版本参数 |
| --- | --- | --- |
| `45787d2` | 261 | `?v=20261005-1` |
| `ce1b43e` | 367 | `?v=20261006-2` |
| `6210dc9` | 449 | `?v=20261007-3` |

仅在一次性副本模拟 21 号缺失。三个旧地址及无参数地址逐一用 GET、HEAD 和带 If-None-Match 的 GET 请求。移开前各返回 200、200、304，移开后全部返回 404。触发停止条件后立即放回原文件，重新启动隔离服务，各地址状态、缓存标记及内容恢复一致。没有提交删除或新增替代路由。

- 原文件 80 字节，Git 对象 `659cec72baace51f1582340adebea40b1c749059`。恢复后核对全部 971 个受版本控制的文件。public 文件数 439 → 438 → 439，清单数 54 → 53 → 54。
- 恢复后 126 项专项测试通过，检查 493 个脚本及入口和版本。170 个 HTTP 请求与基线一致，覆盖 21 个入口、6 次重定向、8 个资源包、26 个样式关联资源及 54 个历史地址。使用本机隔离应用与合成身份，未模拟真机挂起或访问线上日志。恢复通过，删除验收仍未通过。
- 40、44、46 号也发现历史引用，分别见 `ad092e5`、`059e36f`、`1e830ed`。均保留，未试删。前端入口模块下次调整或重新讨论清理时，先明确支持的旧版本范围，核对可用的汇总访问记录与缓存重开。无法排除依赖时继续保留。暂停扩大清理，尚未进入第 15 步。
- 另查到 `docs/rollback/appjs-1.1.26.gz.b64` 严格解码失败，引用仅在归档工作流。该旧文件不能用作恢复依据，若要启用须从可信版本重新取得并实测。当前配套回退候选仍为 `f698b9f`。本次未切换程序、恢复数据库或部署。

[回到整改计划与第 31A 步](engineering-remediation.md)
