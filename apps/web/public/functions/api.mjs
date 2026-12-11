export default {
  async fetch(request, env) {
    return new Response(
      JSON.stringify({ from: 'PAGES_FUNCTIONS', method: request.method, path: new URL(request.url).pathname }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  },
};
