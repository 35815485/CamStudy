import { Hono } from 'hono';
import { vocabExtractSchema, vocabQuerySchema, vocabStatusSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { VocabRow } from '../ports';
import { ApiError, ok, parseJson, parseQuery } from '../lib/http';
import { getSessionUser, requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { findTerms, TERM_DICT } from '../services/glossary';
import { reviewVocabTerm, type VocabRating } from '../services/vocabReview';

export const vocabRoutes = new Hono<AppEnv>();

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

  const rows = await c.get('ports').repositories.vocab.list({
    onlyApproved: !isStaff,
    status: query.status,
    subjectCode: query.subject_code,
    q: query.q,
    limit: query.limit ?? 300,
  });
  return ok({ vocab: rows.map(mapVocab), total: rows.length });
});

vocabRoutes.get('/vocab/:id', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const row = await repo.findById(c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  if (row.status !== 'approved' && !isStaff) throw new ApiError('NOT_FOUND', '词条不存在');
  const sources = await repo.listSources(row.id);
  return ok({ vocab: { ...mapVocab(row), sources } });
});

/** 音频代理：取对象存储流，不暴露桶直链；不存在即 404，前端据此降级到 Web Speech */
vocabRoutes.get('/vocab/:id/audio', async (c) => {
  const ports = c.get('ports');
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const row = await ports.repositories.vocab.findAudioMeta(c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  if (row.status !== 'approved' && !isStaff) throw new ApiError('NOT_FOUND', '词条不存在');
  if (!row.audio_r2_key) throw new ApiError('NOT_FOUND', '该词条暂无音频');

  const object = await ports.blob.get(row.audio_r2_key);
  if (!object) throw new ApiError('NOT_FOUND', '音频对象不存在');

  const headers = new Headers();
  headers.set('content-type', object.contentType ?? 'audio/mpeg');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (object.size) headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
});

vocabRoutes.post('/vocab/:id/bookmark', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const vocabId = c.req.param('id');
  const row = await repo.findApprovedId(vocabId);
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  await repo.createBookmark(`vr_${randomHex(8)}`, user.id, row.id);
  // 自动建 vocab_reviews，让新词进复习队列（首次 FSRS 初始化，due_at 默认 NULL）
  await repo.findOrCreateReview(user.id, row.id);
  return ok({ vocab_id: row.id, bookmarked: true });
});

/** 划词 lookup：批量查词匹配 vocabulary 表 + bookmark 状态 */
vocabRoutes.post('/vocab/lookup', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const body = await c.req.json<{ words?: string | string[] }>();
  const rawWords = Array.isArray(body.words)
    ? body.words
    : typeof body.words === 'string'
      ? [body.words]
      : [];
  if (rawWords.length === 0) throw new ApiError('VALIDATION_FAIL', '必须提供 words 数组或字符串');
  if (rawWords.length > 30) throw new ApiError('VALIDATION_FAIL', '单次最多查 30 个词');
  const results = await repo.lookupWords(rawWords, user.id);
  return ok({ matches: results });
});

vocabRoutes.patch('/admin/vocab/:id/status', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  await requireRole(c, ['admin']);
  const input = await parseJson(c.req.raw, vocabStatusSchema);
  const row = await repo.findById(c.req.param('id'));
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');
  await repo.updateStatus(row.id, input.status, input.translation_status ?? null);
  return ok({ id: row.id, status: input.status });
});

/** 从 LO / 题干抽取术语，产出 pending 词条；重复（忽略大小写）不新建 */
vocabRoutes.post('/admin/vocab/extract', async (c) => {
  const ports = c.get('ports');
  await requireRole(c, ['admin', 'tutor']);
  const input = await parseJson(c.req.raw, vocabExtractSchema);
  if (!input.code && !input.subject_id) throw new ApiError('VALIDATION_FAIL', '必须提供 code 或 subject_id');

  const subject = await ports.repositories.subjects.findByIdOrCode(input.code ?? input.subject_id ?? '');
  if (!subject) throw new ApiError('NOT_FOUND', '科目不存在');

  const terms = TERM_DICT[subject.code] ?? [];
  if (terms.length === 0) {
    return ok({ subject_code: subject.code, scanned: 0, created: 0, skipped_existing: 0, note: '该科目暂无阶段 1 术语表' });
  }

  interface Source {
    source_type: string;
    source_id: string;
    text: string;
  }
  const texts: Source[] = [];

  if (input.scope === 'lo' || input.scope === 'all') {
    const rows = await ports.repositories.syllabus.listLearningOutcomeTexts(subject.id);
    for (const row of rows) {
      texts.push({ source_type: 'lo', source_id: row.id, text: `${row.content_en ?? ''} ${row.content_zh ?? ''}` });
    }
  }

  if (input.scope === 'question' || input.scope === 'all') {
    const rows = await ports.repositories.questions.listBySubject(subject.id);
    for (const row of rows) {
      // 扫：题干 + 选项 + 答案 + 评分标准 + 解析
      const options = parseJsonSafe(row.options_en_json ?? '');
      const answers = parseJsonSafe(row.mark_scheme_en_json ?? '');
      const optText = Array.isArray(options) ? options.map((o: unknown) => typeof o === 'string' ? o : JSON.stringify(o)).join(' ') : '';
      const ansText = Array.isArray(answers) ? answers.map((a: unknown) => typeof a === 'string' ? a : JSON.stringify(a)).join(' ') : (row.correct_answer ?? '');
      const fullText = [row.stem_en, row.stem_zh, optText, ansText, row.explanation_en ?? ''].join(' ');
      texts.push({ source_type: 'question', source_id: row.id, text: fullText });
    }
  }

  const qualification = (JSON.parse(subject.qualification_set_json) as string[])[0] ?? null;
  let created = 0;
  let skipped = 0;
  let sourcesAdded = 0;
  const createdTerms: string[] = [];

  // 提前加载所有已有词汇的 term_en → id 映射，避免 N+1 查询
  const allVocab = await ports.repositories.vocab.list({ onlyApproved: false, limit: 5000 });
  const existingMap = new Map<string, string>();
  for (const v of allVocab) existingMap.set(v.term_en.toLowerCase(), v.id);

  for (const { source_type, source_id, text } of texts) {
    for (const hit of findTerms(text, terms)) {
      const existingId = existingMap.get(hit.term.term_en.toLowerCase());

      if (existingId) {
        // 词汇已存在：追加 source（去重），不跳过
        const existingSources = await ports.repositories.vocab.listSources(existingId);
        const alreadyLinked = existingSources.some(
          (s) => s.source_type === source_type && s.source_id === source_id,
        );
        if (!alreadyLinked) {
          await ports.repositories.vocab.insertSource({
            id: `vs_${randomHex(8)}`,
            vocabId: existingId,
            sourceType: source_type,
            sourceId: source_id,
            excerptEn: hit.excerpt,
          });
          sourcesAdded++;
        }
        skipped++;
        continue;
      }

      const id = `v_${subject.code}_${randomHex(6)}`;
      await ports.repositories.vocab.insert({
        id,
        termEn: hit.term.term_en,
        termZh: hit.term.term_zh,
        ipa: hit.term.ipa ?? null,
        pos: hit.term.pos ?? null,
        definitionEn: hit.term.definition_en,
        definitionZh: hit.term.definition_zh,
        subjectCode: subject.code,
        qualification,
        sourceType: 'auto_extract',
        translationStatus: 'machine',
        status: 'pending',
        audioStatus: 'none',
      });
      await ports.repositories.vocab.insertSource({
        id: `vs_${randomHex(8)}`,
        vocabId: id,
        sourceType: source_type,
        sourceId: source_id,
        excerptEn: hit.excerpt,
      });
      existingMap.set(hit.term.term_en.toLowerCase(), id);
      created++;
      sourcesAdded++;
      createdTerms.push(hit.term.term_en);
    }
  }

  return ok({
    subject_code: subject.code,
    texts_scanned: texts.length,
    created,
    skipped_existing: skipped,
    sources_added: sourcesAdded,
    created_terms: [...new Set(createdTerms)],
  });
});

/** 安全解析 JSON，失败返回 null */
function parseJsonSafe(json: string): unknown | null {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

// ========== FSRS 词汇复习端点 ==========

/** 今日到期词汇（due_at <= 今天 或 NULL 还没开始复习） */
vocabRoutes.get('/vocab/reviews/due', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const limit = Number(new URL(c.req.url).searchParams.get('limit') ?? 30);
  const rows = await repo.listDueReviews(user.id, limit);
  return ok({
    due: rows.map((row) => ({
      review_id: row.id,
      vocab_id: row.vocab_id,
      term_en: row.term_en,
      term_zh: row.term_zh,
      ipa: row.ipa,
      definition_zh: row.definition_zh,
      definition_en: row.definition_en,
      subject_code: row.subject_code,
      audio_url: row.audio_r2_key && row.audio_status === 'ready' ? `/api/v1/vocab/${row.vocab_id}/audio` : null,
      fsrs_reps: row.fsrs_reps,
      fsrs_lapses: row.fsrs_lapses,
      due_at: row.due_at,
    })),
  });
});

/** 复习一个词汇：rating 决定 FSRS 重排（again/hard/good/easy） */
vocabRoutes.post('/vocab/reviews/:vocabId', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const vocabId = c.req.param('vocabId');
  const body = await c.req.json<{ rating?: string }>();
  if (!body.rating || !['again', 'hard', 'good', 'easy'].includes(body.rating)) {
    throw new ApiError('VALIDATION_FAIL', 'rating 必须是 again / hard / good / easy');
  }
  const result = await reviewVocabTerm(repo, user.id, vocabId, body.rating as VocabRating);
  return ok({ review: result });
});
