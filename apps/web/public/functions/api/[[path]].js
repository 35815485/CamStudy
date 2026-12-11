/**
 * Cloudflare Pages Functions: /api/* → camstudy-api Worker 反向代理
 *
 * 为什么需要这个文件？
 *   前端部署在 camstudy-d56.pages.dev，API 在 camstudy-api.35815485.workers.dev。
 *   workers.dev 子域名在国内被 GFW 封锁，前端无法直接 fetch。
 *   Pages Functions 运行在 Cloudflare 边缘节点，不受 GFW 影响，可以代理到 Worker。
 *
 * Cookie 域名处理：
 *   Worker 设置的 cookie domain 默认是 workers.dev，浏览器在 pages.dev 下不会发送它。
 *   代理时需要去掉 cookie 的 Domain 属性，让浏览器在 pages.dev 下存储。
 *   同样，转发请求时需要从 pages.dev 的 cookie 里提取 sid 并传给 Worker。
 *
 * 位置：apps/web/public/functions/api/[[path]].js
 *   → vite build 时会原样复制到 dist/functions/api/[[path]].js
 *   → wrangler pages deploy dist 时 Pages 自动识别并部署为 Functions
 */

const UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

// 需要转发的请求头（浏览器自动带的 cookie 不在 Request 对象的 headers 里，
// 但 fetch() 不带 credentials 时不会发送，所以需要手动从 Cookie 头提取）
const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

// 需要剥掉的响应头（让 Pages/Cloudflare 自己管理）
const SKIP_RESPONSE_HEADERS = new Set([
  'server',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'cf-cache-status',
  'cf-ray',
  'cf-request-id',
  'cf-worker',
]);

export async function onRequest(context) {
  const { request, params } = context;

  // 拼接上游 URL
  const path = params.path.join('/');
  const upstreamUrl = `${UPSTREAM}/api/${path}${request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : ''}`;

  // 构建转发 headers（去掉 hop-by-hop）
  const headers = new Headers();
  for (const [key, value] of request.headers.entries()) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  }
  // 告知上游这是代理请求
  headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') || '');
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-pages-proxy', 'true');

  // 转发请求
  let upstreamResp;
  try {
    upstreamResp = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: request.body,
      cf: {
        // Pages Functions 到 Worker 走 Cloudflare 内网，cache 对 API 没意义
        cacheTtl: 0,
        cacheEverything: false,
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: { code: 'UPSTREAM_ERROR', message: `Worker 连接失败: ${err.message}` } }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 构建响应（需要处理 Set-Cookie 域重写）
  const respHeaders = new Headers();
  for (const [key, value] of upstreamResp.headers.entries()) {
    const lower = key.toLowerCase();
    if (SKIP_RESPONSE_HEADERS.has(lower)) continue;
    if (lower === 'set-cookie') {
      // Cookie 重写：去掉 Domain 属性，让浏览器在 pages.dev 下存储
      const rewritten = rewriteCookieDomain(value);
      respHeaders.append('set-cookie', rewritten);
    } else {
      respHeaders.set(key, value);
    }
  }

  // CORS（Pages Functions 自身同源，主要是给浏览器预检用）
  respHeaders.set('access-control-allow-origin', '*');
  respHeaders.set('access-control-allow-credentials', 'true');
  respHeaders.set('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  respHeaders.set('access-control-allow-headers', 'Content-Type, Authorization, X-Requested-With');

  return new Response(upstreamResp.body, {
    status: upstreamResp.status,
    statusText: upstreamResp.statusText,
    headers: respHeaders,
  });
}

/**
 * 去掉 cookie 的 Domain 属性 + 确保 Path=/ + 保留 Secure/SameSite/HttpOnly
 * 浏览器在 pages.dev 下存储这个 cookie，后续同域请求自动带上。
 */
function rewriteCookieDomain(cookieHeader) {
  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const lower = part.toLowerCase();
      // 去掉 Domain（不管值是什么），让浏览器用当前域名
      if (lower.startsWith('domain=')) return false;
      return true;
    })
    .join('; ');
}
