import { Hono } from 'hono';
import { vocabExtractSchema, vocabQuerySchema, vocabStatusSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import type { VocabInsertRecord, VocabRow } from '../ports';
import { ApiError, ok, parseJson, parseQuery } from '../lib/http';
import { getSessionUser, requireRole, requireUser } from '../lib/auth';
import { randomHex } from '../lib/crypto';
import { findTerms, TERM_DICT } from '../services/glossary';
import { reviewVocabTerm, type VocabRating } from '../services/vocabReview';
import { allRows, firstRow } from '../adapters/d1/common';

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
    source_type: row.source_type ?? null,
    category: row.category ?? null,
    seq: row.seq ?? null,
    audio_url: row.audio_r2_key && row.audio_status === 'ready' ? `/api/v1/vocab/${row.id}/audio` : null,
  };
}

vocabRoutes.get('/vocab', async (c) => {
  const user = await getSessionUser(c);
  const isStaff = user?.role === 'admin' || user?.role === 'tutor';
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const query = parseQuery(params, vocabQuerySchema);

  const repo = c.get('ports').repositories.vocab;
  // 默认只返回已通过（approved）的词条；管理后台需要看待审核词条时显式传 include_pending=1
  const includePending = isStaff && (params.include_pending === '1' || params.include_pending === 'true');
  const rows = await repo.list({
    onlyApproved: !includePending,
    status: query.status,
    subjectCode: query.subject_code,
    category: query.category,
    q: query.q,
    limit: query.limit ?? 300,
    offset: query.offset ?? 0,
  });
  // 管理端需要看到词条的出处/例句（提取时写入 vocab_sources），学生端不返回。
  // 一次批量查询全部出处，不能逐条查（条目多时会超过 Worker 单次调用的请求上限）。
  const sourceMap = isStaff ? await repo.listSourcesByVocabIds(rows.map((row) => row.id)) : null;
  const vocab = rows.map((row) =>
    sourceMap ? { ...mapVocab(row), sources: sourceMap.get(row.id) ?? [] } : mapVocab(row),
  );
  return ok({ vocab, total: rows.length });
});

/** 生词本：当前学生的全部收藏词条（收藏即写入 vocab_reviews 复习队列） */
vocabRoutes.get('/vocab/bookmarks', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const rawLimit = (new URL(c.req.url).searchParams.get('limit') ?? '').trim();
  const parsedLimit = Number(rawLimit);
  const limit = rawLimit && Number.isFinite(parsedLimit) ? Math.max(1, Math.min(Math.trunc(parsedLimit), 500)) : 300;
  const rows = await repo.listBookmarks(user.id, limit);
  return ok({
    vocab: rows.map((row) => ({
      id: row.vocab_id,
      term_en: row.term_en,
      term_zh: row.term_zh,
      ipa: row.ipa,
      definition_en: row.definition_en,
      definition_zh: row.definition_zh,
      subject_code: row.subject_code,
      category: row.category ?? null,
      audio_url: row.audio_r2_key && row.audio_status === 'ready' ? `/api/v1/vocab/${row.vocab_id}/audio` : null,
      due_at: row.due_at,
      created_at: row.created_at,
    })),
  });
});

/** 学生端可选的自定义分类（只返回含已通过词条的分类）；有未归类的词条时附带「未分类」 */
vocabRoutes.get('/vocab/categories', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const categories = await repo.listCategories(true);
  const uncategorized = await firstRow<{ c: number }>(
    c.env.DB,
    "SELECT COUNT(*) AS c FROM vocabulary WHERE status = 'approved' AND (category IS NULL OR category = '') AND (subject_code IS NULL OR subject_code = '')",
  );
  if (uncategorized && Number(uncategorized.c) > 0) categories.push('未分类');
  return ok({ categories });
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
// ========== 词汇卡片讲解（例句 / 搭配 / 词族 / 记忆提示）==========

interface VocabCard {
  examples: Array<{ en: string; zh: string }>;
  collocations: Array<{ en: string; zh: string }>;
  family: Array<{ word: string; zh: string }>;
  tip: string;
  image_url: string | null;
}

function cleanCardText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, max);
}

function parseVocabCard(raw: string | null): VocabCard | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const pairs = (v: unknown, limit: number): Array<{ en: string; zh: string }> => {
      if (!Array.isArray(v)) return [];
      return v
        .map((item) => {
          const x = (item ?? {}) as Record<string, unknown>;
          return { en: cleanCardText(x.en, 300), zh: cleanCardText(x.zh, 300) };
        })
        .filter((item) => item.en)
        .slice(0, limit);
    };
    const family = Array.isArray(obj.family)
      ? obj.family
          .map((item) => {
            const x = (item ?? {}) as Record<string, unknown>;
            return { word: cleanCardText(x.word, 80), zh: cleanCardText(x.zh, 120) };
          })
          .filter((item) => item.word)
          .slice(0, 6)
      : [];
    const examples = pairs(obj.examples, 4);
    const collocations = pairs(obj.collocations, 6);
    const tip = cleanCardText(obj.tip, 400);
    if (examples.length === 0 && collocations.length === 0 && family.length === 0 && !tip) return null;
    return {
      examples,
      collocations,
      family,
      tip,
      image_url: typeof obj.image_url === 'string' && obj.image_url.trim() ? obj.image_url.trim().slice(0, 500) : null,
    };
  } catch {
    return null;
  }
}

vocabRoutes.get('/vocab/:id/card', async (c) => {
  await requireUser(c);
  const row = await firstRow<{ id: string; status: string; card_json: string | null }>(
    c.env.DB,
    'SELECT id, status, card_json FROM vocabulary WHERE id = ?',
    [c.req.param('id')],
  );
  if (!row || row.status !== 'approved') throw new ApiError('NOT_FOUND', '词条不存在');
  return ok({ card: parseVocabCard(row.card_json) });
});

vocabRoutes.post('/vocab/:id/card', async (c) => {
  const ports = c.get('ports');
  await requireUser(c);
  const body = await c.req.json<{ refresh?: boolean }>().catch(() => ({ refresh: false }));
  const row = await firstRow<{
    id: string; term_en: string; term_zh: string | null; definition_en: string | null; status: string; card_json: string | null;
  }>(
    c.env.DB,
    'SELECT id, term_en, term_zh, definition_en, status, card_json FROM vocabulary WHERE id = ?',
    [c.req.param('id')],
  );
  if (!row || row.status !== 'approved') throw new ApiError('NOT_FOUND', '词条不存在');
  if (!body.refresh && row.card_json) {
    const cached = parseVocabCard(row.card_json);
    if (cached) return ok({ card: cached });
  }
  const messages = [
    {
      role: 'system' as const,
      content: '你是英语词汇卡片编辑。针对给定单词或术语，只输出一个 JSON 对象，不要输出其他任何文字：' +
        '{"examples":[{"en":"英文例句","zh":"中文翻译"}],"collocations":[{"en":"常用搭配","zh":"中文"}],' +
        '"family":[{"word":"派生词 (词性)","zh":"中文"}],"tip":"一句中文记忆提示或易混词辨析"}。' +
        'examples 给 2-3 条，collocations 给 3-4 条，family 给 2-4 条，内容适合学科英语学习。',
    },
    {
      role: 'user' as const,
      content: `单词：${row.term_en}\n中文：${row.term_zh ?? ''}\n英文释义：${row.definition_en ?? ''}\n\n输出 JSON 对象：`,
    },
  ];
  const result = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
  if (!result.ok) throw new ApiError('LLM_UNAVAILABLE', result.message, 503);
  const start = result.content.indexOf('{');
  const end = result.content.lastIndexOf('}');
  if (start === -1 || end <= start) throw new ApiError('LLM_BAD_OUTPUT', '生成卡片失败，请稍后重试', 502);
  const card = parseVocabCard(result.content.slice(start, end + 1));
  if (!card) throw new ApiError('LLM_BAD_OUTPUT', '生成卡片失败，请稍后重试', 502);
  await c.env.DB.prepare(
    "UPDATE vocabulary SET card_json = ?, updated_at = datetime('now') WHERE id = ?",
  ).bind(JSON.stringify(card), row.id).run();
  return ok({ card });
});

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

/** 移出生词本（同时移出 FSRS 复习队列） */
vocabRoutes.delete('/vocab/:id/bookmark', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const vocabId = c.req.param('id');
  await repo.deleteBookmark(user.id, vocabId);
  return ok({ vocab_id: vocabId, bookmarked: false });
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

/** 划词翻译：任意英文单词/短语/句子。先查词表；未收录则用 LLM 生成释义或翻译 */
vocabRoutes.post('/vocab/translate', async (c) => {
  const ports = c.get('ports');
  const repo = ports.repositories.vocab;
  const user = await requireUser(c);
  const body = await c.req.json<{ text?: string; subject_code?: string }>();
  const raw = (body.text ?? '').trim().replace(/\s+/g, ' ');
  if (!raw || raw.length > 400) throw new ApiError('VALIDATION_FAIL', 'text 长度 1-400');
  // 英文检查：至少两个拉丁字母
  if (!/[A-Za-z]{2,}/.test(raw)) throw new ApiError('VALIDATION_FAIL', '只能翻译英文内容');
  const tokens = raw.split(' ').filter(Boolean);
  const isWord = raw.length <= 60 && tokens.length <= 5;

  // 单词/短语先查词表，有就直接返回
  if (isWord) {
    const found = await repo.lookupWords([raw.toLowerCase()], user.id);
    const hit = found.find((m) => m.vocab_id);
    if (hit) {
      return ok({
        text: raw,
        is_word: true,
        from_vocab: true,
        vocab_id: hit.vocab_id,
        term_zh: hit.term_zh,
        definition_en: hit.definition_en,
        definition_zh: hit.definition_zh,
        translation_zh: hit.term_zh,
      });
    }
  }

  try {
    if (isWord) {
      const messages = [
        {
          role: 'system' as const,
          content: '你是学科术语词典编辑。针对给定的英文单词或短语，只输出一个 JSON 对象，不要输出其他任何文字：' +
            '{"term_zh":"中文译名（简短）","definition_en":"一句英文释义","definition_zh":"对应的中文释义"}',
        },
        { role: 'user' as const, content: `内容："${raw}"\n\n输出 JSON 对象：` },
      ];
      const result = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
      if (!result.ok) return ok({ text: raw, is_word: true, translation_zh: null, error: result.message });
      const parsed = parseVocabDefinition(result.content);
      return ok({
        text: raw,
        is_word: true,
        from_vocab: false,
        term_zh: parsed.zh,
        definition_en: parsed.definitionEn,
        definition_zh: parsed.definitionZh,
        translation_zh: parsed.zh,
      });
    }
    const messages = [
      {
        role: 'system' as const,
        content: '你是英汉翻译助手。把用户给的英文句子翻译成自然、准确的简体中文。只输出一个 JSON 对象，不要输出其他任何文字：{"translation_zh":"中文译文"}',
      },
      { role: 'user' as const, content: `英文：${raw}\n\n输出 JSON 对象：` },
    ];
    const result = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
    if (!result.ok) return ok({ text: raw, is_word: false, translation_zh: null, error: result.message });
    const start = result.content.indexOf('{');
    const end = result.content.lastIndexOf('}');
    let translation: string | null = null;
    if (start !== -1 && end > start) {
      try {
        const obj = JSON.parse(result.content.slice(start, end + 1)) as { translation_zh?: unknown };
        if (typeof obj.translation_zh === 'string' && obj.translation_zh.trim()) {
          translation = obj.translation_zh.trim().slice(0, 600);
        }
      } catch { /* 解析失败按空处理 */ }
    }
    return ok({ text: raw, is_word: false, translation_zh: translation });
  } catch (error) {
    return ok({ text: raw, is_word: isWord, translation_zh: null, error: error instanceof Error ? error.message : '翻译失败' });
  }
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

/** 管理后台编辑词条：英文词、中文释义、音标、词性、中英解释、科目、分类、状态 */
vocabRoutes.patch('/admin/vocab/:id', async (c) => {
  await requireRole(c, ['admin']);
  const repo = c.get('ports').repositories.vocab;
  const id = c.req.param('id');
  const row = await repo.findById(id);
  if (!row) throw new ApiError('NOT_FOUND', '词条不存在');

  const body = (await c.req.json()) as Record<string, unknown>;
  const clean = (value: unknown, max: number): string | null => {
    if (typeof value !== 'string') return null;
    const text = value.trim().slice(0, max);
    return text.length > 0 ? text : null;
  };
  const patch: {
    termEn?: string;
    termZh?: string | null;
    ipa?: string | null;
    pos?: string | null;
    definitionEn?: string | null;
    definitionZh?: string | null;
    subjectCode?: string | null;
    category?: string | null;
    status?: string;
  } = {};

  if ('term_en' in body) {
    const termEn = typeof body.term_en === 'string' ? body.term_en.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
    if (!termEn) throw new ApiError('VALIDATION_FAIL', '英文词不能为空');
    if (termEn.toLowerCase() !== row.term_en.toLowerCase()) {
      const duplicate = await repo.findExistingTerm(termEn);
      if (duplicate && duplicate.id !== id) throw new ApiError('VALIDATION_FAIL', `词条已存在：${termEn}`);
    }
    patch.termEn = termEn;
  }
  if ('term_zh' in body) patch.termZh = clean(body.term_zh, 300);
  if ('ipa' in body) patch.ipa = clean(body.ipa, 120);
  if ('pos' in body) patch.pos = clean(body.pos, 40);
  if ('definition_en' in body) patch.definitionEn = clean(body.definition_en, 1000);
  if ('definition_zh' in body) patch.definitionZh = clean(body.definition_zh, 1000);
  if ('subject_code' in body) patch.subjectCode = clean(body.subject_code, 20);
  if ('category' in body) patch.category = clean(body.category, 60);
  if ('status' in body && (body.status === 'pending' || body.status === 'approved' || body.status === 'rejected')) {
    patch.status = body.status;
  }

  await repo.updateFields(id, patch);
  const updated = await repo.findById(id);
  return ok({ vocab: updated ? mapVocab(updated) : null });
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

  interface Source {
    source_type: string;
    source_id: string;
    text: string;
  }
  const texts: Source[] = [];
  const notes: string[] = [];
  const pageUrl = input.url?.trim();

  // 始终扫描该科目的大纲（learning outcomes）和题目
  if (input.scope === 'lo' || input.scope === 'all') {
    const rows = await ports.repositories.syllabus.listLearningOutcomeTexts(subject.id);
    for (const row of rows) {
      const text = `${row.content_en ?? ''} ${row.content_zh ?? ''}`.trim();
      if (text) texts.push({ source_type: 'lo', source_id: row.id, text });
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
      const fullText = [row.stem_en, row.stem_zh, optText, ansText, row.explanation_en ?? ''].join(' ').trim();
      if (fullText) texts.push({ source_type: 'question', source_id: row.id, text: fullText });
    }
  }

  // 链接地址作为额外来源；浏览器已提取的 PDF 文本优先使用（Worker 不做 PDF 解析）
  if (input.extra_text) {
    texts.push({ source_type: 'manual', source_id: pageUrl ?? 'manual-link', text: input.extra_text });
    notes.push(`链接提供了 PDF/网页文本（${input.extra_text.length} 字），已一起提取`);
  } else if (pageUrl) {
    let isSiteRoot = false;
    try {
      const u = new URL(pageUrl);
      isSiteRoot = u.pathname === '/' || u.pathname === '';
    } catch { /* 忽略非法地址 */ }
    if (isSiteRoot) {
      notes.push('链接是网站首页，不含学科词汇，已跳过，改为提取该科目大纲与题目');
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch(pageUrl, {
          signal: controller.signal,
          headers: { accept: 'text/html,text/plain;q=0.9', 'user-agent': 'CamStudy/1.0 (+admin-vocab)' },
          redirect: 'follow',
        });
        if (!response.ok) {
          notes.push(`抓取网页失败：HTTP ${response.status}，已只用大纲与题目提取`);
        } else {
          const html = await response.text();
          const bodyText = htmlToText(html).slice(0, 200_000).trim();
          if (bodyText) texts.push({ source_type: 'manual', source_id: pageUrl, text: bodyText });
          else notes.push('该网页没有可用文本，已只用大纲与题目提取');
        }
      } catch (e) {
        notes.push(`抓取网页失败：${e instanceof Error ? e.message : '未知错误'}，已只用大纲与题目提取`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (texts.length === 0) {
    return ok({
      subject_code: subject.code,
      texts_scanned: 0,
      created: 0,
      skipped_existing: 0,
      sources_added: 0,
      created_terms: [],
      notes: [...notes, '该科目还没有大纲或题目，请先构建大纲，或到「导入词汇」粘贴词表'],
    });
  }

  const qualification = (JSON.parse(subject.qualification_set_json) as string[])[0] ?? null;
  let created = 0;
  let skipped = 0;
  let sourcesAdded = 0;
  const createdTerms: string[] = [];

  interface Candidate {
    term_en: string;
    term_zh: string | null;
    definition_en: string | null;
    definition_zh: string | null;
    ipa: string | null;
    pos: string | null;
    source_type: string;
    source_id: string;
    excerpt: string;
  }
  const candidates: Candidate[] = [];

  // 1）科目术语表命中
  for (const { source_type, source_id, text } of texts) {
    for (const hit of findTerms(text, terms)) {
      candidates.push({
        term_en: hit.term.term_en,
        term_zh: hit.term.term_zh,
        definition_en: hit.term.definition_en,
        definition_zh: hit.term.definition_zh,
        ipa: hit.term.ipa ?? null,
        pos: hit.term.pos ?? null,
        source_type,
        source_id,
        excerpt: hit.excerpt,
      });
    }
  }

  // 2）LLM 从大纲 / 题目 / 网页文本里提取学科术语（不再受内置小词典限制）
  const sourceText = texts.map((t) => t.text).join('\n').slice(0, 24_000);
  let llmUsed = false;
  try {
    const messages = [
      {
        role: 'system' as const,
        content: '你是剑桥课程词汇编辑。从给定文本中提取本学科的专业术语和考点词汇，用于制作学生词汇表。' +
          '只输出一个 JSON 对象，不要输出其他任何文字：' +
          '{"terms":[{"term_en":"英文术语","term_zh":"中文释义","definition_en":"一句英文释义","definition_zh":"一句中文释义"}]}。' +
          '要求：只提取学科术语，不要普通词汇、人名、地名、考试名称；term_en 用英文原形；中英文释义都要给；最多 60 条，不要重复。',
      },
      {
        role: 'user' as const,
        content: `科目代码：${subject.code}\n文本：\n${sourceText}\n\n输出 JSON 对象：`,
      },
    ];
    const result = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
    if (!result.ok) {
      notes.push(`LLM 自动提取不可用（${result.message}），已只用科目术语表`);
    } else {
      llmUsed = true;
      const start = result.content.indexOf('{');
      const end = result.content.lastIndexOf('}');
      let parsedTerms: unknown[] = [];
      if (start !== -1 && end > start) {
        try {
          const obj = JSON.parse(result.content.slice(start, end + 1)) as { terms?: unknown };
          parsedTerms = Array.isArray(obj.terms) ? obj.terms : [];
        } catch { /* 解析失败按空处理 */ }
      }
      const clean = (value: unknown, max: number): string | null => {
        if (typeof value !== 'string') return null;
        const s = value.trim();
        return s ? s.slice(0, max) : null;
      };
      for (const raw of parsedTerms.slice(0, 80)) {
        if (typeof raw !== 'object' || raw === null) continue;
        const it = raw as Record<string, unknown>;
        const termEn = typeof it.term_en === 'string' ? it.term_en.trim().replace(/\s+/g, ' ') : '';
        if (!termEn || termEn.length > 120 || !/[A-Za-z]/.test(termEn) || /[\u3400-\u9fff]/.test(termEn)) continue;
        const termZh = clean(it.term_zh, 300);
        const defEn = clean(it.definition_en, 1000);
        const defZh = clean(it.definition_zh, 1000);
        if (!termZh && !defEn) continue;
        const lower = termEn.toLowerCase();
        const src = texts.find((t) => t.text.toLowerCase().includes(lower)) ?? texts[0]!;
        const idx = src.text.toLowerCase().indexOf(lower);
        const excerpt = idx >= 0
          ? src.text.slice(Math.max(0, idx - 60), idx + termEn.length + 60).replace(/\s+/g, ' ').trim()
          : termEn;
        candidates.push({
          term_en: termEn,
          term_zh: termZh,
          definition_en: defEn,
          definition_zh: defZh,
          ipa: null,
          pos: null,
          source_type: src.source_type,
          source_id: src.source_id,
          excerpt,
        });
      }
    }
  } catch (e) {
    notes.push(`LLM 自动提取不可用（${e instanceof Error ? e.message : '未知错误'}），已只用科目术语表`);
  }

  // 提前加载所有已有词汇的 term_en → id 映射，避免 N+1 查询
  const allVocab = await ports.repositories.vocab.list({ onlyApproved: false, limit: 5000 });
  const existingMap = new Map<string, string>();
  for (const v of allVocab) existingMap.set(v.term_en.toLowerCase(), v.id);
  const createdThisRun = new Set<string>();

  for (const cand of candidates) {
    const key = cand.term_en.toLowerCase();
    if (createdThisRun.has(key)) continue;
    const existingId = existingMap.get(key);

    if (existingId) {
      // 词汇已存在：追加 source（去重），不跳过
      const existingSources = await ports.repositories.vocab.listSources(existingId);
      const alreadyLinked = existingSources.some(
        (s) => s.source_type === cand.source_type && s.source_id === cand.source_id,
      );
      if (!alreadyLinked) {
        await ports.repositories.vocab.insertSource({
          id: `vs_${randomHex(8)}`,
          vocabId: existingId,
          sourceType: cand.source_type,
          sourceId: cand.source_id,
          excerptEn: cand.excerpt,
        });
        sourcesAdded++;
      }
      skipped++;
      continue;
    }

    const id = `v_${subject.code}_${randomHex(6)}`;
    await ports.repositories.vocab.insert({
      id,
      termEn: cand.term_en,
      termZh: cand.term_zh,
      ipa: cand.ipa,
      pos: cand.pos,
      definitionEn: cand.definition_en,
      definitionZh: cand.definition_zh,
      subjectCode: subject.code,
      qualification,
      sourceType: 'auto_extract',
      translationStatus: 'machine',
      status: 'pending',
      audioStatus: 'none',
      category: null,
    });
    await ports.repositories.vocab.insertSource({
      id: `vs_${randomHex(8)}`,
      vocabId: id,
      sourceType: cand.source_type,
      sourceId: cand.source_id,
      excerptEn: cand.excerpt,
    });
    existingMap.set(key, id);
    createdThisRun.add(key);
    created++;
    sourcesAdded++;
    createdTerms.push(cand.term_en);
  }

  return ok({
    subject_code: subject.code,
    texts_scanned: texts.length,
    created,
    skipped_existing: skipped,
    sources_added: sourcesAdded,
    created_terms: [...new Set(createdTerms)],
    llm_used: llmUsed,
    notes: notes.length > 0 ? notes : undefined,
  });
});

/** 网页 HTML 转纯文本 */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?(p|div|br|li|tr|h[1-6]|section|article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

/** 安全解析 JSON，失败返回 null */
function parseJsonSafe(json: string): unknown | null {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

/** 解析 LLM 返回的「术语定义」JSON；宽容处理代码块/引号/多余文字，返回 sanitized 字段 */
function parseVocabDefinition(text: string): { zh: string | null; definitionEn: string | null; definitionZh: string | null } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return { zh: null, definitionEn: null, definitionZh: null };
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as {
      term_zh?: unknown;
      definition_en?: unknown;
      definition_zh?: unknown;
    };
    const clean = (value: unknown, max: number): string | null => {
      if (typeof value !== 'string') return null;
      const s = value.trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, ' ');
      return s.length >= 1 && s.length <= max ? s : null;
    };
    return {
      zh: clean(obj.term_zh, 30),
      definitionEn: clean(obj.definition_en, 500),
      definitionZh: clean(obj.definition_zh, 500),
    };
  } catch {
    return { zh: null, definitionEn: null, definitionZh: null };
  }
}

// ========== FSRS 词汇复习端点 ==========

/** 今日到期词汇（due_at <= 今天 或 NULL 还没开始复习） */
vocabRoutes.get('/vocab/reviews/due', async (c) => {
  const repo = c.get('ports').repositories.vocab;
  const user = await requireUser(c);
  const rawLimit = (new URL(c.req.url).searchParams.get('limit') ?? '').trim();
  const parsedLimit = Number(rawLimit);
  const limit = rawLimit && Number.isFinite(parsedLimit) ? Math.max(1, Math.min(Math.trunc(parsedLimit), 100)) : 30;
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

// ========== 词汇申请（学生划词遇到不在表里的词 → 一键申请） ==========

/** 学生提交一个词汇申请（幂等：同一学生同一词 pending/approved 直接返回）
 *
 * 自动通过逻辑：如果 master vocabulary 表已有同词条目 → proposal 标记 merged
 *              如果 master 没有该词 → 自动创建 vocabulary 条目 + proposal 标记 approved
 *              如果学生没给 suggested_zh → 调用 LLM 自动翻译（失败则空，admin 后续补）
 * admin 后台仍可看到全部 proposal 记录，用于后续清理/修正。
 */
vocabRoutes.post('/vocab/proposals', async (c) => {
  const user = await requireUser(c);
  const db = c.env.DB;
  const ports = c.get('ports');
  const body = await c.req.json<{ word: string; context?: string; subject_code?: string; suggested_zh?: string }>();
  if (!body.word || body.word.trim().length < 2 || body.word.trim().length > 60) {
    throw new ApiError('VALIDATION_FAIL', 'word 长度 2-60');
  }
  const word = body.word.trim().toLowerCase();
  const ctx = (body.context ?? '').slice(0, 200);
  const code = (body.subject_code ?? '').slice(0, 16) || null;
  let zh = (body.suggested_zh ?? '').slice(0, 100) || null;
  let definitionEn: string | null = null;
  let definitionZh: string | null = null;
  let translationStatus: 'human' | 'machine' = zh ? 'human' : 'machine'; // constraint 只允许 machine/human

  // 如果学生没给中文释义 → 尝试 LLM 自动翻译（中文译名 + 中英定义），让词卡在两种语言模式下都有内容
  if (!zh) {
    try {
      const messages = [
        {
          role: 'system' as const,
          content: '你是学科术语词典编辑。针对给定的英文学科术语，只输出一个 JSON 对象，不要输出其他任何文字：' +
            '{"term_zh":"术语的中文译名（简短词或短语）","definition_en":"一句英文定义，解释该术语在本学科中的含义，必要时注明单位",' +
            '"definition_zh":"与 definition_en 对应的一句中文定义"}',
        },
        {
          role: 'user' as const,
          content: ctx
            ? `术语："${word}"\n语境：${ctx}\n\n输出 JSON 对象：`
            : `术语："${word}"\n\n输出 JSON 对象：`,
        },
      ];
      // 用 purpose='score' 因为当前所有 provider 都允许它；'translate' 也可以
      const llmResult = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
      if (llmResult.ok && llmResult.content) {
        const parsed = parseVocabDefinition(llmResult.content);
        if (parsed.zh) {
          zh = parsed.zh;
          definitionEn = parsed.definitionEn;
          definitionZh = parsed.definitionZh;
          translationStatus = 'machine';
        }
      }
    } catch {
      // LLM 不可用 → 静默降级，zh 保持 null
    }
  }

  // 幂等：同一学生同一词有 pending/approved → 直接返回 existing
  const existing = await firstRow<{ id: string; status: string }>(
    db,
    `SELECT id, status FROM vocab_proposals WHERE word=? AND proposer_id=? AND status IN ('pending','approved','merged') LIMIT 1`,
    [word, user.id],
  );
  if (existing) {
    return ok({ id: existing.id, status: existing.status, already_exists: true });
  }

  // 先查 master vocabulary 表有没有这个词（自动关联）
  const existingVocab = await firstRow<{ id: string; term_zh: string | null }>(
    db, `SELECT id, term_zh FROM vocabulary WHERE lower(term_en)=? LIMIT 1`, [word],
  );

  const proposalId = `vp_${randomHex(10)}`;
  let targetVocabId: string | null = null;
  let finalStatus: 'approved' | 'merged' = 'merged';

  if (existingVocab) {
    // master 已有 → proposal 直接 merged 到现有条目
    // 如果 master 没有 zh 但我们这次翻出来了 → 顺便补上（缺失的定义一并回填，不覆盖已有值）
    if (!existingVocab.term_zh && zh) {
      await db.prepare(
        `UPDATE vocabulary SET term_zh=?, definition_en=COALESCE(definition_en, ?), definition_zh=COALESCE(definition_zh, ?), translation_status='machine' WHERE id=?`,
      ).bind(zh, definitionEn, definitionZh, existingVocab.id).run();
    }
    targetVocabId = existingVocab.id;
    finalStatus = 'merged';
  } else {
    // master 没有 → 自动创建 vocabulary 条目
    targetVocabId = `v_prop_${randomHex(8)}`;
    await db.prepare(
      `INSERT INTO vocabulary (id, term_en, term_zh, definition_en, definition_zh, subject_code, source_type, translation_status, status, audio_status)
       VALUES (?, ?, ?, ?, ?, ?, 'proposal', ?, 'approved', 'none')`,
    ).bind(targetVocabId, word, zh, definitionEn, definitionZh, code, translationStatus).run();
    finalStatus = 'approved';
  }

  // 创建 proposal 记录（已自动审核通过）
  await db.prepare(
    `INSERT INTO vocab_proposals (id, word, suggested_zh, context, subject_code, proposer_id, proposer_name, status, target_vocab_id, created_at, reviewed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
  ).bind(proposalId, word, zh, ctx, code, user.id, user.username ?? user.id.slice(0, 8), finalStatus, targetVocabId).run();

  return ok({
    id: proposalId,
    status: finalStatus,
    target_vocab_id: targetVocabId,
    already_exists: false,
    auto_approved: true,
    translated_by_llm: translationStatus === 'machine',
  });
});

/** admin 查看全部词汇申请（pending/approved/merged/rejected），按申请数降序
 *  - pending：还没自动处理或 admin 明确留待审核的
 *  - approved：自动通过、已进 master vocabulary
 *  - merged：master 本来就有，只是关联上了
 *  - rejected：admin 手动拒绝过的
 */
vocabRoutes.get('/admin/vocab/proposals', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const statusFilter = new URL(c.req.url).searchParams.get('status');
  const validStatuses = new Set(['pending', 'approved', 'merged', 'rejected']);
  const whereClause = validStatuses.has(statusFilter ?? '')
    ? `WHERE p.status='${statusFilter}' AND (p.note IS NULL OR p.note <> 'delete_request')`
    : `WHERE p.status IN ('pending','approved','merged') AND (p.note IS NULL OR p.note <> 'delete_request')`;

  const rows = await allRows(db,
    `SELECT p.id, p.word, p.suggested_zh, p.context, p.subject_code, p.proposer_name,
            p.status, p.created_at, p.reviewed_at, p.target_vocab_id,
            (SELECT COUNT(*) FROM vocab_proposals p2 WHERE p2.word=p.word AND p2.status IN ('pending','approved')) AS pending_count
     FROM vocab_proposals p
     ${whereClause}
     ORDER BY pending_count DESC, p.created_at DESC
     LIMIT 200`
  );
  return ok({ proposals: rows });
});

/** admin 审核：approve → 自动建 vocabulary 条目 + 关联，reject 直接改状态 */
vocabRoutes.post('/admin/vocab/proposals/:id/review', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await c.req.json<{ action: 'approve' | 'reject'; term_zh?: string; definition_zh?: string; subject_code?: string }>();
  if (!['approve', 'reject'].includes(body.action)) {
    throw new ApiError('VALIDATION_FAIL', 'action 必须是 approve 或 reject');
  }

  const proposal = await firstRow<{
    id: string; word: string; suggested_zh: string | null; subject_code: string | null; status: string;
  }>(db, 'SELECT * FROM vocab_proposals WHERE id=?', [id]);
  if (!proposal) throw new ApiError('NOT_FOUND', '申请不存在');
  if (proposal.status !== 'pending') throw new ApiError('VALIDATION_FAIL', '该申请已处理');

  if (body.action === 'approve') {
    // 检查 vocabulary 表是否已有同词条目（避免重复）
    const existing = await firstRow<{ id: string }>(
      db, `SELECT id FROM vocabulary WHERE lower(term_en)=? LIMIT 1`, [proposal.word]
    );

    let vocabId: string;
    if (existing) {
      vocabId = existing.id;
      await db.prepare(
        `UPDATE vocab_proposals SET status='merged', target_vocab_id=?, reviewed_at=datetime('now') WHERE id=?`,
      ).bind(vocabId, id).run();
    } else {
      vocabId = `v_prop_${randomHex(8)}`;
      const rawTermZh = (body.term_zh ?? proposal.suggested_zh ?? '').slice(0, 100).trim();
      const termZh = rawTermZh.length > 0 ? rawTermZh : null;
      const defZh = (body.definition_zh ?? '').slice(0, 500) || null;
      const subjectCode = (body.subject_code ?? proposal.subject_code ?? '').slice(0, 16) || null;
      await db.prepare(
        `INSERT INTO vocabulary (id, term_en, term_zh, definition_zh, subject_code, source_type, translation_status, status, audio_status)
         VALUES (?, ?, ?, ?, ?, 'proposal', 'human', 'approved', 'none')`,
      ).bind(vocabId, proposal.word, termZh, defZh, subjectCode).run();
      await db.prepare(
        `UPDATE vocab_proposals SET status='approved', target_vocab_id=?, reviewed_at=datetime('now') WHERE id=?`,
      ).bind(vocabId, id).run();
    }
    return ok({ status: 'approved', vocab_id: vocabId });
  } else {
    await db.prepare(
      `UPDATE vocab_proposals SET status='rejected', reviewed_at=datetime('now') WHERE id=?`,
    ).bind(id).run();
    return ok({ status: 'rejected' });
  }
});

// ========== 词条删除申请（VocabPage 点删除 → 只标待删，admin 审核后才真删） ==========

/** 申请删除：写一条 note='delete_request' 的 proposal（status=pending），词条本身不动。
 *  幂等：已有 pending 的删除申请时直接返回，不重复写。 */
vocabRoutes.post('/admin/vocab/:id/delete-request', async (c) => {
  const user = await requireRole(c, ['admin']);
  const db = c.env.DB;
  const id = c.req.param('id');

  const row = await firstRow<{ id: string; term_en: string; subject_code: string | null }>(
    db, 'SELECT id, term_en, subject_code FROM vocabulary WHERE id=?', [id],
  );
  if (!row) throw new ApiError('NOT_FOUND', '词汇不存在');

  const existing = await firstRow<{ id: string }>(
    db,
    `SELECT id FROM vocab_proposals WHERE target_vocab_id=? AND note='delete_request' AND status='pending' LIMIT 1`,
    [id],
  );
  if (existing) return ok({ proposal_id: existing.id, requested: true, already_exists: true });

  const proposalId = `vp_${randomHex(10)}`;
  await db.prepare(
    `INSERT INTO vocab_proposals (id, word, context, subject_code, proposer_id, proposer_name, status, target_vocab_id, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, 'delete_request', datetime('now'))`,
  ).bind(proposalId, row.term_en.toLowerCase(), `申请删除词条 ${row.term_en}`, row.subject_code, user.id, user.username, id).run();

  return ok({ proposal_id: proposalId, requested: true, already_exists: false });
});

/** 待删除词条列表（admin 词汇校对里的审核对象） */
vocabRoutes.get('/admin/vocab/delete-requests', async (c) => {
  await requireRole(c, ['admin']);
  const rows = await allRows(
    c.env.DB,
    `SELECT p.id AS proposal_id, p.target_vocab_id AS vocab_id, p.proposer_name, p.created_at,
            v.term_en, v.term_zh, v.subject_code, v.translation_status, v.source_type, v.category
     FROM vocab_proposals p
     JOIN vocabulary v ON v.id = p.target_vocab_id
     WHERE p.note='delete_request' AND p.status='pending' AND p.target_vocab_id IS NOT NULL
     ORDER BY p.created_at DESC
     LIMIT 200`,
  );
  return ok({ requests: rows, total: rows.length });
});

/** 驳回删除申请：申请记录置 rejected，词条保留 */
vocabRoutes.post('/admin/vocab/:id/delete-reject', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const id = c.req.param('id');

  const row = await firstRow<{ id: string }>(
    db, `SELECT id FROM vocab_proposals WHERE target_vocab_id=? AND note='delete_request' AND status='pending' LIMIT 1`, [id],
  );
  if (!row) throw new ApiError('NOT_FOUND', '没有待删除的词条');

  await db.prepare(`UPDATE vocab_proposals SET status='rejected', reviewed_at=datetime('now') WHERE id=?`)
    .bind(row.id).run();

  return ok({ vocab_id: id, rejected: true });
});

/** 已有自定义词汇分类列表 + 未分类词条数 */
vocabRoutes.get('/admin/vocab/categories', async (c) => {
  await requireRole(c, ['admin']);
  const categories = await c.get('ports').repositories.vocab.listCategories();
  const uncategorized = await firstRow<{ c: number }>(
    c.env.DB,
    "SELECT COUNT(*) AS c FROM vocabulary WHERE (category IS NULL OR category = '') AND (subject_code IS NULL OR subject_code = '')",
  );
  return ok({ categories, uncategorized_count: Number(uncategorized?.c ?? 0) });
});

/** 分类改名：把该分类下所有词条改成新名称；uncategorized=true 时给「未分类」词条命名分类
 *  路径带 /rename 避免被前面的 PATCH /admin/vocab/:id 抢先匹配 */
vocabRoutes.patch('/admin/vocab/categories/rename', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const body = (await c.req.json()) as { from?: unknown; to?: unknown; uncategorized?: unknown };
  const from = typeof body.from === 'string' ? body.from.trim().slice(0, 60) : '';
  const to = typeof body.to === 'string' ? body.to.trim().slice(0, 60) : '';
  if (!to) throw new ApiError('VALIDATION_FAIL', '原分类名和新分类名都不能为空');
  if (body.uncategorized === true) {
    const res = await db
      .prepare(
        "UPDATE vocabulary SET category = ?, updated_at = datetime('now') WHERE (category IS NULL OR category = '') AND (subject_code IS NULL OR subject_code = '')",
      )
      .bind(to)
      .run();
    return ok({ from: '未分类', to, updated: res.meta.changes ?? 0 });
  }
  if (!from) throw new ApiError('VALIDATION_FAIL', '原分类名和新分类名都不能为空');
  if (from === to) return ok({ from, to, updated: 0 });
  const res = await db
    .prepare("UPDATE vocabulary SET category = ?, updated_at = datetime('now') WHERE category = ?")
    .bind(to, from)
    .run();
  return ok({ from, to, updated: res.meta.changes ?? 0 });
});

/** 批量通过/更新状态：一次请求处理多条，避免前端逐条请求超时 */
vocabRoutes.post('/admin/vocab/batch-status', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const body = (await c.req.json()) as { ids?: unknown; status?: unknown; translation_status?: unknown };
  if (!Array.isArray(body.ids)) throw new ApiError('VALIDATION_FAIL', 'ids 必须是数组');
  const ids = body.ids.filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (ids.length === 0) throw new ApiError('VALIDATION_FAIL', '请选择词条');
  const status = body.status === 'approved' || body.status === 'rejected' ? body.status : 'pending';
  const translationStatus =
    body.translation_status === 'human' || body.translation_status === 'machine' ? body.translation_status : null;
  let updated = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await db
      .prepare(
        `UPDATE vocabulary SET status = ?, translation_status = COALESCE(?, translation_status), updated_at = datetime('now') WHERE id IN (${placeholders})`,
      )
      .bind(status, translationStatus, ...chunk)
      .run();
    updated += res.meta.changes ?? 0;
  }
  return ok({ updated, status });
});

/** 批量删除词条（硬删：级联清理 reviews/sources/proposals 关联） */
vocabRoutes.post('/admin/vocab/batch-delete', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const body = (await c.req.json()) as { ids?: unknown };
  if (!Array.isArray(body.ids)) throw new ApiError('VALIDATION_FAIL', 'ids 必须是数组');
  const ids = body.ids.filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (ids.length === 0) throw new ApiError('VALIDATION_FAIL', '请选择词条');
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    await db.prepare(`DELETE FROM vocab_reviews WHERE vocab_id IN (${placeholders})`).bind(...chunk).run();
    await db.prepare(`DELETE FROM vocab_sources WHERE vocab_id IN (${placeholders})`).bind(...chunk).run();
    await db
      .prepare(
        `UPDATE vocab_proposals SET target_vocab_id=NULL, status='rejected', reviewed_at=datetime('now') WHERE target_vocab_id IN (${placeholders})`,
      )
      .bind(...chunk)
      .run();
    const res = await db.prepare(`DELETE FROM vocabulary WHERE id IN (${placeholders})`).bind(...chunk).run();
    deleted += res.meta.changes ?? 0;
  }
  return ok({ deleted });
});

/** 自定义导入词汇：管理后台粘贴/解析后的词条，可新建分类；默认进待校对（pending） */
vocabRoutes.post('/admin/vocab/import', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const body = (await c.req.json()) as {
    category?: unknown;
    subject_code?: unknown;
    status?: unknown;
    items?: unknown;
  };
  const category = typeof body.category === 'string' ? body.category.trim().slice(0, 60) : '';
  if (!category) throw new ApiError('VALIDATION_FAIL', '请填写或选择导入分类');
  const subjectCode = typeof body.subject_code === 'string' && body.subject_code.trim() ? body.subject_code.trim() : null;
  const status = body.status === 'approved' ? 'approved' : 'pending';
  if (!Array.isArray(body.items)) throw new ApiError('VALIDATION_FAIL', 'items 必须是数组');
  if (body.items.length === 0) throw new ApiError('VALIDATION_FAIL', '没有可导入的词条');
  if (body.items.length > 2000) throw new ApiError('VALIDATION_FAIL', '单次最多导入 2000 条');

  const repo = ports.repositories.vocab;
  let skippedInvalid = 0;
  const records: VocabInsertRecord[] = [];
  const prefix = subjectCode ? subjectCode : 'custom';

  // 不查重、不调用 LLM：同名词条交给 upsertMany 覆盖更新，缺的释义留空；释义可由词条管理的「LLM 补全所选」补全
  for (const raw of body.items) {
    if (typeof raw !== 'object' || raw === null) {
      skippedInvalid += 1;
      continue;
    }
    const item = raw as Record<string, unknown>;
    const termEn = typeof item.term_en === 'string' ? item.term_en.trim().replace(/\s+/g, ' ') : '';
    if (!termEn || termEn.length > 120) {
      skippedInvalid += 1;
      continue;
    }
    const termZh = typeof item.term_zh === 'string' && item.term_zh.trim() ? item.term_zh.trim().slice(0, 300) : null;
    const definitionEn = typeof item.definition_en === 'string' && item.definition_en.trim() ? item.definition_en.trim().slice(0, 1000) : null;
    const definitionZh = typeof item.definition_zh === 'string' && item.definition_zh.trim() ? item.definition_zh.trim().slice(0, 1000) : null;
    const ipa = typeof item.ipa === 'string' && item.ipa.trim() ? item.ipa.trim().slice(0, 120) : null;
    const pos = typeof item.pos === 'string' && item.pos.trim() ? item.pos.trim().slice(0, 40) : null;
    records.push({
      id: `v_${prefix}_${randomHex(6)}`,
      termEn,
      termZh,
      ipa,
      pos,
      definitionEn,
      definitionZh,
      subjectCode,
      qualification: null,
      sourceType: 'custom_import',
      translationStatus: termZh ? 'human' : 'machine',
      status: status === 'approved' ? 'approved' : 'pending',
      audioStatus: 'none',
      category,
    });
  }

  const { created, updated } = await repo.upsertMany(records);

  return ok({
    category,
    subject_code: subjectCode,
    status,
    created,
    updated,
    skipped_invalid: skippedInvalid,
  });
});

/** 管理后台批量 LLM 补全：只补所选词条缺失的释义，已有内容不改写；单次最多 20 条 */
vocabRoutes.post('/admin/vocab/batch-complete', async (c) => {
  await requireRole(c, ['admin']);
  const ports = c.get('ports');
  const db = c.env.DB;
  const body = (await c.req.json()) as { ids?: unknown };
  if (!Array.isArray(body.ids)) throw new ApiError('VALIDATION_FAIL', 'ids 必须是数组');
  const ids = body.ids.filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (ids.length === 0) throw new ApiError('VALIDATION_FAIL', '请选择词条');
  if (ids.length > 20) throw new ApiError('VALIDATION_FAIL', '单次最多补全 20 条');

  const rows = await allRows<{
    id: string;
    term_en: string;
    term_zh: string | null;
    definition_en: string | null;
    definition_zh: string | null;
  }>(
    db,
    'SELECT id, term_en, term_zh, definition_en, definition_zh FROM vocabulary WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
  );

  const repo = ports.repositories.vocab;
  let completed = 0;
  let skipped = 0;
  let failed = 0;
  let firstError = '';
  for (const row of rows) {
    const needZh = !row.term_zh?.trim();
    const needDefEn = !row.definition_en?.trim();
    const needDefZh = !row.definition_zh?.trim();
    if (!needZh && !needDefEn && !needDefZh) {
      skipped += 1;
      continue;
    }
    try {
      const messages = [
        {
          role: 'system' as const,
          content: '你是学科术语词典编辑。根据给定的英文术语和已有释义，补齐缺失的中文释义、英文释义或中文解释，已有的内容必须原样保留、不得改写。只输出一个 JSON 对象，不要输出其他任何文字：' +
            '{"term_zh":"中文释义","definition_en":"英文释义","definition_zh":"中文解释"}',
        },
        {
          role: 'user' as const,
          content: `英文术语：${row.term_en}\n英文释义：${row.definition_en ?? ''}\n中文释义：${row.term_zh ?? ''}\n中文解释：${row.definition_zh ?? ''}\n\n输出 JSON 对象：`,
        },
      ];
      const result = await ports.llm.completeScore({ purpose: 'score', messages, stream: false });
      if (!result.ok) {
        failed += 1;
        if (!firstError) firstError = result.message;
        continue;
      }
      const parsed = parseVocabDefinition(result.content);
      const patch: { termZh?: string | null; definitionEn?: string | null; definitionZh?: string | null } = {};
      if (needZh && parsed.zh) patch.termZh = parsed.zh.slice(0, 300);
      if (needDefEn && parsed.definitionEn) patch.definitionEn = parsed.definitionEn.slice(0, 1000);
      if (needDefZh && parsed.definitionZh) patch.definitionZh = parsed.definitionZh.slice(0, 1000);
      if (Object.keys(patch).length === 0) {
        failed += 1;
        if (!firstError) firstError = 'LLM 未返回可用释义';
        continue;
      }
      await repo.updateFields(row.id, patch);
      completed += 1;
    } catch (e) {
      failed += 1;
      if (!firstError) firstError = e instanceof Error ? e.message : '补全失败';
    }
  }

  return ok({
    completed,
    skipped,
    failed,
    not_found: ids.length - rows.length,
    error: firstError || undefined,
  });
});

// ========== Admin 清理端点 ==========

/** admin 删除一条 vocabulary（硬删：级联清 reviews/sources/proposals 关联） */
vocabRoutes.delete('/admin/vocab/:id', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const id = c.req.param('id');

  const row = await firstRow<{ id: string; term_en: string }>(
    db, 'SELECT id, term_en FROM vocabulary WHERE id=?', [id],
  );
  if (!row) throw new ApiError('NOT_FOUND', '词汇不存在');

  // 级联清理
  await db.prepare(`DELETE FROM vocab_reviews WHERE vocab_id=?`).bind(id).run();
  await db.prepare(`DELETE FROM vocab_sources WHERE vocab_id=?`).bind(id).run();
  await db.prepare(`DELETE FROM vocabulary WHERE id=?`).bind(id).run();
  // proposals 的 target_vocab_id 设 NULL（保留申请记录，但不再关联已删词汇）
  await db.prepare(`UPDATE vocab_proposals SET target_vocab_id=NULL, status='rejected', reviewed_at=datetime('now') WHERE target_vocab_id=?`).bind(id).run();

  return ok({ deleted: id, term_en: row.term_en });
});

/** admin 批量清理 proposals（按 status 删除）
 *  POST /admin/vocab/proposals/cleanup
 *  body: { status?: 'pending'|'approved'|'merged'|'rejected', all?: boolean }
 */
vocabRoutes.post('/admin/vocab/proposals/cleanup', async (c) => {
  await requireRole(c, ['admin']);
  const db = c.env.DB;
  const body = await c.req.json<{ status?: string; all?: boolean; older_than_days?: number }>();

  let where: string;
  const bindings: unknown[] = [];

  if (body.all) {
    where = `WHERE 1=1`;
  } else if (body.status && ['pending', 'approved', 'merged', 'rejected'].includes(body.status)) {
    where = `WHERE status=?`;
    bindings.push(body.status);
  } else {
    throw new ApiError('VALIDATION_FAIL', '必须提供 status 或 all=true');
  }

  if (body.older_than_days && body.older_than_days > 0) {
    where += ` AND created_at < datetime('now', ?)`;
    bindings.push(`-${body.older_than_days} days`);
  }

  const before = await firstRow<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM vocab_proposals ${where}`, bindings);
  await db.prepare(`DELETE FROM vocab_proposals ${where}`).bind(...bindings).run();

  return ok({
    deleted: before?.cnt ?? 0,
    filter: body.all ? 'all' : body.status,
    older_than_days: body.older_than_days ?? null,
  });
});
