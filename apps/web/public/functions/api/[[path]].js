/**
 * Cloudflare Pages Functions: /api/* → camstudy-api Worker 反向代理
 *
 * 文件路由：functions/api/[[path]].js 匹配所有 /api/* 路径
 * 方法处理：必须显式导出 onRequestPost / onRequestPut 等
 *   仅导出 onRequest 时，Pages Functions 只处理 GET，其他方法 405
 *   必须为每个 HTTP method 单独导出 handler
 */

const UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

const SKIP_HEADERS = new Set([
  'server', 'transfer-encoding', 'connection', 'keep-alive',
  'cf-cache-status', 'cf-ray', 'cf-request-id', 'cf-worker',
]);

async function proxy(ctx) {
  const { request, params, next } = ctx;
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return next();

  const path = (params.path || []).join('/');
  const upstreamUrl = `${UPSTREAM}/api/${path}${url.search}`;

  const headers = new Headers();
  for (const [k, v] of request.headers) {
    const lk = k.toLowerCase();
    if (lk === 'host' || lk === 'connection' || lk === 'keep-alive') continue;
    headers.set(k, v);
  }

  let resp;
  try {
    resp = await fetch(upstreamUrl, { method: request.method, headers, body: request.body });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: { code: 'UPSTREAM_ERROR', message: String(err.message || err) } }), {
      status: 502, headers: { 'content-type': 'application/json' },
    });
  }

  const out = new Headers();
  for (const [k, v] of resp.headers) {
    const lk = k.toLowerCase();
    if (SKIP_HEADERS.has(lk)) continue;
    if (lk === 'set-cookie') {
      out.append('set-cookie', v.split(';').map((s) => s.trim()).filter((s) => !s.toLowerCase().startsWith('domain=')).join('; '));
    } else {
      out.set(k, v);
    }
  }
  out.set('access-control-allow-origin', '*');
  out.set('access-control-allow-credentials', 'true');
  out.set('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  out.set('access-control-allow-headers', 'Content-Type,Authorization');

  return new Response(resp.body, { status: resp.status, headers: out });
}

// ===== 每个 HTTP method 都显式导出 handler =====
export async function onRequest(ctx) { return proxy(ctx); }
export async function onRequestGet(ctx) { return proxy(ctx); }
export async function onRequestPost(ctx) { return proxy(ctx); }
export async function onRequestPut(ctx) { return proxy(ctx); }
export async function onRequestPatch(ctx) { return proxy(ctx); }
export async function onRequestDelete(ctx) { return proxy(ctx); }
export async function onRequestOptions(ctx) { return proxy(ctx); }
