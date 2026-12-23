/** 知识点映射端口：剑桥知识点节点 ↔ 国内知识点来源 */

export type KnowledgeMappingStatus = 'pending' | 'approved' | 'rejected';
export type KnowledgeMatchType = 'exact' | 'partial' | 'extension';

export interface KnowledgeNodeRow {
  id: string;
  subject_id: string;
  lo_id: string | null;
  code: string;
  title_en: string;
  title_zh: string | null;
  stage: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeNodeListItem extends KnowledgeNodeRow {
  subject_code?: string | null;
  pending_count: number;
  approved_count: number;
  rejected_count: number;
}

export interface KnowledgeSourceRow {
  id: string;
  subject_id: string | null;
  name: string;
  source_type: string;
  base_url: string | null;
  license_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeMappingRow {
  id: string;
  node_id: string;
  source_id: string;
  source_locator: string;
  source_title: string | null;
  source_url: string | null;
  match_type: KnowledgeMatchType;
  confidence: number;
  status: KnowledgeMappingStatus;
  note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeMappingListItem extends KnowledgeMappingRow {
  node_code: string;
  node_title_en: string;
  node_title_zh: string | null;
  subject_id: string;
  subject_code: string | null;
  source_name: string;
}

export interface KnowledgeNodeFilter {
  subjectId?: string;
  q?: string;
  limit?: number;
}

export interface KnowledgeMappingFilter {
  nodeId?: string;
  subjectId?: string;
  sourceId?: string;
  status?: KnowledgeMappingStatus;
  matchType?: KnowledgeMatchType;
  q?: string;
  limit?: number;
}

export interface KnowledgeMappingInput {
  nodeId: string;
  sourceId: string;
  sourceLocator: string;
  sourceTitle?: string | null;
  sourceUrl?: string | null;
  matchType?: KnowledgeMatchType;
  confidence?: number;
  status?: KnowledgeMappingStatus;
  note?: string | null;
  reviewedBy?: string | null;
}

export interface KnowledgeRepository {
  /** 把已通过的 learning_outcomes 同步成节点，返回新增数 */
  syncNodesFromLearningOutcomes(subjectId?: string): Promise<number>;
  listNodes(filter: KnowledgeNodeFilter): Promise<KnowledgeNodeListItem[]>;
  findNodeById(id: string): Promise<KnowledgeNodeRow | null>;
  findNodeBySubjectCode(subjectId: string, code: string): Promise<KnowledgeNodeRow | null>;
  createNode(input: {
    id: string;
    subjectId: string;
    loId?: string | null;
    code: string;
    titleEn: string;
    titleZh?: string | null;
    stage?: string | null;
  }): Promise<KnowledgeNodeRow | null>;

  listSources(subjectId?: string): Promise<KnowledgeSourceRow[]>;
  findSourceById(id: string): Promise<KnowledgeSourceRow | null>;
  createSource(input: {
    id: string;
    subjectId?: string | null;
    name: string;
    sourceType: string;
    baseUrl?: string | null;
    licenseNote?: string | null;
  }): Promise<KnowledgeSourceRow | null>;
  removeSource(id: string): Promise<number>;

  listMappings(filter: KnowledgeMappingFilter): Promise<KnowledgeMappingListItem[]>;
  findMappingById(id: string): Promise<KnowledgeMappingRow | null>;
  createMapping(input: KnowledgeMappingInput & { id: string }): Promise<KnowledgeMappingRow | null>;
  updateMapping(
    id: string,
    patch: Partial<Omit<KnowledgeMappingInput, 'nodeId' | 'sourceId'>> & { nodeId?: string; sourceId?: string },
  ): Promise<KnowledgeMappingRow | null>;
  reviewMapping(
    id: string,
    status: KnowledgeMappingStatus,
    reviewedBy: string,
  ): Promise<KnowledgeMappingRow | null>;
  bulkReviewMappings(
    ids: string[],
    status: KnowledgeMappingStatus,
    reviewedBy: string,
  ): Promise<number>;
  removeMapping(id: string): Promise<number>;
  mappingStats(): Promise<Record<KnowledgeMappingStatus, number>>;
}
