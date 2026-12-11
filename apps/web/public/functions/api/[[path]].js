/**
 * Cloudflare Pages Functions: /api/* → camstudy-api Worker 反向代理
 *
 * 路由匹配：functions/api/[[path]].js 匹配所有 /api/* 路径
 * 方法处理：必须同时导出 onRequest + 各 HTTP method handler
 *   Pages Functions 仅 onRequest 时只处理 GET（其他 405）
 *   必须显式导出 onRequestPost / onRequestPut / ... 才能处理其他方法
 *
 * Cookie 域处理：
 *   Worker 设的 cookie 默认 domain=workers.dev，pages.dev 浏览器不会发。
 *   代理时剥离 cookie 的 Domain 属性，浏览器就按 pages.dev 存储。
 */

const UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

const SKIP_RESPONSE_HEADERS = new Set([
  'server', 'transfer-encoding', 'connection', 'keep-alive',
  'cf-cache-status', 'cf-ray', 'cf-request-id', 'cf-worker',
]);

// 所有 HTTP method 共用同一个代理实现
async function proxyToWorker(context) {
  const { request, params, next } = context;
  const url = new URL(request.url);

  // 安全网：只处理 /api/*
  if (!url.pathname.startsWith('/api/')) return next();

  const path = (params.path || []).join('/');
  const upstreamUrl = `${UPSTREAM}/api/${path}${url.search}`;

  // 构建 headers（去掉 hop-by-hop）
  const headers = new Headers();
  for (const [k, v] of request.headers) {
    const lk = k.toLowerCase();
    if (lk === 'host' || lk === 'connection' || lk === 'keep-alive') continue;
    headers.set(k, v);
  }

  // 转发
  let upstreamResp;
  try {
    upstreamResp = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: request.body,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: { code: 'UPSTREAM_ERROR', message: String(err.message || err) } }),
      { status: 502, headers: { 'content-type': 'application/json' } },
    );
  }

  // 响应（剥 cookie Domain + CORS）
  const respHeaders = new Headers();
  for (const [k, v] of upstreamResp.headers) {
    const lk = k.toLowerCase();
    if (SKIP_RESPONSE_HEADERS.has(lk)) continue;
    if (lk === 'set-cookie') {
      respHeaders.append(
        'set-cookie',
        v.split(';').map((s) => s.trim()).filter((s) => !s.toLowerCase().startsWith('domain=')).join('; '),
      );
    } else {
      respHeaders.set(k, v);
    }
  }
  respHeaders.set('access-control-allow-origin', '*');
  respHeaders.set('access-control-allow-credentials', 'true');
  respHeaders.set('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  respHeaders.set('access-control-allow-headers', 'Content-Type, Authorization');

  return new Response(upstreamResp.body, {
    status: upstreamResp.status,
    statusText: upstreamResp.statusText,
    headers: respHeaders,
  });
}

// ======= 显式导出所有 HTTP method handler =======
// 这是 Pages Functions 的关键约束：只导出 onRequest 时非 GET 返回 405
export const onRequest = proxyToWorker;
export const onRequestGet = proxyToWorker;
export const onRequestPost = proxyToWorker;
export const onRequestPut = proxyToWorker;
export const onRequestPatch = proxyToWorker;
export const onRequestDelete = proxyToWorker;
export const onRequestOptions = proxyToWorker;
