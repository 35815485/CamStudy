import type { Env } from '../env';

export interface PaperSectionDto {
  section_key: string;
  title_en: string | null;
  title_zh: string | null;
  choose_count: number | null;
  question_count: number | null;
  marks_per_q: number | null;
}

export interface PaperDto {
  paper_type: string;
  tier: string | null;
  duration_min: number | null;
  marks: number | null;
  weight: number | null;
  qtype: string | null;
  is_practical: boolean;
  grading_mode: 'mark_points' | 'rubric';
  sections: PaperSectionDto[];
}

export interface ComboDto {
  qualification: string;
  papers: string[];
  weights: Record<string, number> | null;
}

export interface SubjectDto {
  id: string;
  code: string;
  site_section: string | null;
  name_en: string;
  name_zh: string | null;
  qualifications: string[];
  has_tier: boolean;
  grading_scale: string | null;
  status: string;
}

interface SubjectRow {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
  qualification_set_json: string;
  has_tier: number;
  grading_scale: string | null;
  status: string;
  site_section: string | null;
  canonical_url: string | null;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function mapSubjectRow(row: SubjectRow): SubjectDto & { canonical_url: string | null } {
  return {
    id: row.id,
    code: row.code,
    site_section: row.site_section,
    name_en: row.name_en,
    name_zh: row.name_zh,
    qualifications: parseJson<string[]>(row.qualification_set_json, []),
    has_tier: Boolean(row.has_tier),
    grading_scale: row.grading_scale,
    status: row.status,
    canonical_url: row.canonical_url,
  };
}

const SUBJECT_SELECT = `SELECT s.id, s.code, s.name_en, s.name_zh, s.qualification_set_json, s.has_tier,
  s.grading_scale, s.status, sc.site_section, sc.canonical_url
  FROM subjects s LEFT JOIN subject_codes sc ON sc.code = s.code`;

export async function listSubjects(env: Env, filter?: { q?: string; qualification?: string }): Promise<SubjectDto[]> {
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (filter?.q) {
    conditions.push('(s.code LIKE ? OR s.name_en LIKE ? OR s.name_zh LIKE ?)');
    const like = `%${filter.q}%`;
    bindings.push(like, like, like);
  }
  if (filter?.qualification) {
    conditions.push('s.qualification_set_json LIKE ?');
    bindings.push(`%"${filter.qualification}"%`);
  }
  const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
  const statement = env.DB.prepare(`${SUBJECT_SELECT}${where} ORDER BY s.code`);
  const result = bindings.length
    ? await statement.bind(...bindings).all<SubjectRow>()
    : await statement.all<SubjectRow>();
  return (result.results ?? []).map((row) => {
    const { canonical_url: _ignored, ...dto } = mapSubjectRow(row);
    return dto;
  });
}

export interface SubjectDetail {
  subject: SubjectDto & { canonical_url: string | null };
  papers: PaperDto[];
  combos: ComboDto[];
  versions: Array<{ id: string; version: string; exam_years: string[]; valid_from: string | null; valid_to: string | null }>;
  prerequisites: Array<{ code: string; name_en: string; name_zh: string | null; kind: string; note_en: string | null; note_zh: string | null }>;
}

export async function loadSubjectDetail(env: Env, key: { code?: string; id?: string }): Promise<SubjectDetail | null> {
  const row = await env.DB.prepare(
    key.code ? `${SUBJECT_SELECT} WHERE s.code = ?` : `${SUBJECT_SELECT} WHERE s.id = ?`,
  )
    .bind(key.code ?? key.id)
    .first<SubjectRow>();
  if (!row) return null;

  const paperRows = await env.DB.prepare(
    'SELECT id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode FROM subject_papers WHERE subject_id = ? ORDER BY paper_type',
  )
    .bind(row.id)
    .all<{
      id: string;
      paper_type: string;
      tier: string | null;
      duration_min: number | null;
      marks: number | null;
      weight: number | null;
      qtype: string | null;
      is_practical: number;
      grading_mode: 'mark_points' | 'rubric';
    }>();

  const sectionRows = await env.DB.prepare(
    `SELECT ps.section_key, ps.title_en, ps.title_zh, ps.choose_count, ps.question_count, ps.marks_per_q, sp.paper_type, sp.tier
     FROM paper_sections ps JOIN subject_papers sp ON sp.id = ps.subject_paper_id
     WHERE sp.subject_id = ? ORDER BY ps.section_key`,
  )
    .bind(row.id)
    .all<{
      section_key: string;
      title_en: string | null;
      title_zh: string | null;
      choose_count: number | null;
      question_count: number | null;
      marks_per_q: number | null;
      paper_type: string;
      tier: string | null;
    }>();

  const comboRows = await env.DB.prepare(
    'SELECT qualification, papers_json, weights_json FROM paper_combos WHERE subject_id = ? ORDER BY qualification, id',
  )
    .bind(row.id)
    .all<{ qualification: string; papers_json: string; weights_json: string | null }>();

  const versionRows = await env.DB.prepare(
    'SELECT id, version, exam_years_json, valid_from, valid_to FROM syllabus_versions WHERE subject_id = ? ORDER BY valid_from',
  )
    .bind(row.id)
    .all<{ id: string; version: string; exam_years_json: string; valid_from: string | null; valid_to: string | null }>();

  const prereqRows = await env.DB.prepare(
    `SELECT pre.code, pre.name_en, pre.name_zh, p.kind, p.note_en, p.note_zh
     FROM subject_prerequisites p JOIN subjects pre ON pre.id = p.prerequisite_subject_id
     WHERE p.subject_id = ?`,
  )
    .bind(row.id)
    .all<{ code: string; name_en: string; name_zh: string | null; kind: string; note_en: string | null; note_zh: string | null }>();

  const papers: PaperDto[] = (paperRows.results ?? []).map((paper) => ({
    paper_type: paper.paper_type,
    tier: paper.tier,
    duration_min: paper.duration_min,
    marks: paper.marks,
    weight: paper.weight,
    qtype: paper.qtype,
    is_practical: Boolean(paper.is_practical),
    grading_mode: paper.grading_mode,
    sections: (sectionRows.results ?? [])
      .filter((s) => s.paper_type === paper.paper_type && (s.tier ?? null) === (paper.tier ?? null))
      .map((s) => ({
        section_key: s.section_key,
        title_en: s.title_en,
        title_zh: s.title_zh,
        choose_count: s.choose_count,
        question_count: s.question_count,
        marks_per_q: s.marks_per_q,
      })),
  }));

  return {
    subject: mapSubjectRow(row),
    papers,
    combos: (comboRows.results ?? []).map((combo) => ({
      qualification: combo.qualification,
      papers: parseJson<string[]>(combo.papers_json, []),
      weights: combo.weights_json ? parseJson<Record<string, number> | null>(combo.weights_json, null) : null,
    })),
    versions: (versionRows.results ?? []).map((v) => ({
      id: v.id,
      version: v.version,
      exam_years: parseJson<string[]>(v.exam_years_json, []),
      valid_from: v.valid_from,
      valid_to: v.valid_to,
    })),
    prerequisites: prereqRows.results ?? [],
  };
}
