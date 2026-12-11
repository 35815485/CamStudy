export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    return new Response(
      JSON.stringify({ from: 'PAGES_FUNCTIONS_WORKING', method: request.method, path: url.pathname }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  },
};
