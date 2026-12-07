import type { AppPorts, DiagnosisLoRow } from '../ports';
import type { SessionUser } from '../lib/auth';

/** 单条薄弱 LO（阈值以下的项） */
export interface WeakLo {
  lo_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  content_stage: string | null;
  subject_id: string;
  percentage: number;
  marks_gained: number;
  marks_max: number;
  attempt_count: number;
}

/** AS 缺口（前置 LO 的得分率 < 阈值，但当前 AL LO 已作答） */
export interface PrerequisiteGap {
  subject_id: string;
  lo_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  percentage: number;
  gaps: string;
}

export interface DiagnosisResult {
  weak: WeakLo[];
  prerequisite_gaps: PrerequisiteGap[];
  total_attempts: number;
}

/** 薄弱阈值：得分率低于 60% 视为薄弱 */
const WEAK_THRESHOLD = 60;

/**
 * P3-05 C 项：学情诊断
 * 1. 薄弱 LO：学生在该 LO 上得分率 < 60%
 * 2. AS 缺口回溯：当学生在 A Level LO 上有作答，但其 prerequisite_ids_json
 *    引用的前置 LO（AS 阶段）没有作答记录或得分率低，则输出 gap
 */
export async function diagnoseStudent(ports: AppPorts, user: SessionUser): Promise<DiagnosisResult> {
  const rows = await ports.repositories.attempts.diagnoseByStudent(user.id);

  const weak: WeakLo[] = [];
  for (const row of rows) {
    if (row.marks_max <= 0) continue;
    const pct = Math.round((row.marks_gained / row.marks_max) * 100);
    if (pct < WEAK_THRESHOLD) {
      weak.push({
        lo_id: row.lo_id,
        code: row.code,
        title_en: row.title_en,
        title_zh: row.title_zh,
        content_stage: row.content_stage,
        subject_id: row.subject_id,
        percentage: pct,
        marks_gained: row.marks_gained,
        marks_max: row.marks_max,
        attempt_count: row.attempt_count,
      });
    }
  }

  // 薄弱 LO 索引（lo_id → row）
  const loIndex = new Map(rows.map((r) => [r.lo_id, r]));

  // AS 缺口回溯：遍历非薄弱的 AL LO，检查其前置 LO 是否无记录或薄弱
  const gaps: PrerequisiteGap[] = [];
  const gapSeen = new Set<string>();
  for (const row of rows) {
    let prereqIds: string[] = [];
    try {
      prereqIds = JSON.parse(row.prerequisite_ids_json || '[]') as string[];
    } catch {
      continue;
    }
    if (prereqIds.length === 0) continue;

    for (const prereqId of prereqIds) {
      const key = `${row.lo_id}:${prereqId}`;
      if (gapSeen.has(key)) continue;

      const prereqRow = loIndex.get(prereqId);
      let gapDetail: string;
      if (!prereqRow) {
        gapDetail = 'no_attempt';
      } else {
        const prereqPct =
          prereqRow.marks_max > 0 ? Math.round((prereqRow.marks_gained / prereqRow.marks_max) * 100) : 0;
        if (prereqPct >= WEAK_THRESHOLD) continue;
        gapDetail = `weak_${prereqPct}pct`;
      }

      gapSeen.add(key);
      gaps.push({
        subject_id: row.subject_id,
        lo_id: prereqId,
        code: prereqRow?.code ?? '(unknown)',
        title_en: prereqRow?.title_en ?? prereqId,
        title_zh: prereqRow?.title_zh ?? null,
        percentage: prereqRow ? Math.round((prereqRow.marks_gained / prereqRow.marks_max) * 100) : 0,
        gaps: gapDetail,
      });
    }
  }

  const totalAttempts = new Set<string>(rows.map((r) => r.lo_id)).size;

  return { weak, prerequisite_gaps: gaps, total_attempts: totalAttempts };
}
