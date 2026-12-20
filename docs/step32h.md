# 32H　部署前验收、故障演练和未签收事项

**2026-12-20 · HOLD。仅完成下列隔离验证。两个服务均未部署，未发起付款、真实模型请求或对线上数据的读写。** 此记录接续 [32G](step32g.md)，取代其当前版本和回退组合。实际运行版本、真实工作台状态和业务验收仍需独立证据。

[工程整改执行手册](engineering-remediation.md) · [第 187–190 页](step25-acceptance.pdf#page=48) · [统一验收](final-acceptance.md) · [故障处置](study-rollback.md)

## H1　锁定来源与撤销范围

| 对象 | 源码及测试 | 使用边界 |
| --- | --- | --- |
| 开始前 | [6315f7c0](https://github.com/qinmingyu4-bot/school-helper/tree/6315f7c0f4e45a301d0973f2da2bc46b17a6b210)，已核对 `codex/backup-32h-6315f7c0` | 只用于恢复整改前的源码。需要撤销时从备份另建修正分支、复核差异并重测，保留原历史 |
| 两个发布分支的 Git 基线 | main [202584b3](https://github.com/qinmingyu4-bot/school-helper/tree/202584b30a379cd677bd7bd52db96dcd57f585f9)，private-beta [39a326ea](https://github.com/qinmingyu4-bot/school-helper/tree/39a326ea14d3195cee3aee73807dcc5471046479) | 不能仅凭分支指认机器上的服务。均不得直接接管新版库 |
| 公开候选及兼容回退版 | [fb6e3b09](https://github.com/qinmingyu4-bot/school-helper/tree/fb6e3b095c54fee967d4f1fd964af334636371f9) [1,548 项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592724190)，[89c8a4e4](https://github.com/qinmingyu4-bot/school-helper/tree/89c8a4e463dafd4202c8cd1d768ff6a0f9f84cd1) [1,545 项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592718337) | 仅供配对演练。公开版本目录 64 项 |
| 私测候选及兼容回退版 | [d3bf730b](https://github.com/qinmingyu4-bot/school-helper/tree/d3bf730bef98b2356feafc79444ef0c2adf4266c) [1,584 项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593157511)，[83823eeb](https://github.com/qinmingyu4-bot/school-helper/tree/83823eeb829fb00f97bd3bda3521b651274c69f5) [1,581 项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593149322) | 仅私测，保留 70 项。绝不跨环境使用 |

以上数字为四个程序快照各自的 Node 套件，均无失败或跳过。下方专项包含已统计的测试，不能相加。归档新增的停写恢复测试另列。源码备份不包含用户数据。历次提交可追溯，32G 及更早的回退组合停止使用。

## H2　先复现恢复缺口，再核对第二批写入

1. [修正前的七个反例](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592050487)。导入文件和生成文件在源端或副本被等长更改、配置变化、导入归属及任务数异常。此前校验不足以可靠拦住。现在独立还原后和启用前均核对停写状态、主库、配置摘要、文件内容及导入信息。导入重新排队后再核对实际内容。发生漂移必须维持暂停。[第一轮](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592190458)、[边界复查](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592456980)、[修订后的 70 项与登记回归](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592610748)。
2. [首轮联合还原](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593011976)和[重复验证](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593079290)。用[同一个测试](../tests/restore-stopped-state.test.js)在新目录写入两位合成用户各 161 条同一时刻的消息，分三页与完整结果逐条比对。各追加一条消息、费用记录后再备份。两批分别是 322 和 324 条，两套程序读取一致，旧快照不能当作当前副本。验证错用另一账号的游标遭拒、消息及笔记等不串户、会员等级、文档版本、外置资料及生成文件可读、账目与原库一致。恢复目录不能覆盖已有目录，业务还原不带运行配置，任务在副本从工作中变为排队，原件不变。
3. 平时使用当前代码运行该测试。双版本复验时，将已核对的同环境回退归档解到隔离目录，令 `STUDY_ROLLBACK_ROOT` 指向该目录，再执行 `node --test tests/restore-stopped-state.test.js`。另用项目完整套件、Linux 代理和登记场景复查。两次还原都是合成数据，不能证明正式备份可用。

## H3　保留旧页面，实测回退及回退失败

- [原故障](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592113748)。打开旧页面后才加载资源，1.41.1 与候选互换时每方向 8 个入口资源有 6 个缺失，兼容组合每方向缺 4 个。现在核验原始脚本、样式的实际字节并保留有指纹的旧资源。[四方向各 8/8](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592327040)，检查内容、缓存验证及陌生地址仍为 404。[容量与冲突保护](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592402881)。目录最多 64 个文件、64 MiB，另留 128 MiB 空间。运行维护人员在每次切换前复查旧标签需求和容量，不能为腾空间强删仍被引用的文件。
- [七组联合演练](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592761818)。独立 Git 工作区、回环地址和隔离 PM2 进程，执行实际切换与备份脚本。安装系统配置的特权步骤用替身，探活失败通过改变探测结果注入。Linux Nginx 另测。按顺序让升级探测失败、正常升级、回退探测失败、正常回退。每轮新增一份可读的合成 PDF，当前库依次有 2、3、4、5 份，四次快照各自恢复 1、2、3、4 份，逐一核对原始内容。保持单写入进程，旧入口资源仍可读。未复现真实主机的网络、流量和安装权限。
- 同组还以旧版写入两轮，验证现行两端可读。升级、回退、启动失败各 3 轮，每次 20 道完成，9 份回执，未知状态为零。反向重放证明旧版缺少停写凭据，可能发生重复处理、已删除笔记重现或已取消任务再次入队。强制终止未确认时不得抢占。兼容回退只撤销差异，可能失去流式回答和费用处理修复。共享故障保留当前数据，在隔离副本向前修复。
- [双向归档与服务兼容](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592724339)、[旧客户端专项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593440944)。在 Chromium 和 WebKit 上验证旧页面配候选、旧页面配回退版、新页面配回退版。[文档协作](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592724309)与[性能回归](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592724230)通过。浏览器内核测试不能代替真机。

## H4　保留私测功能并区分两条回退路径

- [第一次清点及私测专项](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593199606)发现整支试合并数量从 62 变为 64，清点停止。[前后清单比对](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593440944)定位新增的 `lib/backup-imports.js` 和 `scripts/deploy-release.sh`。[修正后逐文件复核](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593482324)要求与 32G 原清单加上述两个文件精确相等，并逐字核对两套候选中这些文件及配套恢复工具。其余去向见 [32G 逐项记录](step32g.md)。共同目录的两处提交来源差异保留，私测多出的 6 个 ID 均在，150 项功能与 34 项私测保护复测通过。整支合并仍有冲突，没有采用整包覆盖。
- 私测版另外通过两种浏览器、新旧页面、独立恢复、双向交接和 Linux 的 37 条登记回归。[托管退出复测](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592658304)覆盖清除访问状态与草稿。[旧服务启动反例](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592300741)中只剩 1 门的示例课程变成了 3 门。[修正私测校验](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592960382)要求保留示例课初始化标志。只能拿私测专用的组合和验证工具验收，不能跳过现网签收。
- [旧页面和候选服务](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592173331)、[旧页面和旧服务对照](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50592390108)均发现旧脚本可能让迟到响应抹掉刚输入的学习目标。新页面已保护。存量标签不会自动换脚本，切换前提醒先另存未提交的目标和草稿，确认保存再主动重开。禁止强刷。须留一个旧标签在真实设备上复查。

## H5　跨步骤功能及版本检查

- 联合演练覆盖 37 条登记回归、Linux 代理、三时区、三轮存储检查、26 份专项样本核验、笔记重存与转换、23F 资料完整性、23G 分栏、24 请求追踪、29/30/32 恢复路径。断网和任务专项重复执行。依赖检查在本次锁定版本报告 0 项，后续按最终依赖重新检查。不能据此判定实际回答质量、真实扣费或所有终端均无故障。
- 首轮规则检查误把新增维护要求当作旧规则改变。修订为旧规则逐字保留、追加内容与起始整改版一致，两段分别核对。[重查规则及负例](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593079290)。按当前 main 核对 1.41.1 到 1.42.0 的 MINOR 提案及 [21 项范围](../release-plan.json)通过。手动发布检查仍正确拒绝当前历史，最后修改 package.json 的提交 afb9de9c 的父版本已是 1.42.0，后面还有应用改动。未改发布策略、未跳过检查、未签发最终包。
- [手册校验](https://github.com/qinmingyu4-bot/school-helper/actions/runs/50593646376)保留前 47 页正文与链接，仅更新总页数。两种解析器核对新增四页，逐页渲染检查正文边界与链接。手册第 187–190 页是补册文件第 48–51 页。

## H6　放行前后分别补证

[按责任人逐项签收](final-acceptance.md)。**未在本轮取得的证据均保留空白。** 运维在发布前锁定真实运行包、唯一写入进程、主机停写能力、加密异机备份、真实规模恢复与增量对账、历史峰平数据。业务核实真实工作台，支付复核商户状态、中英文提示及沙盒闭环。AI 专项保留回答、扫描件、公式图表、跨资料引用、真实费用、断网恢复和约 36% 余额两次中断的事件核对。以质量优先，不删资料、不降质量换成本。

先用真实设备隔离验证返回、网络变化与旧标签。范围签收后，按最新基线制作最终版本和匹配回退包，重验缓存、部署脚本、版本规则、兼容和全量测试。任何发布分支、候选、配置或范围变化都使相关旧签收失效。两个环境分别授权。获准切换后立即、30 分钟后、下个真实高峰各核入口、增量、账务和稳定性。未通过不放量，不继续依赖本次切换的工作。
