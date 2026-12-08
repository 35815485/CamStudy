import { Hono } from 'hono';
import { errorPatchSchema, errorQuerySchema, errorReviewSchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson, parseQuery } from '../lib/http';
import { requireUser } from '../lib/auth';
import { reviewErrorRecord, type ReviewRating } from '../services/review';

export const errorRoutes = new Hono<AppEnv>();

errorRoutes.get('/errors', async (c) => {
  const repo = c.get('ports').repositories.errors;
  const user = await requireUser(c);
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const query = parseQuery(params, errorQuerySchema);

  const rows = await repo.list(user.id, {
    is_mastered: query.is_mastered,
    subject_id: query.subject_id,
    due: query.due,
    error_tag: query.error_tag,
  });

  return ok({
    errors: rows.map((row) => ({
      id: row.id,
      question_id: row.question_id,
      first_wrong_at: row.first_wrong_at,
      due_at: row.due_at,
      is_mastered: Boolean(row.is_mastered),
      fsrs_stability: row.fsrs_stability,
      fsrs_difficulty: row.fsrs_difficulty,
      fsrs_reps: row.fsrs_reps,
      fsrs_lapses: row.fsrs_lapses,
      error_tags: JSON.parse(String(row.error_tags_json ?? '[]')) as string[],
      lo_codes: JSON.parse(String(row.lo_ids_json ?? '[]')) as string[],
      question: row.stem_en
        ? {
            stem_en: row.stem_en,
            stem_zh: row.stem_zh,
            subject_id: row.subject_id,
            question_type: row.question_type,
            marks_max: row.marks_max,
          }
        : null,
    })),
  });
});

errorRoutes.patch('/errors/:id', async (c) => {
  const repo = c.get('ports').repositories.errors;
  const user = await requireUser(c);
  const input = await parseJson(c.req.raw, errorPatchSchema);
  const row = await repo.findOwned(c.req.param('id'), user.id);
  if (!row) throw new ApiError('NOT_FOUND', '错题记录不存在');

  if (input.is_mastered === undefined && input.error_tags_json === undefined) return ok({ id: row.id });

  await repo.patch(row.id, {
    is_mastered: input.is_mastered,
    error_tags_json: input.error_tags_json,
  });
  return ok({ id: row.id, updated: true });
});

/** 复习自评：按 ts-fsrs 重排到期时间 */
errorRoutes.post('/errors/:id/review', async (c) => {
  const repo = c.get('ports').repositories.errors;
  const user = await requireUser(c);
  const id = c.req.param('id');
  const input = await parseJson(c.req.raw, errorReviewSchema);
  try {
    return ok({ review: await reviewErrorRecord(repo, id, user.id, input.rating as ReviewRating) });
  } catch (error) {
    if (error instanceof Error && error.message === 'ERROR_RECORD_NOT_FOUND') {
      throw new ApiError('NOT_FOUND', '错题记录不存在');
    }
    throw error;
  }
});
