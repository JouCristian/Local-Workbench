export async function onRequest(context) {
  const response = await context.next();
  const pathname = new URL(context.request.url).pathname.toLowerCase();
  if (pathname.endsWith('.html')) return response;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (response.status === 200 && contentType.includes('text/html')) {
    return new Response('Asset not found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store',
      },
    });
  }
  return response;
}
