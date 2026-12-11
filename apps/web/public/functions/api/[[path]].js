// PROXY TEST — 如果返回这个 JSON，说明 Functions 真在跑
export async function onRequest(context) {
  const { request, params, next } = context;
  const url = new URL(request.url);

  if (!url.pathname.startsWith('/api/')) return next();

  // TEST MARKER: 如果看到 {test:"pages-functions-working"} 说明我们自己的代码跑了
  if (url.pathname === '/api/v1/health') {
    return new Response(
      JSON.stringify({ ok: true, from: 'PAGES_FUNCTIONS', test: 'pages-functions-working', method: request.method }),
      { headers: { 'content-type': 'application/json' } },
    );
  }

  // 其他路径也回 TEST，先确认 Functions 真跑
  return new Response(
    JSON.stringify({ ok: true, from: 'PAGES_FUNCTIONS', method: request.method, path: url.pathname }),
    { headers: { 'content-type': 'application/json' } },
  );
}
