import { Hono } from 'hono';
import { vocabExtractSchema, vocabQuerySchema, vocabStatusSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson, parseQuery } from '../lib/http';
import { getSessionUser, requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { findTerms, TERM_DICT } from '../services/glossary';

export const vocabRoutes = new Hono<AppEnv>();

interface VocabRow {
  id: string;
  term_en: string;
  term_zh: string | null;
  ipa: string | null;
  pos: string | null;
  definition_en: string | null;
  definition_zh: string | null;
  subject_code: string | null;
  qualification: string | null;
  source_type: string | null;
  translation_status: string;
  status: string;
  audio_r2_key: string | null;
  audio_status: string;
}

function mapVocab(row: VocabRow) {
  return {
    id: row.id,
    term_en: row.term_en,
    term_zh: row.term_zh,
    ipa: row.ipa,
    pos: row.pos,
    definition_en: row.definition_en,
    definition_zh: row.definition_zh,
    subject_code: row.subject_code,
    qualification: row.qualification,
    translation_status: row.translation_status,
    status: row.status,
    audio_status: row.audio_status,
    audio_url: row.audio_r2_key && row.audio_status === 'ready' ? `/api/v1/vocab/${row.id}/audio` : null,
  };
}

vocabRoutes.get('/vocab', async (c) => {
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const query = parseQuery(params, vocabQuerySchema);

  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (!isStaff) conditions.push("status = 'approved'");
  else if (query.status) {
    conditions.push('status = ?');
    bindings.push(query.status);
  }
  if (query.subject_code) {
    conditions.push('subject_code = ?');
    bindings.push(query.subject_code);
  }
  if (query.q) {
    conditions.push('(lower(term_en) LIKE ? OR term_zh LIKE ?)');
    bindings.push(`%${query.q.toLowerCase()}%`, `%${query.q}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = query.limit ?? 300;
  const statement = c.env.DB.prepare(`SELECT * FROM vocabulary ${where} ORDER BY lower(term_en) LIMIT ${limit}`);
  const rows = bindings.length
    ? await statement.bind(...bindings).all<VocabRow>()
    : await statement.all<VocabRow>();
  return ok({ vocab: (rows.results ?? []).map(mapVocab), total: rows.results?.length ?? 0 });
});

vocabRoutes.get('/vocab/:id', async (c) => {
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const row = await c.env.DB.prepare('SELECT * FROM vocabulary WHERE id = ?').bind(c.req.param('id')).first<VocabRow>();
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  if (row.status !== 'approved' && !isStaff) throw new ApiError('NOT_FOUND', '词条不存在');
  const sources = await c.env.DB.prepare('SELECT source_type, source_id, excerpt_en, excerpt_zh FROM vocab_sources WHERE vocab_id = ?')
    .bind(row.id)
    .all<{ source_type: string; source_id: string | null; excerpt_en: string | null; excerpt_zh: string | null }>();
  return ok({ vocab: { ...mapVocab(row), sources: sources.results ?? [] } });
});

/** 音频代理：Worker 取 R2 流，不暴露桶直链；不存在即 404，前端据此降级到 Web Speech */
vocabRoutes.get('/vocab/:id/audio', async (c) => {
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const row = await c.env.DB.prepare('SELECT status, audio_r2_key FROM vocabulary WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{ status: string; audio_r2_key: string | null }>();
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  if (row.status !== 'approved' && !isStaff) throw new ApiError('NOT_FOUND', '词条不存在');
  if (!row.audio_r2_key) throw new ApiError('NOT_FOUND', '该词条暂无音频');

  const object = await c.env.BUCKET.get(row.audio_r2_key);
  if (!object) throw new ApiError('NOT_FOUND', '音频对象不存在');

  const headers = new Headers();
  headers.set('content-type', object.httpMetadata?.contentType ?? 'audio/mpeg');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (object.size) headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
});

vocabRoutes.post('/vocab/:id/bookmark', async (c) => {
  const user = await requireUser(c);
  const row = await c.env.DB.prepare("SELECT id FROM vocabulary WHERE id = ? AND status = 'approved'")
    .bind(c.req.param('id'))
    .first<{ id: string }>();
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  await c.env.DB.prepare(
    `INSERT INTO vocab_reviews (id, student_id, vocab_id, fsrs_reps, fsrs_lapses) VALUES (?,?,?,0,0)
     ON CONFLICT(student_id, vocab_id) DO NOTHING`,
  )
    .bind(`vr_${randomHex(8)}`, user.id, row.id)
    .run();
  return ok({ vocab_id: row.id, bookmarked: true });
});

vocabRoutes.patch('/admin/vocab/:id/status', async (c) => {
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, vocabStatusSchema);
  const row = await c.env.DB.prepare('SELECT id FROM vocabulary WHERE id = ?').bind(c.req.param('id')).first<{ id: string }>();
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  await c.env.DB.prepare(
    `UPDATE vocabulary SET status = ?, translation_status = COALESCE(?, translation_status), updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(input.status, input.translation_status ?? null, row.id)
    .run();
  return ok({ id: row.id, status: input.status });
});

/** 从 LO / 题干抽取术语，产出 pending 词条；重复（忽略大小写）不新建 */
vocabRoutes.post('/admin/vocab/extract', async (c) => {
  await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, vocabExtractSchema);
  if (!input.code && !input.subject_id) throw new ApiError('VALIDATION_FAIL', '必须提供 code 或 subject_id');

  const subject = await c.env.DB.prepare(
    'SELECT id, code, qualification_set_json FROM subjects WHERE code = ? OR id = ?',
  )
    .bind(input.code ?? input.subject_id, input.code ?? input.subject_id)
    .first<{ id: string; code: string; qualification_set_json: string }>();
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');

  const terms = TERM_DICT[subject.code] ?? [];
  if (terms.length === 0) {
    return ok({ subject_code: subject.code, scanned: 0, created: 0, skipped_existing: 0, note: '该科目暂无阶段 1 术语表' });
  }

  const texts: Array<{ source_type: string; source_id: string; text: string }> = [];
  if (input.scope === 'lo' || input.scope === 'all') {
    const rows = await c.env.DB.prepare(
      'SELECT lo.id, lo.content_en, lo.content_zh FROM learning_outcomes lo JOIN units u ON u.id = lo.unit_id WHERE u.subject_id = ?',
    )
      .bind(subject.id)
      .all<{ id: string; content_en: string | null; content_zh: string | null }>();
    for (const row of rows.results ?? []) {
      texts.push({ source_type: 'lo', source_id: row.id, text: `${row.content_en ?? ''} ${row.content_zh ?? ''}` });
    }
  }
  if (input.scope === 'question' || input.scope === 'all') {
    const rows = await c.env.DB.prepare('SELECT id, stem_en, stem_zh FROM questions WHERE subject_id = ?')
      .bind(subject.id)
      .all<{ id: string; stem_en: string; stem_zh: string }>();
    for (const row of rows.results ?? []) {
      texts.push({ source_type: 'question', source_id: row.id, text: `${row.stem_en} ${row.stem_zh}` });
    }
  }

  const qualification = (JSON.parse(subject.qualification_set_json) as string[])[0] ?? null;
  let created = 0;
  let skipped = 0;
  const createdTerms: string[] = [];

  for (const { source_type, source_id, text } of texts) {
    for (const hit of findTerms(text, terms)) {
      const existing = await c.env.DB.prepare('SELECT id FROM vocabulary WHERE lower(term_en) = lower(?)')
        .bind(hit.term.term_en)
        .first<{ id: string }>();
      if (existing) {
        skipped += 1;
        continue;
      }
      const id = `v_${subject.code}_${randomHex(6)}`;
      await c.env.DB.prepare(
        `INSERT INTO vocabulary (id, term_en, term_zh, ipa, pos, definition_en, definition_zh, subject_code, qualification,
          source_type, translation_status, status, audio_status)
         VALUES (?,?,?,?,?,?,?,?,?, 'auto_extract', 'machine', 'pending', 'none')`,
      )
        .bind(
          id,
          hit.term.term_en,
          hit.term.term_zh,
          hit.term.ipa ?? null,
          hit.term.pos ?? null,
          hit.term.definition_en,
          hit.term.definition_zh,
          subject.code,
          qualification,
        )
        .run();
      await c.env.DB.prepare(
        `INSERT INTO vocab_sources (id, vocab_id, source_type, source_id, excerpt_en) VALUES (?,?,?,?,?)`,
      )
        .bind(`vs_${randomHex(8)}`, id, source_type, source_id, hit.excerpt)
        .run();
      created += 1;
      createdTerms.push(hit.term.term_en);
    }
  }

  return ok({
    subject_code: subject.code,
    texts_scanned: texts.length,
    created,
    skipped_existing: skipped,
    created_terms: [...new Set(createdTerms)],
  });
});
