/**
 * Cloudflare Pages Functions —— 代理 /api/* 到 Worker
 * 文件名必须是 [[path]].js（双中括号 splat），Pages Functions 自动路由所有 /api/* 到此 handler
 */

const WORKER_UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

export async function onRequest(context) {
  const request = context.request;
  const url = new URL(request.url);

  const upstream = new URL(url.pathname + url.search, WORKER_UPSTREAM);

  const proxyHeaders = new Headers(request.headers);
  proxyHeaders.set('host', 'camstudy-api.35815485.workers.dev');
  proxyHeaders.set('x-forwarded-host', url.hostname);
  proxyHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''));

  const upstreamRequest = new Request(upstream.toString(), {
    method: request.method,
    headers: proxyHeaders,
    body: request.body,
  });

  try {
    const response = await fetch(upstreamRequest);
    const outHeaders = new Headers(response.headers);
    outHeaders.set('x-proxied-by', 'pages-functions');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ ok: false, error: { code: 'PROXY_FAIL', message: msg } }),
      { status: 502, headers: { 'content-type': 'application/json' } }
    );
  }
}
