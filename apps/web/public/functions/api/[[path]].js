// Pages Functions: /api/* → Worker 代理
// 只导出 onRequest，按 Cloudflare 文档它会处理所有 HTTP method
const UPSTREAM = 'https://camstudy-api.35815485.workers.dev';

export async function onRequest(context) {
  const { request, params, next } = context;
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
    if (lk === 'server' || lk === 'transfer-encoding' || lk === 'cf-ray' || lk === 'cf-cache-status') continue;
    if (lk === 'set-cookie') {
      out.append('set-cookie', v.split(';').map(s => s.trim()).filter(s => !s.toLowerCase().startsWith('domain=')).join('; '));
    } else {
      out.set(k, v);
    }
  }
  out.set('access-control-allow-origin', '*');
  out.set('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');

  return new Response(resp.body, { status: resp.status, headers: out });
}
