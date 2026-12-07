import type { SubjectRepository } from '../ports';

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

export async function listSubjects(
  repo: SubjectRepository,
  filter?: { q?: string; qualification?: string },
): Promise<SubjectDto[]> {
  const rows = await repo.list(filter);
  return rows.map((row) => {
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

export async function loadSubjectDetail(
  repo: SubjectRepository,
  key: { code?: string; id?: string },
): Promise<SubjectDetail | null> {
  const row = await repo.findWithIndex(key);
  if (!row) return null;

  const paperRows = await repo.listPapers(row.id);

  const sectionRows = await repo.listPaperSections(row.id);

  const comboRows = await repo.listCombos(row.id);

  const versionRows = await repo.listVersions(row.id);

  const prereqRows = await repo.listPrerequisites(row.id);

  const papers: PaperDto[] = paperRows.map((paper) => ({
    paper_type: paper.paper_type,
    tier: paper.tier,
    duration_min: paper.duration_min,
    marks: paper.marks,
    weight: paper.weight,
    qtype: paper.qtype,
    is_practical: Boolean(paper.is_practical),
    grading_mode: paper.grading_mode,
    sections: sectionRows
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
    combos: comboRows.map((combo) => ({
      qualification: combo.qualification,
      papers: parseJson<string[]>(combo.papers_json, []),
      weights: combo.weights_json ? parseJson<Record<string, number> | null>(combo.weights_json, null) : null,
    })),
    versions: versionRows.map((v) => ({
      id: v.id,
      version: v.version,
      exam_years: parseJson<string[]>(v.exam_years_json, []),
      valid_from: v.valid_from,
      valid_to: v.valid_to,
    })),
    prerequisites: prereqRows,
  };
}
