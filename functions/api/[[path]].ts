/**
 * Cloudflare Pages Functions：把 /api/* 请求代理给 Worker
 *
 * 为什么这样做：
 * 1. workers.dev 子域被 GFW 封锁 → 国内浏览器无法直连 Worker
 * 2. Pages 和 Worker 之间走 Cloudflare 内部骨干网 → GFW 完全摸不到
 * 3. 前端永远用相对路径 /api/* → 无需构建时注入绝对 URL
 *
 * 用法：
 * - 在 Pages Dashboard → Settings → 把 Functions directory 设为 apps/web/functions
 * - 部署后 /api/* 请求自动走这个代理
 */

const WORKER_UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

export const onRequest: PagesFunction = async (context) => {
  const request = context.request;
  const url = new URL(request.url);

  // 拼接 Worker 目标 URL（保留完整 pathname + query string）
  const upstream = new URL(url.pathname + url.search, WORKER_UPSTREAM);

  // 构建转发请求（保留原 method / headers / body）
  const proxyHeaders = new Headers(request.headers);
  proxyHeaders.set('host', 'camstudy-api.35815485.workers.dev');
  proxyHeaders.set('x-forwarded-host', url.hostname);
  proxyHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''));

  const upstreamRequest = new Request(upstream.toString(), {
    method: request.method,
    headers: proxyHeaders,
    body: request.body,
    // Pages Functions 里不能用 duplex: 'half'，stream body 直接传
  });

  try {
    const response = await fetch(upstreamRequest);
    // 克隆响应，加上允许跨源的头（不过 Pages 同源，其实不需要）
    const outHeaders = new Headers(response.headers);
    outHeaders.set('x-proxied-by', 'pages-functions');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ ok: false, error: { code: 'PROXY_FAIL', message: `Pages → Worker 代理失败: ${msg}` } }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });
  }
};
