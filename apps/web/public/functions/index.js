// 匹配首页 example.com/ — 只要看到这个就说明 Pages Functions 开着
export default {
  async fetch(request) {
    return new Response(
      JSON.stringify({ FUNCTIONS_WORKING: true, method: request.method }),
      { headers: { 'content-type': 'application/json' } },
    );
  },
};
