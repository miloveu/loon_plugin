# Loon 插件：论坛每日登录领积分（网吧三国 583go + 死性不改BBS clxp）

两个站都是 Discuz! 论坛，没有独立签到插件，积分靠**每日登录活跃 + 每日任务（天天打卡类）**。
网吧三国已验证 Cookie 自动加分。CLXP 经 2026-12-21 对照确认：手机/电脑浏览、刷新、仅新建会话都不会增加“每天登录”，真正提交账号密码登录后才加分（当天 12:14:39 新增金币 +1、经验 +5）。因此 v22 增加可选的 CLXP 账号密码登录模式；v23 增加登录 30x 跳转跟随和每跳 Set-Cookie 合并，避免落地响应才下发 auth/saltkey 时误报失败；v24 修正新版对象参数覆盖 manual 标记的问题，手动入口通过 $script.name 识别，不再受自动重试上限影响。两个参数留空时保持原 Cookie 模式。v20/v21 的严格登录态校验、Cookie 去重、Set-Cookie 合并、sid 诊断和最多 3 次自动重试仍保留。

## 文件（共 2 个）

| 文件 | 作用 |
|---|---|
| `daily-signin.plugin` | Loon 插件本体：Cookie 抓取（http-request）+ 每日定时签到（cron）+ 手动运行入口（generic）+ 直连规则 + MITM |
| `forum-signin.js` | 二合一脚本：http-request 身份抓 Cookie；cron/generic 身份执行每日登录领任务 |

## 安装

1. 把两个文件上传到 GitHub 仓库的 `583goclxp/` 子目录（本例为 `miloveu/loon_plugin`，main 分支）；
2. Loon → 配置 → 插件 → 安装插件，粘贴：
   ```
   https://raw.githubusercontent.com/miloveu/loon_plugin/main/583goclxp/daily-signin.plugin
   ```
3. 首次安装按提示安装并信任 Loon 根证书（Loon → 配置 → 证书 → 生成/安装；
   iOS 设置 → 通用 → VPN与设备管理 → 安装描述文件；设置 → 通用 → 关于本机 →
   证书信任设置 → 打开 Loon CA 的完全信任开关）。

## CLXP 账号密码模式（v22 起）

先在插件参数中留空即可，不影响当前 Cookie 模式：

1. Loon → **配置** → **插件** → 点击 **论坛积分**；
2. 进入该插件的 **参数** 页面；
3. 找到 **CLXP 用户名（可留空）** 和 **CLXP 密码（可留空）**；
4. 暂时不填，返回即可。以后需要自动加分时，再同时填写 CLXP 的登录用户名和密码；
5. 保存后运行 **手动签到测试**，确认通知显示“CLXP 账号密码登录成功”和“本次登录新增‘每天登录’记录”。

规则：

- 用户名、密码**同时填写**才启用真实登录；任意一个留空就继续使用 Cookie 模式；
- 583go 始终使用 Cookie 模式，不受这两个参数影响；
- 脚本通知和日志不会输出账号密码；
- **密码会以明文保存在 Loon 插件参数中**，输入框不提供专用密码遮罩，请勿截图或分享含参数的配置；
- 如果 CLXP 要求验证码或安全验证，脚本会明确失败，需要先在浏览器完成一次登录。

## 首次抓取 Cookie（每站一次）

1. 保持 Loon 开关开启；
2. Safari 打开 `http://www.583go.com/` 登录，登录后再点开一两个页面 → 弹「网吧三国 Cookie 已保存」；
3. 同样登录 `https://www.clxp.net.cn/` → 弹「死性不改BBS Cookie 已保存」。

> 注意：脚本只保存**非空** `auth=`/`saltkey=` 的登录 Cookie；游客 Cookie 不会保存。若更新后提示游客/失效，请打开抓取开关，退出并重新登录，再浏览一页覆盖旧缓存。

## 验证 / 手动运行

Loon → 首页 → 「脚本任务」→ 「手动签到测试」→ ▶ 运行，应弹出：

```
【网吧三国】✅ 每日登录成功（Cookie 来源: 抓取缓存）
【死性不改BBS】登录态正常（Cookie 来源: 抓取缓存，UID: 285），等待积分记录确认
积分记录：✅ 今日已有“每天登录”记录（无需重复加分）
```

「今日暂无可领取的任务」只是没有额外的任务可领，不等于积分一定已加分；死性不改BBS 的结果请看通知里的「积分记录：…」这一行。

## 日常使用

- 每天在 **8:30–19:00 之间的一个随机非整点时刻**自动执行并弹通知（时间由当天日期算出，
  同一天稳定、每天不同，分钟固定为 :03/:13/:23/:33/:43/:53 之一，绝不为整点），
  不需要 Loon 主开关以外的任何操作；
- **为什么这样设计**：cron 表达式不支持"随机时刻单次触发"，所以 cron 设为白天
  **每小时的 6 个非整点分钟各触发一次**（:03/:13/:23/:33/:43/:53），脚本内部按日期算出当天的
  随机目标时刻，未到点/今天已签到就静默跳过（不通知），到点后的第一次触发才真正签到，
  当天最后一次触发为兜底保证当天必签——成功时**每天只签一次**，且时间点每天不一样、不是整点；若某站未确认加分，当天最多自动重试 3 次，避免一次误报成功后整天不再尝试，也避免频繁刷请求；
- 想立刻补签或测试：用「手动签到测试」入口，不受随机时刻限制，随时可点；
- 通知出现「❌ Cookie 已失效」时，用 Safari 重新登录该网站一次即可
  （Discuz Cookie 一般可用几周到几个月）。

## Cookie 抓取开关

插件自带一个参数开关：**Loon → 配置 → 插件 → 点击本插件 → 「Cookie 抓取开关」**。

- 两个站的 Cookie 都抓取成功后，建议**关闭**它：两条抓取脚本（583go-Cookie、clxp-Cookie）
  会完全停用，浏览论坛时不再经过脚本拦截；
- **不影响**每天的随机自动签到和手动签到（它们独立于这个开关）；
- 哪天 Cookie 失效需要重新抓取：把开关**打开** → Safari 登录一次 → 看到「Cookie 已保存」→ 再关闭。

## 更新脚本的方法

1. 修改 `forum-signin.js` 上传到仓库；
2. 把 `daily-signin.plugin` 里所有 `?v=N` 的 N 加 1（强制 Loon 刷新脚本缓存）；
3. 上传 plugin，Loon 中删除并重装插件。

## 插件内容速览

```ini
[Script]
http-request ^https?:\/\/(www\.)?583go\.com  script-path=…/583goclxp/forum-signin.js?v=24,tag=583go-Cookie,…
http-request ^https?:\/\/(www\.)?clxp\.net\.cn script-path=…/583goclxp/forum-signin.js?v=24,tag=clxp-Cookie,…
cron "3,13,23,33,43,53 8-19 * * *" then script(…/forum-signin.js?v=24, {${clxp_username}, ${clxp_password}}) with tag="每日登录领积分",…
generic then script(…/forum-signin.js?v=24, {${clxp_username}, ${clxp_password}}) with tag="手动签到测试",…

[Rule]
DOMAIN-SUFFIX,583go.com,DIRECT
DOMAIN-SUFFIX,clxp.net.cn,DIRECT

[MITM]
hostname = www.583go.com, www.clxp.net.cn, 583go.com, clxp.net.cn
```

## 排查备忘（本次踩过的坑）

1. **插件 `[Script]` 必须用 Loon 官方语法**（`http-request <正则> script-path=…`），
   Surge/QX 风格的 `名字 = type=http-request, …` 会导致脚本数显示 0、完全不触发；
2. **http-request 脚本结尾必须 `$done({})`**（空对象 = 放行请求），
   无参 `$done()` 会断开连接，导致被匹配的网站白屏打不开；
3. **`$httpClient.get` 回调签名是 `(error, response, body)`**，成功时 error 为 null；
4. 脚本用 iPhone UA 访问 Discuz 会被返回**手机版页面**（无 formhash/退出链接），
   CLXP 必须同时在 URL 带 `mobile=no`（如 `forum.php?mobile=no`）并追加 Cookie `mobile=no`；只改 Cookie 仍可能返回手机版；
5. 国内站建议加 DIRECT 直连规则，避免走代理节点反而打不开；
6. Loon 会缓存远程脚本，更新 JS 后需递增 `?v=N` 并重装/更新插件。
