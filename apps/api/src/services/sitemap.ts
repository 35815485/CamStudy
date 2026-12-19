/** POST /api/v1/admin/subjects/index 的 sitemap URL：用 query 里的 source，否则用默认地址 */
export function buildSitemapUrl(requestUrl: string): string {
  const url = new URL(requestUrl);
  const source = url.searchParams.get('source')?.trim();
  if (source) {
    try {
      const parsed = new URL(source);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
    } catch {
      // 非法 URL 时落到默认地址
    }
  }
  return 'https://www.cambridgeinternational.org/sitemap_seo.xml';
}