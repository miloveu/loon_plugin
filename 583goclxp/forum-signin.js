// Loon 插件脚本（二合一）—— 论坛每日登录领积分
//   - 站点1: www.583go.com   (网吧三国)
//   - 站点2: www.clxp.net.cn (死性不改BBS)
//
// 同一份代码被插件以两种身份调用：
//   1) http-request 身份：Safari 登录论坛时抓取 Cookie（此时 $request 存在），存入 $persistentStore
//   2) cron 身份：每天定时登录论坛、领每日任务奖励（此时 $request 不存在）
//
// cron 身份的 Cookie 来源优先级：
//   1) 仓库 cookie_583go.txt / cookie_clxp.txt（可选，没上传就跳过）
//   2) http-request 抓取存入的 $persistentStore

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1";

const REPO_RAW = "https://raw.githubusercontent.com/miloveu/loon_plugin/main/583goclxp/";
const REPO_CDN = "https://cdn.jsdelivr.net/gh/miloveu/loon_plugin@main/583goclxp/";

const RESULT_OK = "__SITE_RESULT_OK__";
const MAX_AUTO_ATTEMPTS = 3;

const SITES = [
  {
    name: "网吧三国",
    key: "583go",
    host: "583go.com",
    home: "http://www.583go.com/forum.php",
    // 部分 Discuz 站点只在特定页面写入“每天登录”积分；首页访问后依次尝试这些页面。
    creditPaths: [],
    cookieFiles: [REPO_RAW + "cookie_583go.txt", REPO_CDN + "cookie_583go.txt"],
  },
  {
    name: "死性不改BBS",
    key: "clxp",
    host: "clxp.net.cn",
    // CLXP 必须同时带 URL 参数；只在 Cookie 里写 mobile=no 仍会返回手机版首页。
    home: "https://www.clxp.net.cn/forum.php?mobile=no",
    // Discuz 只在 session->isnew 时触发 daylogin 加分；该站长期复用旧 sid 会话，
    // 因此请求时剔除 __sid 会话 Cookie、保留 auth/saltkey，让服务端每天新建会话。
    freshSession: true,
    // clxp 实测：单纯 forum.php 不写“每天登录”记录，补充访问登录入口和个人中心。
    creditPaths: [
      "member.php?mod=logging&action=login",
      "home.php?mod=space&do=home",
      "home.php?mod=spacecp&ac=credit&showcredit=1",
    ],
    // 明确指向积分明细，避免 showcredit=1 的 302 跳转和模板差异影响校验。
    creditLogPath: "home.php?mod=spacecp&ac=credit&op=log&showcredit=1&mobile=no",
    cookieFiles: [REPO_RAW + "cookie_clxp.txt", REPO_CDN + "cookie_clxp.txt"],
  },
];

// ─────────────────── Cookie 抓取（http-request 身份） ───────────────────

function captureCookie() {
  const headers = $request.headers || {};
  // Loon 可能把同名 Cookie 请求头保留为数组；不能只取第一项，否则可能只剩 saltkey。
  const raw = headerValues(headers, "cookie").join("; ");
  const url = $request.url || "";

  if (!raw) {
    console.log("请求头无 Cookie @ " + url);
    return;
  }

  // 先去重再校验：Discuz 游客也可能有 auth=/saltkey=，空值/deleted 不能保存。
  const normalized = normalizeCookie(raw);
  if (!isLoginCookie(normalized)) {
    console.log("Cookie 无有效登录态（auth 为空、deleted 或缺失），跳过保存 @ " + url);
    return;
  }
  const site = SITES.find(function (s) { return url.indexOf(s.host) !== -1; });
  if (!site) return;

  const storeKey = site.key + "_cookie";
  const old = $persistentStore.read(storeKey);
  if (old !== normalized) {
    $persistentStore.write(normalized, storeKey);
    $notification.post(site.name + " Cookie 已保存", "", "登录态已更新，每日登录脚本可正常使用");
  }
  console.log(site.name + " Cookie 已捕获");
}

// 同名 Cookie 去重，避免浏览器不同路径留下的旧 auth/saltkey 混在一起。
function normalizeCookie(raw) {
  const map = {};
  const order = [];
  String(raw || "").split(";").forEach(function (part) {
    const eq = part.indexOf("=");
    if (eq < 1) return;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!name) return;
    if (!Object.prototype.hasOwnProperty.call(map, name)) order.push(name);
    // 重复请求头顺序可能变化；空值/deleted 不覆盖已经拿到的有效值。
    if (!isCookieValuePresent(value) && isCookieValuePresent(map[name])) return;
    map[name] = value;
  });
  return order.filter(function (name) { return isCookieValuePresent(map[name]); })
    .map(function (name) { return name + "=" + map[name]; }).join("; ");
}

// 在响应阶段合并 Set-Cookie，确保 auth 与 saltkey 来自同一次登录响应。
function captureResponseCookie() {
  const url = $request.url || "";
  const site = SITES.find(function (s) { return url.indexOf(s.host) !== -1; });
  if (!site) return;
  const headers = $response.headers || {};
  const setCookies = headerValues(headers, "set-cookie");
  if (!setCookies.length) return;

  const storeKey = site.key + "_cookie";
  const current = normalizeCookie($persistentStore.read(storeKey) || "");
  const map = {};
  const order = [];
  current.split(";").forEach(function (part) {
    const eq = part.indexOf("=");
    if (eq < 1) return;
    const name = part.slice(0, eq).trim();
    if (!Object.prototype.hasOwnProperty.call(map, name)) order.push(name);
    map[name] = part.slice(eq + 1).trim();
  });

  setCookies.forEach(function (headerLine) {
    // Loon 可能将多条 Set-Cookie 用换行拼成一个字符串；逐行解析，
    // 同时兼容标准的多条响应头数组和单行内逗号分隔的格式。
    String(headerLine).split(/\r?\n/).forEach(function (line) {
      const re = /(?:^|,)\s*([^=;\s]+)=([^;,\s]*)/g;
      let m;
      while ((m = re.exec(line))) {
        const name = m[1];
        const value = m[2];
        if (!Object.prototype.hasOwnProperty.call(map, name)) order.push(name);
        if (!isCookieValuePresent(value) && isCookieValuePresent(map[name])) return;
        map[name] = value;
      }
    });
  });

  const merged = order.filter(function (name) { return isCookieValuePresent(map[name]); })
    .map(function (name) { return name + "=" + map[name]; }).join("; ");
  if (!isLoginCookie(merged)) return;
  const old = $persistentStore.read(storeKey);
  if (old !== merged) {
    $persistentStore.write(merged, storeKey);
    $notification.post(site.name + " Cookie 已更新", "", "已同步登录响应中的最新 auth/saltkey");
  }
  console.log(site.name + " 响应 Cookie 已合并");
}

// ─────────────────── 每日登录领积分（cron 身份） ───────────────────

function httpGetDetailed(url, cookie) {
  return new Promise(function (resolve, reject) {
    $httpClient.get(
      {
        url: url,
        headers: {
          "User-Agent": UA,
          Cookie: cookie || "",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh-Hans;q=0.9",
          "Referer": url.replace(/\/[^/]*$/, "/forum.php"),
        },
      },
      // Loon/Surge 回调签名：function(error, response, body)，成功时 error 为 null
      function (error, response, body) {
        if (error) {
          reject(new Error(String(error) + " @ " + url));
        } else if (!response) {
          reject(new Error("无 HTTP 响应 @ " + url));
        } else {
          resolve({
            // 30x 跳转响应可以合法地带有空 Body；不能因此中断重定向流程。
            body: body || "",
            status: response && response.status ? response.status : 0,
            headers: (response && response.headers) || {},
          });
        }
      }
    );
  });
}

function httpGet(url, cookie) {
  return httpGetDetailed(url, cookie).then(function (r) { return r.body; });
}

// 真正提交登录表单；单独关闭自动跳转，以便读取登录响应下发的 auth/saltkey。
function httpPostDetailed(url, cookie, body, referer) {
  return new Promise(function (resolve, reject) {
    $httpClient.post(
      {
        url: url,
        body: body,
        timeout: 25000,
        "auto-redirect": false,
        "auto-cookie": true,
        headers: {
          "User-Agent": UA,
          Cookie: cookie || "",
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh-Hans;q=0.9",
          "Referer": referer,
          "Origin": "https://www.clxp.net.cn",
        },
      },
      function (error, response, data) {
        if (error) reject(new Error(String(error) + " @ " + url));
        else resolve({
          body: data || "",
          status: response && response.status ? response.status : 0,
          headers: (response && response.headers) || {},
        });
      }
    );
  });
}

function getArgumentValue(key) {
  if (typeof $argument === "string") {
    const m = $argument.match(new RegExp("(?:^|[?&])" + key + "=([^&]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  }
  if ($argument && typeof $argument === "object") {
    const value = $argument[key];
    return value === null || value === undefined ? "" : String(value).trim();
  }
  return "";
}

function clxpCredentials() {
  return {
    username: getArgumentValue("clxp_username"),
    password: getArgumentValue("clxp_password"),
  };
}

function responseLocation(headers) {
  return (headerValues(headers, "location")[0] || "").trim();
}

function resolveRedirectUrl(currentUrl, location) {
  if (!location) return "";
  if (/^https?:\/\//i.test(location)) return location;
  if (location.indexOf("//") === 0) return "https:" + location;
  if (location.charAt(0) === "/") return "https://www.clxp.net.cn/" + location.replace(/^\/+/, "");
  return currentUrl.replace(/[^/]*$/, "") + location;
}

// Discuz 登录常先返回 302，auth/saltkey 可能在落地页的 Set-Cookie 中才出现。
// 只跟随 CLXP 本站链接，避免把账号密码登录跳转到不可信的第三方地址。
async function followLoginRedirects(initialResult, initialUrl, cookie) {
  let result = initialResult;
  let currentUrl = initialUrl;
  let reqCookie = cookie;
  const statuses = [result.status];
  for (let i = 0; i < 5; i++) {
    if ([301, 302, 303, 307, 308].indexOf(result.status) === -1) break;
    const location = responseLocation(result.headers);
    if (!location) break;
    const nextUrl = resolveRedirectUrl(currentUrl, location);
    if (!/^https:\/\/www\.clxp\.net\.cn\//i.test(nextUrl)) break;
    result = await httpGetDetailed(nextUrl, reqCookie);
    reqCookie = mergeResponseCookie(reqCookie, result.headers);
    currentUrl = nextUrl;
    statuses.push(result.status);
  }
  return { result: result, cookie: reqCookie, statuses: statuses, finalUrl: currentUrl };
}

// 失败诊断只输出固定错误关键词、Cookie 名称和页面类型，不输出账号密码或 Cookie 值。
function cookieValueState(value) {
  if (!value) return "empty";
  const normalized = String(value).trim().replace(/^"|"$/g, "");
  if (!normalized) return "empty";
  if (normalized.toLowerCase() === "deleted") return "deleted";
  return "present";
}

function credentialDiagnostic(cookie) {
  const auth = [];
  const saltkey = [];
  String(cookie || "").split(";").forEach(function (part) {
    const eq = part.indexOf("=");
    if (eq < 1) return;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (/^(.+_)?auth$/i.test(name)) auth.push({ prefix: (name.match(/^(.+_)?auth$/i)[1] || "").toLowerCase(), state: cookieValueState(value) });
    if (/^(.+_)?saltkey$/i.test(name)) saltkey.push({ prefix: (name.match(/^(.+_)?saltkey$/i)[1] || "").toLowerCase(), state: cookieValueState(value) });
  });
  return { auth: auth, saltkey: saltkey, accepted: isLoginCookie(cookie) };
}

function safeLoginDiagnostic(flow) {
  const body = flow.result.body || "";
  const keywords = uniq(body.match(/登录失败|密码错误|用户名不存在|用户不存在|验证码|安全验证|账号激活|用户禁用|请稍后|登录受限/g) || []);
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, "").trim().slice(0, 60) : "无";
  const path = flow.finalUrl.split("?")[0].replace(/^https?:\/\/www\.clxp\.net\.cn/i, "");
  return "；诊断=" + JSON.stringify({
    status: flow.statuses.join("→"),
    landingPath: path || "/",
    title: title,
    hasLoginForm: /id=["']loginform["']/i.test(body),
    errorKeywords: keywords,
    cookieNames: cookieNames(flow.cookie),
    credentials: credentialDiagnostic(flow.cookie),
  });
}

function hiddenInput(html, name) {
  const re = new RegExp("<input\\b[^>]*\\bname\\s*=\\s*['\"]" + name + "['\"][^>]*>", "i");
  const tag = html.match(re);
  if (!tag) return "";
  const value = tag[0].match(/\bvalue\s*=\s*['\"]([^'\"]*)['\"]/i);
  return value ? value[1] : "";
}

function loginFormAction(html) {
  const form = html.match(/<form\b[^>]*\bid\s*=\s*['\"]loginform['\"][^>]*>/i);
  const action = form && form[0].match(/\baction\s*=\s*['\"]([^'\"]+)['\"]/i);
  return action ? action[1].replace(/&amp;/g, "&") : "";
}

function headerValues(headers, name) {
  const wanted = name.toLowerCase();
  const values = [];
  Object.keys(headers || {}).forEach(function (key) {
    if (key.toLowerCase() !== wanted) return;
    const value = headers[key];
    if (Array.isArray(value)) values.push.apply(values, value);
    else if (value !== undefined && value !== null) values.push(String(value));
  });
  return values;
}

// 把本次响应中的 Set-Cookie 合并进请求 Cookie，后续页面沿用首页新建的 sid。
function mergeResponseCookie(cookie, headers) {
  const map = {};
  const order = [];
  cookie.split(";").forEach(function (part) {
    const eq = part.indexOf("=");
    if (eq < 1) return;
    const name = part.slice(0, eq).trim();
    if (!name) return;
    if (!Object.prototype.hasOwnProperty.call(map, name)) order.push(name);
    map[name] = part.slice(eq + 1).trim();
  });
  headerValues(headers, "set-cookie").forEach(function (headerLine) {
    String(headerLine).split(/\r?\n/).forEach(function (line) {
      const re = /(?:^|,)\s*([^=;\s]+)=([^;,\s]*)/g;
      let m;
      while ((m = re.exec(line))) {
        const name = m[1];
        const value = m[2];
        if (!Object.prototype.hasOwnProperty.call(map, name)) order.push(name);
        // 空值/deleted 通常表示删除；保留旧值，避免把有效 auth/saltkey 清掉。
        if (isCookieValuePresent(value)) map[name] = value;
      }
    });
  });
  return order.map(function (name) { return name + "=" + map[name]; }).join("; ");
}

function setCookieValue(cookie, name, value) {
  return cookie.split(";").filter(function (part) {
    return part.trim().split("=")[0].toLowerCase() !== name.toLowerCase();
  }).concat(name + "=" + value).join("; ");
}

function setCookieNames(headers) {
  const names = [];
  headerValues(headers, "set-cookie").forEach(function (line) {
    const re = /(?:^|[\n,])\s*([^=;\s]+)=/g;
    let m;
    while ((m = re.exec(line))) names.push(m[1]);
  });
  return uniq(names);
}

function cookieNames(cookie) {
  return uniq(cookie.split(";").map(function (part) {
    return part.trim().split("=")[0];
  }).filter(Boolean));
}

function isCookieValuePresent(value) {
  return !!value && String(value).trim().toLowerCase() !== "deleted";
}

function isLoginCookie(s) {
  if (!s) return false;
  let hasAuth = false;
  let hasSaltkey = false;
  let authPrefix = "";
  let saltkeyPrefix = "";
  s.split(";").forEach(function (part) {
    const eq = part.indexOf("=");
    if (eq < 1) return;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!isCookieValuePresent(value)) return;
    // 只接受标准 Cookie 名：auth 或 <站点前缀_>auth。
    // 不能用 /^(.*)auth$/，否则 activationauth、invite_auth 等会覆盖真正的 auth。
    const authMatch = name.match(/^(.+_)?auth$/i);
    const saltkeyMatch = name.match(/^(.+_)?saltkey$/i);
    // auth 与 saltkey 必须来自同一个 Discuz 前缀，避免不同站点/不同实例交叉配对。
    if (authMatch) {
      hasAuth = true;
      authPrefix = (authMatch[1] || "").toLowerCase();
    }
    if (saltkeyMatch) {
      hasSaltkey = true;
      saltkeyPrefix = (saltkeyMatch[1] || "").toLowerCase();
    }
  });
  return hasAuth && hasSaltkey && authPrefix === saltkeyPrefix;
}

function uniq(arr) {
  const seen = {};
  return arr.filter(function (x) {
    if (seen[x]) return false;
    seen[x] = 1;
    return true;
  });
}

// 统计积分记录页里当天“每天登录”的条数；无法解析时返回 -1（不据此判断成败）。
function todayLoginCreditCount(html, now) {
  if (!html) return -1;
  const today = now.getFullYear() + "-" + (now.getMonth() + 1) + "-" + now.getDate();
  const rows = html.split(/<tr[^>]*>/i);
  const matched = rows.filter(function (row) {
    if (!/每天登录|daylogin/.test(row)) return false;
    const m = row.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return false;
    return m[1] + "-" + Number(m[2]) + "-" + Number(m[3]) === today;
  });
  return matched.length ? matched.length : (/每天登录|daylogin/.test(html) ? 0 : -1);
}

// Cookie 来源：仓库文件（可选）→ 抓取缓存
async function resolveCookie(site) {
  // 1. 仓库 cookie 文件（没有上传过会 404，静默跳过）
  for (const url of site.cookieFiles) {
    try {
      const raw = (await httpGet(url, "")).trim();
      if (raw && isLoginCookie(raw)) return { cookie: raw, from: "仓库文件" };
    } catch (e) {
      console.log("读取仓库 Cookie 文件跳过: " + e.message);
    }
  }
  // 2. http-request 抓取存入的缓存
  const stored = $persistentStore.read(site.key + "_cookie");
  if (stored && isLoginCookie(stored)) return { cookie: stored, from: "抓取缓存" };
  return null;
}

// 去掉 Discuz 的会话 Cookie，并强制 ulastactivity 过期。
// 普通 session 模式靠移除 sid 触发新会话；sessionclose 模式则靠 ulastactivity 判断新登录。
function stripSessionCookie(cookie) {
  const parts = cookie.split(";").map(function (part) {
    return part.trim();
  }).filter(function (part) {
    if (!part) return false;
    const name = part.split("=")[0].trim();
    return !/^(?:.*_)?sid$/i.test(name) && !/^(?:.*_)?ulastactivity$/i.test(name);
  });
  // sessionclose 必须覆盖带 Cookie 前缀的 ulastactivity；裸 ulastactivity 会被服务端忽略。
  let prefix = "";
  for (const part of parts) {
    const name = part.split("=")[0].trim();
    if (/^(?:.+_)?auth$/i.test(name)) {
      prefix = name.replace(/auth$/i, "");
      break;
    }
  }
  parts.push(prefix + "ulastactivity=1|0");
  return parts.join("; ");
}

async function doSiteWithPassword(site, credentials) {
  const loginUrl = "https://www.clxp.net.cn/member.php?mod=logging&action=login&mobile=no";
  const logUrl = "https://www.clxp.net.cn/" + site.creditLogPath;
  let beforeCreditCount = -1;
  // 已有 Cookie 时先记录登录前状态；没有 Cookie 也不影响账号密码登录。
  try {
    const resolved = await resolveCookie(site);
    if (resolved) {
      beforeCreditCount = todayLoginCreditCount(await httpGet(logUrl, resolved.cookie), new Date());
    }
  } catch (e) {
    console.log("账号密码登录前读取积分记录失败: " + e.message);
  }

  // 先获取匿名会话和一次性 formhash/loginhash，避免复用旧 sid。
  const formPage = await httpGetDetailed(loginUrl, "");
  const action = loginFormAction(formPage.body);
  const formhash = hiddenInput(formPage.body, "formhash");
  if (!action || !formhash) {
    return "❌ 未获取到登录表单（formhash 缺失），本次未提交登录";
  }
  const postUrl = action.indexOf("http") === 0 ? action : "https://www.clxp.net.cn/" + action.replace(/^\/+/, "");
  const referer = hiddenInput(formPage.body, "referer") || loginUrl;
  const cookietime = hiddenInput(formPage.body, "cookietime") || "2592000";
  const fastloginfield = hiddenInput(formPage.body, "fastloginfield") || "username";
  const formBody = [
    "username=" + encodeURIComponent(credentials.username),
    "password=" + encodeURIComponent(credentials.password),
    "formhash=" + encodeURIComponent(formhash),
    "referer=" + encodeURIComponent(referer),
    "fastloginfield=" + encodeURIComponent(fastloginfield),
    "cookietime=" + encodeURIComponent(cookietime),
    "questionid=0",
    "answer=",
  ].join("&");

  let reqCookie = mergeResponseCookie("", formPage.headers) + "; mobile=no";
  const loginResult = await httpPostDetailed(postUrl, reqCookie, formBody, loginUrl);
  reqCookie = mergeResponseCookie(reqCookie, loginResult.headers);
  const redirectFlow = await followLoginRedirects(loginResult, postUrl, reqCookie);
  reqCookie = redirectFlow.cookie;
  if (/登录失败|密码错误|用户名不存在|请填写验证码|验证码错误/.test(loginResult.body + redirectFlow.result.body)) {
    return "❌ CLXP 登录提交被拒绝，请检查账号密码；若网站要求验证码，请先在浏览器完成一次登录" + safeLoginDiagnostic(redirectFlow);
  }
  if (!isLoginCookie(reqCookie)) {
    return "❌ CLXP 登录后未获得有效 auth/saltkey（HTTP " + redirectFlow.statuses.join("→") + "）" + safeLoginDiagnostic(redirectFlow);
  }

  // 登录后访问一次论坛首页，同时合并跳转页面可能补充的会话 Cookie。
  const home = await httpGetDetailed(site.home, reqCookie);
  reqCookie = mergeResponseCookie(reqCookie, home.headers);
  const uidMatch = home.body.match(/space-uid-(\d+)/i) ||
    home.body.match(/space\.php\?[^"'>]*uid=(\d+)/i) ||
    home.body.match(/home\.php\?[^"'>]*(?:&|\?)uid=(\d+)/i);
  const hasLogout = /mod=logging[^"']*action=logout|action=logout[^"']*mod=logging/i.test(home.body);
  if (!uidMatch && !hasLogout) {
    return "❌ CLXP 登录请求已提交，但页面未确认真实登录态（HTTP " + home.status + "）";
  }

  // 保存最新登录 Cookie，供抓取关闭后的状态检查使用。
  $persistentStore.write(normalizeCookie(reqCookie), site.key + "_cookie");
  const lines = [
    "✅ CLXP 账号密码登录成功（UID: " + (uidMatch ? uidMatch[1] : "已识别") + "，HTTP " + redirectFlow.statuses.join("→") + "）",
  ];
  let afterCreditCount = -1;
  try {
    afterCreditCount = todayLoginCreditCount(await httpGet(logUrl, reqCookie), new Date());
  } catch (e) {
    lines.push("积分记录复查失败: " + e.message);
  }
  if (afterCreditCount >= 1) {
    lines.push(beforeCreditCount >= 1
      ? "积分记录：✅ 今日已有“每天登录”记录（无需重复加分）"
      : "积分记录：✅ 本次登录新增“每天登录”记录");
    lines.push(RESULT_OK);
  } else {
    lines.push("积分记录：❌ 登录成功，但今日仍未查到“每天登录”记录（before=" + beforeCreditCount + ", after=" + afterCreditCount + "）");
  }
  return lines.join("\n");
}

async function doSite(site) {
  if (site.key === "clxp") {
    const credentials = clxpCredentials();
    if (credentials.username && credentials.password) {
      return doSiteWithPassword(site, credentials);
    }
  }
  const resolved = await resolveCookie(site);
  if (!resolved) {
    return "❌ 没有 Cookie。请用 Safari 登录一次该网站（保持 Loon 开启），或在仓库上传 cookie 文件";
  }
  const cookie = resolved.cookie;
  const baseCookie = site.freshSession ? stripSessionCookie(cookie) : cookie;
  // mobile=no：Discuz 模板切换开关，强制返回电脑版页面（含 formhash/退出登录链接）
  // 否则脚本用 iPhone UA 会被返回手机版页面，缺少判断登录态所需的元素
  let reqCookie = baseCookie + "; mobile=no";
  const initialCookieNames = cookieNames(reqCookie);

  // 1. 访问论坛首页 —— 相当于每天登录一次；保留响应头用于当场确认是否新建会话。
  const homeResult = await httpGetDetailed(site.home, reqCookie);
  // 首页响应通常会下发新的 sid/ulastactivity；必须沿用它，避免后续每个页面都另开会话。
  reqCookie = setCookieValue(mergeResponseCookie(reqCookie, homeResult.headers), "mobile", "no");
  const homeBody = homeResult.body;

  // 严格登录态：必须是真实用户链接或退出登录链接。
  // “个人中心”等导航文字游客页面也有，不能作为已登录证据。
  const hasLogout = /href=["'][^"']*(?:member\.php)?\?[^"']*mod=logging[^"']*action=logout/i.test(homeBody) ||
    /href=["'][^"']*mod=logging&action=logout/i.test(homeBody);
  const uidMatch = homeBody.match(/space-uid-(\d+)/i) ||
    homeBody.match(/space\.php\?[^"'>]*uid=(\d+)/i) ||
    homeBody.match(/home\.php\?[^"'>]*(?:&|\?)uid=(\d+)/i);
  const hasHash = /formhash=/.test(homeBody);
  const loggedIn = hasLogout || !!uidMatch;
  if (!loggedIn) {
    return (
      "❌ Cookie 已失效或当前为游客（来源: " + resolved.from + "）。请打开抓取开关，用 Safari 重新登录后浏览一页\n" +
      "[诊断] logout=" + hasLogout + " strictUid=" + (uidMatch ? uidMatch[1] : "无") +
      " formhash=" + hasHash + " authValid=" + isLoginCookie(cookie) +
      " cookieNames=" + cookieNames(cookie).join("/")
    );
  }

  const hashMatch = homeBody.match(/formhash=([a-zA-Z0-9]+)/);
  const lines = [site.creditPaths.length
    ? "登录态正常（Cookie 来源: " + resolved.from + "，UID: " + (uidMatch ? uidMatch[1] : "已识别") + "），等待积分记录确认"
    : "✅ 每日登录成功（Cookie 来源: " + resolved.from + "，UID: " + (uidMatch ? uidMatch[1] : "已识别") + "）"];
  if (site.freshSession) {
    const newCookies = setCookieNames(homeResult.headers);
    lines.push(
      "会话诊断：HTTP " + homeResult.status +
      "，首次发送 sid=" + (initialCookieNames.some(function (n) { return /^(?:.*_)?sid$/i.test(n); }) ? "有" : "无") +
      "，ulastactivity=" + (initialCookieNames.some(function (n) { return /^(?:.*_)?ulastactivity$/i.test(n); }) ? "有" : "无") +
      "，服务器新会话Cookie=" + (newCookies.length ? newCookies.join("/") : "无")
    );
  }
  const taskBase = site.home.replace(/forum\.php.*$/, "");

  // 对配置了 creditPaths 的站点，先读取加分前的记录数，最后复查是否真的新增。
  let beforeCreditCount = -1;
  if (site.creditPaths.length) {
    try {
      const beforeBody = await httpGet(taskBase + site.creditLogPath, reqCookie);
      beforeCreditCount = todayLoginCreditCount(beforeBody, new Date());
    } catch (e) {
      console.log("读取加分前积分记录失败: " + e.message);
    }
  }

  try {
    // 2. 查看任务页面，找到可领取的每日任务
    const taskBody = await httpGet(taskBase + "home.php?mod=task", reqCookie);

    // formhash 兜底：首页没有时从任务页提取
    let formhash = hashMatch ? hashMatch[1] : "";
    if (!formhash) {
      const m2 = taskBody.match(/formhash=([a-zA-Z0-9]+)/);
      formhash = m2 ? m2[1] : "";
    }

    const ids = uniq((taskBody.match(/do=apply&id=(\d+)/g) || []).map(function (s) {
      return s.match(/id=(\d+)/)[1];
    }));

    if (ids.length === 0) lines.push("今日暂无可领取的任务");

    // 3. 逐个申请任务并尝试领取奖励
    for (const id of ids) {
      let applyBody = "";
      try {
        applyBody = await httpGet(
          taskBase + "home.php?mod=task&do=apply&id=" + id + (formhash ? "&formhash=" + formhash : ""),
          reqCookie
        );
      } catch (e) {
        lines.push("任务#" + id + " 申请失败: " + e.message);
        continue;
      }

      // 申请后如果出现"领取奖励"链接（do=draw），则继续领取
      if (/do=draw/.test(applyBody)) {
        try {
          const drawBody = await httpGet(
            taskBase + "home.php?mod=task&do=draw&id=" + id + (formhash ? "&formhash=" + formhash : ""),
            reqCookie
          );
          const m = drawBody.match(/<div class="c">\s*([\s\S]*?)\s*<\/div>/);
          const msg = m ? m[1].replace(/<[^>]+>/g, "").trim() : "";
          lines.push("任务#" + id + ": " + (msg || "已领取"));
        } catch (e) {
          lines.push("任务#" + id + " 领取失败: " + e.message);
        }
      } else {
        const okMsg = applyBody.match(/(获得了|奖励|成功)[^<]{0,30}/);
        lines.push("任务#" + id + ": " + (okMsg ? okMsg[0].trim() : "已申请"));
      }
    }
  } catch (e) {
    lines.push("（任务页处理异常: " + e.message + "）");
  }

  // 3. clxp 等站点：访问会触发“每天登录”积分的补充页面，并复查积分记录。
  if (site.creditPaths.length) {
    for (const path of site.creditPaths) {
      try {
        await httpGet(taskBase + path, reqCookie);
      } catch (e) {
        console.log("补充页面访问失败 " + path + ": " + e.message);
      }
    }
    let afterCreditCount = -1;
    try {
      const afterBody = await httpGet(taskBase + site.creditLogPath, reqCookie);
      afterCreditCount = todayLoginCreditCount(afterBody, new Date());
    } catch (e) {
      console.log("复查积分记录失败: " + e.message);
    }
    if (beforeCreditCount >= 1) {
      lines.push("积分记录：✅ 今日已有“每天登录”记录（无需重复加分）");
      lines.push(RESULT_OK);
    } else if (afterCreditCount >= 1) {
      lines.push("积分记录：✅ 本次新增“每天登录”记录");
      lines.push(RESULT_OK);
    } else if (beforeCreditCount >= 0 && afterCreditCount === 0) {
      lines.push("积分记录：❌ 登录态正常，但 Cookie 模式未触发加分；明天继续尝试");
    } else {
      lines.push("积分记录：无法解析（before=" + beforeCreditCount + ", after=" + afterCreditCount + "），下次触发会重试");
    }
  } else {
    // 583go 没有额外的积分明细校验入口，严格登录态通过即视为成功。
    lines.push(RESULT_OK);
  }
  return lines.join("\n");
}

function fmtDate(d) {
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

// 由日期算出当天固定的伪随机签到时刻（从 0 点起的分钟数），范围约 8:30~18:30。
// cron 在每小时的非整点分钟(:03/:13/:23/:33/:43/:53)触发，到点后第一次触发即签到；
// 签到分钟必为 03/13/23/33/43/53 之一（绝不为整点），同一天稳定、每天不同。
function targetMinute(dateStr) {
  let h = 0;
  for (let i = 0; i < dateStr.length; i++) h = (h * 31 + dateStr.charCodeAt(i)) % 100000;
  const r = h / 100000;
  return Math.floor(8.5 * 60 + r * 10 * 60);
}

async function main() {
  const now = new Date();
  const today = fmtDate(now);
  // 新版插件参数会把 $argument 变成对象，不能再只靠 argument="manual" 判断。
  // $script.name 是当前脚本的 Tag，因此同时兼容旧版字符串参数和新版对象参数。
  const scriptName = typeof $script !== "undefined" && $script ? String($script.name || "") : "";
  const manual = (typeof $argument === "string" && $argument === "manual") ||
    /手动签到|manual/i.test(scriptName);
  let attemptCount = 0;

  // 自动模式：今天已签到、或还没到随机时刻 → 静默跳过（cron 每小时的非整点分钟触发）
  if (!manual) {
    if ($persistentStore.read("lastSignDate") === today) {
      console.log("今日已签到，跳过 " + today);
      $done();
      return;
    }
    if ($persistentStore.read("signAttemptDate") === today) {
      attemptCount = Number($persistentStore.read("signAttemptCount")) || 0;
    }
    if (attemptCount >= MAX_AUTO_ATTEMPTS) {
      console.log("今日已尝试 " + MAX_AUTO_ATTEMPTS + " 次，不再自动重试 " + today);
      $done();
      return;
    }
    const cur = now.getHours() * 60 + now.getMinutes();
    const target = targetMinute(today);
    if (cur < target) {
      console.log("未到今日随机时刻(target=" + target + ", now=" + cur + ")，跳过");
      $done();
      return;
    }
  }

  const results = [];
  for (const site of SITES) {
    try {
      results.push("【" + site.name + "】\n" + (await doSite(site)));
    } catch (e) {
      results.push("【" + site.name + "】\n❌ 执行异常: " + e.message);
    }
  }
  // 只有每个站点都通过自身校验才写入完成日期；任一站点失败都允许当天后续触发重试。
  const allOk = results.length === SITES.length && results.every(function (r) {
    return r.indexOf(RESULT_OK) !== -1;
  });
  const summary = results.map(function (r) {
    return r.split("\n").filter(function (line) { return line !== RESULT_OK; }).join("\n");
  }).join("\n\n");
  if (allOk) {
    $persistentStore.write(today, "lastSignDate");
    $persistentStore.write("", "failNotifiedDate");
    $persistentStore.write("", "signAttemptDate");
    $persistentStore.write("0", "signAttemptCount");
  } else if (!manual) {
    attemptCount += 1;
    $persistentStore.write(today, "signAttemptDate");
    $persistentStore.write(String(attemptCount), "signAttemptCount");
    if ($persistentStore.read("failNotifiedDate") === today) {
      console.log("今日失败通知已发过，静默跳过（第 " + attemptCount + " 次尝试）");
      $done();
      return;
    }
    $persistentStore.write(today, "failNotifiedDate");
  }
  $notification.post("每日登录领积分 " + today, "", summary);
  console.log(summary);
  $done();
}

// ─────────────────── 入口：按调用身份分发 ───────────────────

if (typeof $request === "undefined" || $request === null) {
  main();           // cron 身份
} else if (typeof $response !== "undefined" && $response !== null) {
  // http-response 身份：合并登录响应中的 Set-Cookie，保证 auth/saltkey 配对。
  try {
    captureResponseCookie();
  } catch (e) {
    console.log("captureResponseCookie 异常: " + e);
  }
  $done({});
} else {
  // http-request 身份：无论发生什么都必须 $done({}) 放行请求
  try {
    captureCookie();
  } catch (e) {
    console.log("captureCookie 异常: " + e);
  }
  $done({});        // 空对象 = 保持请求不变继续转发；无参会直接断开连接导致网站打不开
}
