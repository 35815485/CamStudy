export function onRequest() {
  return new Response(JSON.stringify({ hello: true, from: 'pages-functions' }), {
    headers: { 'content-type': 'application/json' },
  });
}
