/**
 * Numable 到期时间改写 - Loon http-response 脚本
 * 数据来源：711_1798170094727.har（GET /me/entitlement）
 * 改写：expiresAt 1800762022401（2027-01-24 11:40:22 +08:00）
 *       → 4092608422401（2099-09-09 11:40:22 +08:00）
 */

// 2099-09-09T03:40:22.401Z，即北京时间 2099-09-09 11:40:22
const TARGET_EXPIRES_AT = 4092608422401;

// 抓包中的原始响应，仅手动运行（无拦截响应）时使用
const CAPTURED = {
  tier: 'pro',
  status: 'active',
  expiresAt: 1800762022401,
  channel: 'manual',
  productId: 'pro_manual',
  autoRenew: false,
  trialEligible: false,
  appAccountToken: '56d73252-2fdf-8a69-9034-6f238b85d787'
};

/* ---------- UTF-8 / Base64（不依赖运行环境内置函数） ---------- */

function utf8Encode(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000)
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f)
      );
  }
  return out;
}

function utf8Decode(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let cp;
    if (b < 0x80) {
      cp = b;
      i += 1;
    } else if (b < 0xe0) {
      cp = ((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
      i += 2;
    } else if (b < 0xf0) {
      cp = ((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      i += 3;
    } else {
      cp =
        ((b & 0x07) << 18) |
        ((bytes[i + 1] & 0x3f) << 12) |
        ((bytes[i + 2] & 0x3f) << 6) |
        (bytes[i + 3] & 0x3f);
      i += 4;
    }
    if (cp >= 0x10000) {
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += String.fromCharCode(cp);
    }
  }
  return out;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function b64encode(str) {
  const bytes = utf8Encode(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : -1;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : -1;
    out += B64_CHARS[b0 >> 2];
    out += B64_CHARS[((b0 & 0x03) << 4) | (b1 >= 0 ? b1 >> 4 : 0)];
    out += b1 >= 0 ? B64_CHARS[((b1 & 0x0f) << 2) | (b2 >= 0 ? b2 >> 6 : 0)] : '=';
    out += b2 >= 0 ? B64_CHARS[b2 & 0x3f] : '=';
  }
  return out;
}

function b64decode(s) {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const len = clean.length;
  const bytes = [];
  for (let i = 0; i < len; i += 4) {
    const i0 = B64_CHARS.indexOf(clean[i]);
    const i1 = B64_CHARS.indexOf(clean[i + 1]);
    const i2 = i + 2 < len ? B64_CHARS.indexOf(clean[i + 2]) : -1;
    const i3 = i + 3 < len ? B64_CHARS.indexOf(clean[i + 3]) : -1;
    const n = (i0 << 18) | (i1 << 12) | (i2 >= 0 ? i2 << 6 : 0) | (i3 >= 0 ? i3 : 0);
    bytes.push((n >> 16) & 0xff);
    if (i2 >= 0) bytes.push((n >> 8) & 0xff);
    if (i3 >= 0) bytes.push(n & 0xff);
  }
  return utf8Decode(bytes);
}

/* ---------- 响应输出与改写 ---------- */

// 原响应经 Cloudflare 压缩，必须去掉 Content-Encoding 并按 UTF-8 字节数给出 Content-Length
function finish(status, body) {
  $done({
    status: status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(utf8Encode(body).length)
    },
    body: body
  });
}

// 先按明文解析，失败再按 Base64；都无法解析或缺 expiresAt 时原样放行
function handleEntitlement(raw, status) {
  let json = null;
  let wasBase64 = false;
  if (raw) {
    try {
      json = JSON.parse(raw);
    } catch (e) {
      try {
        json = JSON.parse(b64decode(raw));
        wasBase64 = true;
      } catch (e2) {
        json = null;
      }
    }
  }

  if (!json || typeof json !== 'object' || !('expiresAt' in json)) {
    console.log('[Numable到期时间改写] 响应无法解析或缺 expiresAt，原样放行');
    $done({});
    return;
  }

  json.expiresAt = TARGET_EXPIRES_AT;
  const plain = JSON.stringify(json);
  const body = wasBase64 ? b64encode(plain) : plain;

  console.log(
    '[Numable到期时间改写] expiresAt → ' +
      TARGET_EXPIRES_AT +
      '（2099-09-09），原格式=' +
      (wasBase64 ? 'base64' : 'json')
  );
  finish(status, body);
}

function main() {
  const hasResponse =
    typeof $response !== 'undefined' && $response && typeof $response.body === 'string';

  if (!hasResponse) {
    const demo = Object.assign({}, CAPTURED, { expiresAt: TARGET_EXPIRES_AT });
    if (typeof $notify !== 'undefined') {
      $notify('Numable到期时间改写', '手动运行（无拦截响应）', '已按抓包模板生成改写后的响应体');
    }
    finish(200, JSON.stringify(demo));
    return;
  }

  handleEntitlement($response.body.trim(), $response.status);
}

main();
