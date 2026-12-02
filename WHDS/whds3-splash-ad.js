/**
 * 维护大师V3 - 去开屏广告脚本 (Loon)
 *
 * 接口: POST https://zhiweicloud.com/app/appAdConfig/userQueryAdDetail
 * 原理: 将响应中的 enableStatus 置为 0 并清空 pics 列表,
 *       App 判定无广告配置后直接跳过开屏页
 */

const EMPTY_DATA = {
  id: 0,
  linkUrl: "",
  enableStatus: 0,
  pics: [],
};

const FALLBACK = JSON.stringify({
  code: 200,
  msg: "成功",
  message: "成功",
  data: EMPTY_DATA,
});

let body = $response.body || "";

try {
  const obj = JSON.parse(body);
  if (obj && typeof obj === "object") {
    if (!obj.data || typeof obj.data !== "object") {
      obj.data = EMPTY_DATA;
    }
    obj.data.enableStatus = 0;
    obj.data.pics = [];
    body = JSON.stringify(obj);
  } else {
    body = FALLBACK;
  }
} catch (e) {
  body = FALLBACK;
}

$done({ body });
