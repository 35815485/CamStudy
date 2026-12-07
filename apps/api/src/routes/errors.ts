import { Hono } from 'hono';
import { errorPatchSchema, errorQuerySchema } from '@camstudy/shared';
import type { AppEnv } from '../env';
import { ApiError, ok, parseJson, parseQuery } from '../lib/http';
import { requireUser } from '../lib/auth';

export const errorRoutes = new Hono<AppEnv>();

errorRoutes.get('/errors', async (c) => {
  const user = await requireUser(c);
  const params = Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const query = parseQuery(params, errorQuerySchema);

  const conditions = ['e.student_id = ?'];
  const bindings: unknown[] = [user.id];
  if (query.is_mastered === '0' || query.is_mastered === '1') {
    conditions.push('e.is_mastered = ?');
    bindings.push(Number(query.is_mastered));
  }
  if (query.subject_id) {
    conditions.push('q.subject_id = ?');
    bindings.push(query.subject_id);
  }
  if (query.due === 'today') {
    conditions.push("e.due_at IS NOT NULL AND date(e.due_at) <= date('now')");
  }

  const rows = await c.env.DB.prepare(
    `SELECT e.*, q.stem_en, q.stem_zh, q.subject_id, q.question_type, q.marks_max
     FROM error_records e LEFT JOIN questions q ON q.id = e.question_id
     WHERE ${conditions.join(' AND ')} ORDER BY e.due_at IS NULL, e.due_at`,
  )
    .bind(...bindings)
    .all<Record<string, unknown>>();

  return ok({
    errors: (rows.results ?? []).map((row) => ({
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
      question: row.stem_en ? { stem_en: row.stem_en, stem_zh: row.stem_zh, subject_id: row.subject_id, question_type: row.question_type, marks_max: row.marks_max } : null,
    })),
  });
});

errorRoutes.patch('/errors/:id', async (c) => {
  const user = await requireUser(c);
  const input = await parseJson(c.req.raw, errorPatchSchema);
  const row = await c.env.DB.prepare('SELECT id FROM error_records WHERE id = ? AND student_id = ?')
    .bind(c.req.param('id'), user.id)
    .first<{ id: string }>();
  if (!row) throw new ApiError('NOT_FOUND', '错题记录不存在');

  const fields: string[] = [];
  const bindings: unknown[] = [];
  if (input.is_mastered !== undefined) {
    fields.push('is_mastered = ?');
    bindings.push(input.is_mastered ? 1 : 0);
  }
  if (input.error_tags_json !== undefined) {
    fields.push('error_tags_json = ?');
    bindings.push(JSON.stringify(input.error_tags_json));
  }
  if (fields.length === 0) return ok({ id: row.id });

  await c.env.DB.prepare(`UPDATE error_records SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .bind(...bindings, row.id)
    .run();
  return ok({ id: row.id, updated: true });
});
