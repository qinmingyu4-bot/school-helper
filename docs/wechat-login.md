# 微信网页登录

在具备网页授权权限的公众号后台，将 StudyBridge 对外域名设置为网页授权域名。服务端使用 `APP_BASE_URL` 派生回调地址，例如 `https://studybridge.ink/api/auth/wechat/callback`。为每个实际使用的域名单独核对配置。

| 使用场景 | 服务端配置 |
| --- | --- |
| 微信群内打开网站 | `WECHAT_OA_APP_ID` 和 `WECHAT_OA_APP_SECRET` |
| 电脑浏览器扫码 | 已审核的网站应用的 `WECHAT_WEB_APP_ID` 和 `WECHAT_WEB_APP_SECRET`，以及下述跨端标识配置 |

若计划同时开放两个入口，请在首位用户注册前将公众号与网站应用关联到同一微信开放平台帐号，并为 `WECHAT_UNION_NAMESPACE` 指定该帐号专用的固定字符串。两端使用同一 UnionID 识别同一个人。公众号端在此模式下申请 `snsapi_userinfo`，仅使用身份标识。若未返回 UnionID，登录会提示配置问题。仅启用公众号且未设置该变量时，使用 `snsapi_base` 与该公众号独有的 OpenID。已有用户后切换标识模式或更换平台主体需要迁移身份映射，直接更改会影响已有用户登录。

应用密钥仅在服务端配置。登录和绑定均由用户点击发起。绑定邮箱使用现有 SMTP 投递六位验证码。独立测试站沿用原本的测试访问资格，已有测试用户先按原方式登录再绑定。

上线验收时，使用真实微信从群聊点开一份分享文档，通过授权后核对文档、账号与会员权益。用第二个既有账号验证重复绑定提示，同时用新账号验证可跳过邮箱、补绑邮箱并使用密码登录。如开放电脑扫码，用同一个微信在两个入口核对 SB ID。

测试服从仓库 Actions secrets `BETA_WECHAT_OA_APP_ID` 与 `BETA_WECHAT_OA_APP_SECRET` 读取测试号凭据，通过 SSH 写入测试服务专用的配置文件。微信内打开 `https://beta.studybridge.ink/beta/wechat`，首次选择主站账号并在账号安全中绑定，以后可直接选择微信登录。每次进入仍核对主站内测资格。
