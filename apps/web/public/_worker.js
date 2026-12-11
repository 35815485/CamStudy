/**
 * Cloudflare Pages Advanced Mode Worker
 * 放在 apps/web/public/_worker.js → vite build 后自动复制到 dist/_worker.js
 *
 * 职责：
 *  1. /api/* → 代理到 Worker（Cloudflare 内部骨干网，绕开 GFW）
 *  2. 其他请求 → env.ASSETS.fetch()（静态资源 + SPA fallback）
 *
 * 为什么用 Advanced Mode：
 *  Pages Functions（functions/ 目录）在 camstudy-d56 项目上完全不工作（Dashboard 没启用？）
 *  Advanced Mode 直接放 _worker.js 到输出目录，Pages 自动识别，无需任何 Dashboard 配置
 */

const WORKER_UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // API 代理
    if (url.pathname.startsWith('/api/')) {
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
        outHeaders.set('x-proxied-by', 'pages-worker');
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

    // 静态资源 + SPA fallback
    return env.ASSETS.fetch(request);
  },
};
