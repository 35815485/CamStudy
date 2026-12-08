import { describe, expect, it, vi } from 'vitest';
import { callLlm, selectProviders, type LlmProviderConfig } from '../src/services/llmRouter';

function provider(overrides: Partial<LlmProviderConfig>): LlmProviderConfig {
  return {
    id: 'p1',
    name: 'p1',
    type: 'user_own',
    category: 'llm',
    base_url: 'https://example.com/v1',
    model_name: 'model',
    api_key: 'sk-test',
    priority: 1,
    enabled: true,
    timeout_ms: 5000,
    allowed_use: ['tutor', 'score'],
    capability: 'strong',
    fail_count: 0,
    cooldown_until: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const messages = [{ role: 'user' as const, content: 'hi' }];

describe('LLM 调度顺序与降级', () => {
  it('按 priority 依次尝试自备模型', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 500))
      .mockResolvedValueOnce(jsonResponse({ choices: [] }));

    const result = await callLlm({
      purpose: 'tutor',
      providers: [
        provider({ id: 'a', priority: 1 }),
        provider({ id: 'b', priority: 2 }),
      ],
      allow3p: false,
      messages,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.provider.id).toBe('b');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('自备全部失败且开关关闭时不调用第三方', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 500));
    const result = await callLlm({
      purpose: 'tutor',
      providers: [
        provider({ id: 'own', type: 'user_own', priority: 1 }),
        provider({ id: 'free', type: 'third_party_free', priority: 2, capability: 'weak' }),
      ],
      allow3p: false,
      messages,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('AI_UNAVAILABLE');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('开关打开后按顺序降级第三方', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({}, 500))
      .mockResolvedValueOnce(jsonResponse({ choices: [] }));
    const result = await callLlm({
      purpose: 'tutor',
      providers: [
        provider({ id: 'own', type: 'user_own', priority: 1 }),
        provider({ id: 'free', type: 'third_party_free', priority: 2 }),
      ],
      allow3p: true,
      messages,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.provider.id).toBe('free');
  });

  it('冷却中的 provider 被跳过', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    const { eligible } = selectProviders(
      [
        provider({ id: 'cooling', cooldown_until: '2026-12-07T00:10:00Z' }),
        provider({ id: 'ok', priority: 2 }),
      ],
      { purpose: 'tutor', allow3p: false, now },
    );
    expect(eligible.map((item) => item.id)).toEqual(['ok']);
  });

  it('只有弱模型时评分直接拒绝，不发出请求', async () => {
    const fetchImpl = vi.fn();
    const result = await callLlm({
      purpose: 'score',
      providers: [provider({ id: 'weak', capability: 'weak' })],
      allow3p: true,
      messages,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('AI_SCORE_UNAVAILABLE');
      expect(result.message).toContain('弱模型');
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('未授权的用途不会被调用', () => {
    const { eligible } = selectProviders([provider({ allowed_use: ['translate'] })], {
      purpose: 'score',
      allow3p: true,
      now: new Date(),
    });
    expect(eligible).toHaveLength(0);
  });

  it('cf_worker_ai 走 AI binding 而不是 fetch', async () => {
    const fetchImpl = vi.fn();
    const aiBinding = {
      run: vi.fn().mockResolvedValue({ response: '绑定返回的答案' }),
    };
    const result = await callLlm({
      purpose: 'tutor',
      providers: [provider({ id: 'cf_worker_ai', type: 'cf_worker_ai', base_url: '', api_key: '', priority: 900 })],
      allow3p: true,
      messages,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      aiBinding,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.provider.id).toBe('cf_worker_ai');
      const payload = (await result.response.json()) as { choices: Array<{ message: { content: string } }> };
      expect(payload.choices[0].message.content).toBe('绑定返回的答案');
    }
    expect(aiBinding.run).toHaveBeenCalledWith('model', expect.objectContaining({ messages }));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('cf_worker_ai 缺少 binding 时记为失败，不影响自备优先顺序', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({}, 500));
    const result = await callLlm({
      purpose: 'tutor',
      providers: [
        provider({ id: 'cf_worker_ai', type: 'cf_worker_ai', base_url: '', api_key: '', priority: 1 }),
        provider({ id: 'own', priority: 2 }),
      ],
      allow3p: true,
      messages,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.logs.some((log) => log.error_code === 'BINDING_UNAVAILABLE')).toBe(true);
  });
});
