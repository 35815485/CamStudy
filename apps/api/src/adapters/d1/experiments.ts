import type {
  Experiment,
  ExperimentRepository,
  ExperimentScore,
  ExperimentScoreRepository,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';
import { randomHex } from '../../lib/crypto';

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

export class D1ExperimentRepository implements ExperimentRepository {
  constructor(private readonly db: D1Database) {}

  private rowToExp(row: Record<string, unknown>): Experiment {
    return {
      id: String(row.id),
      subject_id: String(row.subject_id),
      paper_id: row.paper_id ? String(row.paper_id) : null,
      title_en: String(row.title_en),
      title_zh: String(row.title_zh),
      description_en: row.description_en ? String(row.description_en) : null,
      description_zh: row.description_zh ? String(row.description_zh) : null,
      steps: JSON.parse(String(row.steps)),
      rubric: JSON.parse(String(row.rubric)),
      total_marks: Number(row.total_marks),
      duration_min: row.duration_min ? Number(row.duration_min) : null,
      learning_objective: row.learning_objective ? String(row.learning_objective) : null,
      status: row.status === 'draft' ? 'draft' : 'published',
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  async list(query: { subject_id?: string; status?: 'draft' | 'published'; limit?: number }): Promise<Experiment[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (query.subject_id) { conds.push('subject_id = ?'); params.push(query.subject_id); }
    if (query.status) { conds.push('status = ?'); params.push(query.status); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const limit = query.limit ?? 100;
    const rows = await allRows<Record<string, unknown>>(
      this.db,
      `SELECT * FROM experiments ${where} ORDER BY updated_at DESC LIMIT ${limit}`,
      params,
    );
    return rows.map((r) => this.rowToExp(r));
  }

  async getById(id: string): Promise<Experiment | null> {
    const row = await firstRow<Record<string, unknown>>(this.db, 'SELECT * FROM experiments WHERE id = ?', [id]);
    return row ? this.rowToExp(row) : null;
  }

  async create(input: Omit<Experiment, 'id' | 'created_at' | 'updated_at'>): Promise<Experiment> {
    const id = `exp_${randomHex(14)}`;
    const t = now();
    await runSql(
      this.db,
      `INSERT INTO experiments (id, subject_id, paper_id, title_en, title_zh, description_en, description_zh, steps, rubric, total_marks, duration_min, learning_objective, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.subject_id,
        input.paper_id ?? null,
        input.title_en,
        input.title_zh,
        input.description_en ?? null,
        input.description_zh ?? null,
        JSON.stringify(input.steps),
        JSON.stringify(input.rubric),
        input.total_marks,
        input.duration_min ?? null,
        input.learning_objective ?? null,
        input.status,
        t,
        t,
      ],
    );
    return (await this.getById(id))!;
  }

  async update(id: string, patch: Partial<Experiment>): Promise<Experiment | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    const merged = { ...existing, ...patch };
    const cols: string[] = [];
    const params: unknown[] = [];
    const fields: Array<[string, unknown]> = [
      ['subject_id', merged.subject_id],
      ['paper_id', merged.paper_id],
      ['title_en', merged.title_en],
      ['title_zh', merged.title_zh],
      ['description_en', merged.description_en],
      ['description_zh', merged.description_zh],
      ['steps', JSON.stringify(merged.steps)],
      ['rubric', JSON.stringify(merged.rubric)],
      ['total_marks', merged.total_marks],
      ['duration_min', merged.duration_min],
      ['learning_objective', merged.learning_objective],
      ['status', merged.status],
      ['updated_at', now()],
    ];
    for (const [col, val] of fields) { cols.push(`${col} = ?`); params.push(val); }
    params.push(id);
    await runSql(this.db, `UPDATE experiments SET ${cols.join(', ')} WHERE id = ?`, params);
    return this.getById(id);
  }

  async delete(id: string): Promise<boolean> {
    const res = await runSql(this.db, 'DELETE FROM experiments WHERE id = ?', [id]);
    return (res.meta?.changes ?? 0) > 0;
  }
}

export class D1ExperimentScoreRepository implements ExperimentScoreRepository {
  constructor(private readonly db: D1Database) {}

  private rowToScore(row: Record<string, unknown>): ExperimentScore {
    return {
      id: String(row.id),
      experiment_id: String(row.experiment_id),
      student_id: String(row.student_id),
      grade_json: JSON.parse(String(row.grade_json)),
      total_marks: Number(row.total_marks),
      max_marks: Number(row.max_marks),
      notes: row.notes ? String(row.notes) : null,
      graded_by: row.graded_by ? String(row.graded_by) : null,
      graded_at: String(row.graded_at),
      created_at: String(row.created_at),
    };
  }

  async list(query: { experiment_id?: string; student_id?: string; limit?: number }): Promise<ExperimentScore[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (query.experiment_id) { conds.push('experiment_id = ?'); params.push(query.experiment_id); }
    if (query.student_id) { conds.push('student_id = ?'); params.push(query.student_id); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const limit = query.limit ?? 200;
    const rows = await allRows<Record<string, unknown>>(
      this.db,
      `SELECT * FROM experiment_scores ${where} ORDER BY graded_at DESC LIMIT ${limit}`,
      params,
    );
    return rows.map((r) => this.rowToScore(r));
  }

  async getById(id: string): Promise<ExperimentScore | null> {
    const row = await firstRow<Record<string, unknown>>(this.db, 'SELECT * FROM experiment_scores WHERE id = ?', [id]);
    return row ? this.rowToScore(row) : null;
  }

  async submit(input: {
    experiment_id: string;
    student_id: string;
    grade_json: unknown[];
    total_marks: number;
    max_marks: number;
    notes?: string;
    graded_by: string;
  }): Promise<ExperimentScore> {
    const id = `exp_sc_${randomHex(14)}`;
    const t = now();
    await runSql(
      this.db,
      `INSERT INTO experiment_scores (id, experiment_id, student_id, grade_json, total_marks, max_marks, notes, graded_by, graded_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.experiment_id,
        input.student_id,
        JSON.stringify(input.grade_json),
        input.total_marks,
        input.max_marks,
        input.notes ?? null,
        input.graded_by,
        t,
        t,
      ],
    );
    return (await this.getById(id))!;
  }

  async delete(id: string): Promise<boolean> {
    const res = await runSql(this.db, 'DELETE FROM experiment_scores WHERE id = ?', [id]);
    return (res.meta?.changes ?? 0) > 0;
  }
}
