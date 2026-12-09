import { describe, expect, it } from 'vitest';
import { retrieve } from '../src/services/rag';
import type { RagRepository, RagChunk } from '../src/ports';

describe('P5-VE services/rag.ts', () => {
  const mockRepo: RagRepository = {
    search: async (q): Promise<RagChunk[]> => [
      { chunk_id: 1, content: `fts hit: ${q}` },
      { chunk_id: 2, content: 'another hit' },
    ],
    counts: async () => ({ chunks: 100, fts: 100 }),
    rebuild: async () => {},
    findChunksByIds: async (ids): Promise<RagChunk[]> =>
      ids.map((id, i) => ({ chunk_id: id, content: `vector hit ${i}` })),
    findAllChunks: async () => [],
  };

  it('P5-VE-05 fts 模式正常返回', async () => {
    const r = await retrieve(mockRepo, 'photosynthesis', { mode: 'fts' });
    expect(r.mode).toBe('fts');
    expect(r.chunks.length).toBe(2);
    expect(r.chunks[0].content).toContain('fts hit');
  });

  it('P5-VE-06 vector 未启用自动降级 FTS', async () => {
    const r = await retrieve(mockRepo, 'photosynthesis', { mode: 'vector', vectorize: null });
    expect(r.mode).toBe('fts'); // 不是 vector！降级后
    expect(r.note).toMatch(/Vectorize 未启用/);
    expect(r.chunks.length).toBe(2);
  });

  it('P5-VE-07 vector 异常自动降级 FTS', async () => {
    const brokenVectorize = {
      async generateEmbedding() { throw new Error('network timeout'); },
      async upsert() { return 0; },
      async query() { return []; },
      async delete() { return 0; },
    };
    const r = await retrieve(mockRepo, 'photosynthesis', { mode: 'vector', vectorize: brokenVectorize });
    expect(r.mode).toBe('fts');
    expect(r.note).toMatch(/Vectorize 异常/);
    expect(r.chunks.length).toBe(2);
  });

  it('P5-VE-08 空 query → 空 chunks', async () => {
    const r = await retrieve(mockRepo, '', { mode: 'fts' });
    expect(r.chunks).toEqual([]);
    expect(r.mode).toBe('fts');
  });

  it('P5-VE-07b off 模式静默跳过', async () => {
    const r = await retrieve(mockRepo, 'anything', { mode: 'off' });
    expect(r.chunks).toEqual([]);
    expect(r.mode).toBe('off');
  });
});
