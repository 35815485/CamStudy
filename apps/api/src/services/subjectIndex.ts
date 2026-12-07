import type { Env } from '../env';

/**
 * 科目代码索引：抓 sitemap 只建立「代码 → site_section → 资格」索引。
 * 资格一律由 site_section 决定，禁止按号段推断（4024 是 O Level、9709 是 AS/A Level）。
 */

export interface IndexCandidate {
  code: string;
  canonical_url: string;
  site_section: string;
  qualifications: string[];
  title_en: string;
}

export interface IndexResult {
  source_url: string;
  codes_found: number;
  inserted: number;
  updated: number;
  skipped: number;
  by_section: Record<string, number>;
}

const SECTION_RULES: Array<{ match: string; site_section: string; qualifications: string[] }> = [
  { match: 'cambridge-igcse-9-1', site_section: 'igcse_9_1', qualifications: ['IGCSE_9_1'] },
  { match: 'cambridge-igcse', site_section: 'igcse', qualifications: ['IGCSE'] },
  { match: 'cambridge-o-level', site_section: 'o_level', qualifications: ['O_LEVEL'] },
  {
    match: 'cambridge-international-as-and-a-level',
    site_section: 'as_a_level',
    qualifications: ['AS', 'A2', 'A_LEVEL'],
  },
  { match: 'cambridge-lower-secondary', site_section: 'lower_secondary', qualifications: [] },
  { match: 'cambridge-ipq', site_section: 'ipq', qualifications: [] },
];

function titleFromSlug(url: string): string {
  const slug = url.replace(/\/$/, '').split('/').pop() ?? '';
  const parts = slug.split('-').filter((p) => !/^\d{4}$/.test(p));
  return parts
    .filter((p) => !['cambridge', 'igcse', 'international', 'as', 'and', 'a', 'level', 'o'].includes(p))
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

export function parseSitemap(xml: string): IndexCandidate[] {
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  const seen = new Set<string>();
  const candidates: IndexCandidate[] = [];
  for (const url of urls) {
    const rule = SECTION_RULES.find((r) => url.includes(r.match));
    if (!rule) continue;
    const code = url.match(/(\d{4})\/?$/)?.[1];
    if (!code || seen.has(code)) continue;
    seen.add(code);
    candidates.push({
      code,
      canonical_url: url,
      site_section: rule.site_section,
      qualifications: rule.qualifications,
      title_en: titleFromSlug(url) || code,
    });
  }
  return candidates;
}

export async function buildSubjectIndex(env: Env): Promise<IndexResult> {
  const sourceUrl = 'https://www.cambridgeinternational.org/sitemap_seo.xml';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let xml = '';
  try {
    const response = await fetch(sourceUrl, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    xml = await response.text();
  } finally {
    clearTimeout(timer);
  }

  const candidates = parseSitemap(xml);
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const bySection: Record<string, number> = {};

  for (const candidate of candidates) {
    bySection[candidate.site_section] = (bySection[candidate.site_section] ?? 0) + 1;
    const existing = await env.DB.prepare('SELECT code, site_section, qualifications_json FROM subject_codes WHERE code = ?')
      .bind(candidate.code)
      .first<{ code: string; site_section: string; qualifications_json: string }>();

    if (!existing) {
      await env.DB.prepare(
        `INSERT INTO subject_codes (code, site_section, title_en, canonical_url, qualifications_json, has_tier, status, confidence, last_synced_at)
         VALUES (?, ?, ?, ?, ?, 0, 'indexed', 0.9, datetime('now'))`,
      )
        .bind(
          candidate.code,
          candidate.site_section,
          candidate.title_en,
          candidate.canonical_url,
          JSON.stringify(candidate.qualifications),
        )
        .run();
      inserted += 1;
      continue;
    }

    // 已有记录（含种子数据）以 site_section 为准；section 变化才覆盖资格，避免 4024 被误判
    if (existing.site_section !== candidate.site_section) {
      await env.DB.prepare(
        `UPDATE subject_codes SET site_section = ?, qualifications_json = ?, canonical_url = ?, last_synced_at = datetime('now'), updated_at = datetime('now')
         WHERE code = ?`,
      )
        .bind(
          candidate.site_section,
          JSON.stringify(candidate.qualifications),
          candidate.canonical_url,
          candidate.code,
        )
        .run();
      updated += 1;
    } else {
      await env.DB.prepare(
        `UPDATE subject_codes SET canonical_url = COALESCE(canonical_url, ?), last_synced_at = datetime('now'), updated_at = datetime('now') WHERE code = ?`,
      )
        .bind(candidate.canonical_url, candidate.code)
        .run();
      skipped += 1;
    }
  }

  return {
    source_url: sourceUrl,
    codes_found: candidates.length,
    inserted,
    updated,
    skipped,
    by_section: bySection,
  };
}
