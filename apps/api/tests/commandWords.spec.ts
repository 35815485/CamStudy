import { describe, expect, it } from 'vitest';
import { detectCommandWord, withAccuracy } from '../src/services/commandWords';

const KEYS = ['describe', 'explain', 'evaluate', 'calculate', 'state', 'define', 'suggest', 'deduce', 'compare', 'give'];

describe('command word 识别', () => {
  it('识别题干首词', () => {
    expect(detectCommandWord('Explain why the sky is blue.', KEYS)).toBe('explain');
    expect(detectCommandWord('Describe the structure of an atom.', KEYS)).toBe('describe');
    expect(detectCommandWord('Calculate the gradient of the line.', KEYS)).toBe('calculate');
  });

  it('跳过题号与选项序号前缀', () => {
    expect(detectCommandWord('1. Explain how osmosis works.', KEYS)).toBe('explain');
    expect(detectCommandWord('(b) Describe two features.', KEYS)).toBe('describe');
    expect(detectCommandWord('2) State the units.', KEYS)).toBe('state');
  });

  it('大小写不敏感', () => {
    expect(detectCommandWord('EXPLAIN the difference.', KEYS)).toBe('explain');
    expect(detectCommandWord('explain the difference.', KEYS)).toBe('explain');
  });

  it('未登记的词返回 null，不臆造', () => {
    expect(detectCommandWord('Outline the process.', KEYS)).toBeNull();
    expect(detectCommandWord('The graph shows a curve.', KEYS)).toBeNull();
  });

  it('空题干与非字母开头返回 null', () => {
    expect(detectCommandWord('', KEYS)).toBeNull();
    expect(detectCommandWord('   ', KEYS)).toBeNull();
    expect(detectCommandWord('123 456', KEYS)).toBeNull();
  });

  it('不做跨词猜测：首词不是 command word 就返回 null', () => {
    // 题干以 Using 开头，虽然后面有 calculate，也不猜
    expect(detectCommandWord('Using the data in the table, calculate the mean.', KEYS)).toBeNull();
  });
});

describe('command word 统计', () => {
  it('计算正确率并四舍五入', () => {
    expect(withAccuracy([{ command_word: 'explain', attempted: 3, wrong: 1 }])).toEqual([
      { command_word: 'explain', attempted: 3, wrong: 1, accuracy: 67 },
    ]);
  });

  it('attempted 为 0 时正确率为 0，不除零', () => {
    expect(withAccuracy([{ command_word: 'state', attempted: 0, wrong: 0 }])[0].accuracy).toBe(0);
  });
});
