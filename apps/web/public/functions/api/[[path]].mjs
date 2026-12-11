// ABSOLUTELY MINIMAL PAGES FUNCTIONS TEST
// 如果看到这个 JSON，说明 Pages Functions 真在跑
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // 不管什么路径，都返回标记
    return new Response(
      JSON.stringify({ 
        from: 'PAGES_FUNCTIONS', 
        method: request.method, 
        path: url.pathname,
        marker: 'hello-from-minimal-functions-v2',
      }),
      { 
        status: 200, 
        headers: { 'content-type': 'application/json', 'x-test-marker': 'PAGES_FUNCTIONS_V2' } 
      },
    );
  },
};
