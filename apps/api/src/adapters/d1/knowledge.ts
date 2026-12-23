import type {
  KnowledgeMappingFilter,
  KnowledgeMappingInput,
  KnowledgeMappingListItem,
  KnowledgeMappingRow,
  KnowledgeMappingStatus,
  KnowledgeNodeFilter,
  KnowledgeNodeListItem,
  KnowledgeNodeRow,
  KnowledgeRepository,
  KnowledgeSourceRow,
} from '../../ports';
import { allRows, firstRow, runSql } from './common';

/** 知识点映射（0020）：只操作 knowledge_* 四张新表，不触碰既有表结构 */
export class D1KnowledgeRepository implements KnowledgeRepository {
  constructor(private readonly db: D1Database) {}

  async syncNodesFromLearningOutcomes(subjectId?: string): Promise<number> {
    const where = subjectId ? "AND u.subject_id = ?" : '';
    const bindings = subjectId ? [subjectId] : [];
    const result = await runSql(
      this.db,
      `INSERT OR IGNORE INTO knowledge_nodes (id, subject_id, lo_id, code, title_en, title_zh, stage)
       SELECT 'kn_' || lo.id, u.subject_id, lo.id, lo.code, lo.title_en, lo.title_zh, lo.content_stage
       FROM learning_outcomes lo JOIN units u ON u.id = lo.unit_id
       WHERE lo.status = 'approved' ${where}`,
      bindings,
    );
    return result.meta?.changes ?? 0;
  }

  listNodes(filter: KnowledgeNodeFilter): Promise<KnowledgeNodeListItem[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.subjectId) {
      conditions.push('n.subject_id = ?');
      bindings.push(filter.subjectId);
    }
    if (filter.q) {
      conditions.push('(n.code LIKE ? OR n.title_en LIKE ? OR n.title_zh LIKE ?)');
      const like = `%${filter.q}%`;
      bindings.push(like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ? `LIMIT ${Math.min(Math.max(filter.limit, 1), 2000)}` : '';
    return allRows<KnowledgeNodeListItem>(
      this.db,
      `SELECT n.*, s.code AS subject_code,
         (SELECT COUNT(*) FROM knowledge_mappings m WHERE m.node_id = n.id AND m.status = 'pending') AS pending_count,
         (SELECT COUNT(*) FROM knowledge_mappings m WHERE m.node_id = n.id AND m.status = 'approved') AS approved_count,
         (SELECT COUNT(*) FROM knowledge_mappings m WHERE m.node_id = n.id AND m.status = 'rejected') AS rejected_count
       FROM knowledge_nodes n LEFT JOIN subjects s ON s.id = n.subject_id
       ${where}
       ORDER BY s.code, n.code
       ${limit}`,
      bindings,
    );
  }

  findNodeById(id: string): Promise<KnowledgeNodeRow | null> {
    return firstRow<KnowledgeNodeRow>(this.db, 'SELECT * FROM knowledge_nodes WHERE id = ?', [id]);
  }

  findNodeBySubjectCode(subjectId: string, code: string): Promise<KnowledgeNodeRow | null> {
    return firstRow<KnowledgeNodeRow>(
      this.db,
      'SELECT * FROM knowledge_nodes WHERE subject_id = ? AND code = ?',
      [subjectId, code],
    );
  }

  async createNode(input: {
    id: string;
    subjectId: string;
    loId?: string | null;
    code: string;
    titleEn: string;
    titleZh?: string | null;
    stage?: string | null;
  }): Promise<KnowledgeNodeRow | null> {
    await runSql(
      this.db,
      `INSERT INTO knowledge_nodes (id, subject_id, lo_id, code, title_en, title_zh, stage)
       VALUES (?,?,?,?,?,?,?)`,
      [
        input.id,
        input.subjectId,
        input.loId ?? null,
        input.code,
        input.titleEn,
        input.titleZh ?? null,
        input.stage ?? null,
      ],
    );
    return this.findNodeById(input.id);
  }

  listSources(subjectId?: string): Promise<KnowledgeSourceRow[]> {
    if (subjectId) {
      return allRows<KnowledgeSourceRow>(
        this.db,
        'SELECT * FROM knowledge_sources WHERE subject_id = ? OR subject_id IS NULL ORDER BY source_type, name',
        [subjectId],
      );
    }
    return allRows<KnowledgeSourceRow>(this.db, 'SELECT * FROM knowledge_sources ORDER BY source_type, name');
  }

  findSourceById(id: string): Promise<KnowledgeSourceRow | null> {
    return firstRow<KnowledgeSourceRow>(this.db, 'SELECT * FROM knowledge_sources WHERE id = ?', [id]);
  }

  async createSource(input: {
    id: string;
    subjectId?: string | null;
    name: string;
    sourceType: string;
    baseUrl?: string | null;
    licenseNote?: string | null;
  }): Promise<KnowledgeSourceRow | null> {
    await runSql(
      this.db,
      `INSERT INTO knowledge_sources (id, subject_id, name, source_type, base_url, license_note)
       VALUES (?,?,?,?,?,?)`,
      [
        input.id,
        input.subjectId ?? null,
        input.name,
        input.sourceType,
        input.baseUrl ?? null,
        input.licenseNote ?? null,
      ],
    );
    return this.findSourceById(input.id);
  }

  async removeSource(id: string): Promise<number> {
    const result = await runSql(this.db, 'DELETE FROM knowledge_sources WHERE id = ?', [id]);
    return result.meta?.changes ?? 0;
  }

  listMappings(filter: KnowledgeMappingFilter): Promise<KnowledgeMappingListItem[]> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filter.nodeId) {
      conditions.push('m.node_id = ?');
      bindings.push(filter.nodeId);
    }
    if (filter.subjectId) {
      conditions.push('n.subject_id = ?');
      bindings.push(filter.subjectId);
    }
    if (filter.sourceId) {
      conditions.push('m.source_id = ?');
      bindings.push(filter.sourceId);
    }
    if (filter.status) {
      conditions.push('m.status = ?');
      bindings.push(filter.status);
    }
    if (filter.matchType) {
      conditions.push('m.match_type = ?');
      bindings.push(filter.matchType);
    }
    if (filter.q) {
      conditions.push('(n.code LIKE ? OR n.title_en LIKE ? OR n.title_zh LIKE ? OR m.source_title LIKE ? OR m.source_locator LIKE ? OR m.note LIKE ?)');
      const like = `%${filter.q}%`;
      bindings.push(like, like, like, like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ? `LIMIT ${Math.min(Math.max(filter.limit, 1), 500)}` : 'LIMIT 200';
    return allRows<KnowledgeMappingListItem>(
      this.db,
      `SELECT m.*, n.code AS node_code, n.title_en AS node_title_en, n.title_zh AS node_title_zh,
              n.subject_id AS subject_id, s.code AS subject_code, src.name AS source_name
       FROM knowledge_mappings m
       JOIN knowledge_nodes n ON n.id = m.node_id
       JOIN knowledge_sources src ON src.id = m.source_id
       LEFT JOIN subjects s ON s.id = n.subject_id
       ${where}
       ORDER BY CASE m.status WHEN 'pending' THEN 0 ELSE 1 END, m.confidence DESC, m.updated_at DESC
       ${limit}`,
      bindings,
    );
  }

  findMappingById(id: string): Promise<KnowledgeMappingRow | null> {
    return firstRow<KnowledgeMappingRow>(this.db, 'SELECT * FROM knowledge_mappings WHERE id = ?', [id]);
  }

  async createMapping(input: KnowledgeMappingInput & { id: string }): Promise<KnowledgeMappingRow | null> {
    const status: KnowledgeMappingStatus = input.status ?? 'pending';
    await runSql(
      this.db,
      `INSERT INTO knowledge_mappings
        (id, node_id, source_id, source_locator, source_title, source_url, match_type, confidence, status, note, reviewed_by, reviewed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        input.id,
        input.nodeId,
        input.sourceId,
        input.sourceLocator ?? '',
        input.sourceTitle ?? null,
        input.sourceUrl ?? null,
        input.matchType ?? 'partial',
        input.confidence ?? 0,
        status,
        input.note ?? null,
        input.reviewedBy ?? null,
        status === 'pending' ? null : new Date().toISOString(),
      ],
    );
    return this.findMappingById(input.id);
  }

  async updateMapping(
    id: string,
    patch: Partial<Omit<KnowledgeMappingInput, 'nodeId' | 'sourceId'>> & { nodeId?: string; sourceId?: string },
  ): Promise<KnowledgeMappingRow | null> {
    const sets: string[] = [];
    const bindings: unknown[] = [];
    const push = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      bindings.push(val);
    };
    if (patch.nodeId !== undefined) push('node_id', patch.nodeId);
    if (patch.sourceId !== undefined) push('source_id', patch.sourceId);
    if (patch.sourceLocator !== undefined) push('source_locator', patch.sourceLocator);
    if (patch.sourceTitle !== undefined) push('source_title', patch.sourceTitle);
    if (patch.sourceUrl !== undefined) push('source_url', patch.sourceUrl);
    if (patch.matchType !== undefined) push('match_type', patch.matchType);
    if (patch.confidence !== undefined) push('confidence', patch.confidence);
    if (patch.note !== undefined) push('note', patch.note);
    if (patch.status !== undefined) {
      push('status', patch.status);
      if (patch.status === 'pending') {
        sets.push('reviewed_by = NULL', 'reviewed_at = NULL');
      } else {
        push('reviewed_by', patch.reviewedBy ?? null);
        push('reviewed_at', new Date().toISOString());
      }
    }
    if (!sets.length) return this.findMappingById(id);
    sets.push("updated_at = datetime('now')");
    bindings.push(id);
    await runSql(this.db, `UPDATE knowledge_mappings SET ${sets.join(', ')} WHERE id = ?`, bindings);
    return this.findMappingById(id);
  }

  async reviewMapping(
    id: string,
    status: KnowledgeMappingStatus,
    reviewedBy: string,
  ): Promise<KnowledgeMappingRow | null> {
    await runSql(
      this.db,
      `UPDATE knowledge_mappings
       SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [status, reviewedBy, new Date().toISOString(), id],
    );
    return this.findMappingById(id);
  }

  async bulkReviewMappings(
    ids: string[],
    status: KnowledgeMappingStatus,
    reviewedBy: string,
  ): Promise<number> {
    if (!ids.length) return 0;
    const placeholders = ids.map(() => '?').join(',');
    const result = await runSql(
      this.db,
      `UPDATE knowledge_mappings
       SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = datetime('now')
       WHERE id IN (${placeholders})`,
      [status, reviewedBy, new Date().toISOString(), ...ids],
    );
    return result.meta?.changes ?? 0;
  }

  async removeMapping(id: string): Promise<number> {
    const result = await runSql(this.db, 'DELETE FROM knowledge_mappings WHERE id = ?', [id]);
    return result.meta?.changes ?? 0;
  }

  async mappingStats(): Promise<Record<KnowledgeMappingStatus, number>> {
    const rows = await allRows<{ status: KnowledgeMappingStatus; total: number }>(
      this.db,
      'SELECT status, COUNT(*) AS total FROM knowledge_mappings GROUP BY status',
    );
    const stats: Record<KnowledgeMappingStatus, number> = { pending: 0, approved: 0, rejected: 0 };
    for (const row of rows) stats[row.status] = Number(row.total ?? 0);
    return stats;
  }
}
