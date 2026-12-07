/**
 * 阶段 1 的术语抽取采用「科目术语表 + 文本命中」的确定性方案：
 * - 不依赖外部 NLP 服务，Worker 内零额外请求
 * - 词典为人工撰写的通用学科术语（非剑桥原文），后续可替换为阶段 3 的 AI 抽取
 * - 命中即产出 vocabulary(status=pending)，审核通过后才展示
 */
export interface SeedTerm {
  term_en: string;
  term_zh: string;
  ipa?: string;
  pos?: string;
  definition_en: string;
  definition_zh: string;
}

export const TERM_DICT: Record<string, SeedTerm[]> = {
  '0580': [
    { term_en: 'gradient', term_zh: '斜率', ipa: '/ˈɡreɪdiənt/', pos: 'noun', definition_en: 'Change in y divided by change in x.', definition_zh: 'y 的变化量除以 x 的变化量。' },
    { term_en: 'vector', term_zh: '向量', ipa: '/ˈvektə/', pos: 'noun', definition_en: 'A quantity with magnitude and direction.', definition_zh: '同时具有大小与方向的量。' },
    { term_en: 'probability', term_zh: '概率', ipa: '/ˌprɒbəˈbɪləti/', pos: 'noun', definition_en: 'A measure between 0 and 1 of how likely an event is.', definition_zh: '事件发生可能性的 0 到 1 度量。' },
    { term_en: 'function', term_zh: '函数', ipa: '/ˈfʌŋkʃn/', pos: 'noun', definition_en: 'A rule mapping each input to one output.', definition_zh: '把每个输入映射到唯一输出的规则。' },
    { term_en: 'factorise', term_zh: '因式分解', pos: 'verb', definition_en: 'Write an expression as a product of factors.', definition_zh: '把表达式写成因式的乘积。' },
    { term_en: 'simultaneous equation', term_zh: '联立方程', pos: 'noun', definition_en: 'Equations solved together for common values.', definition_zh: '一起求解、共享解的方程。' },
  ],
  '0625': [
    { term_en: 'speed', term_zh: '速率', ipa: '/spiːd/', pos: 'noun', definition_en: 'Distance travelled per unit time.', definition_zh: '单位时间内走过的距离。' },
    { term_en: 'velocity', term_zh: '速度', ipa: '/vəˈlɒsəti/', pos: 'noun', definition_en: 'Speed in a stated direction.', definition_zh: '带方向的速度。' },
    { term_en: 'acceleration', term_zh: '加速度', ipa: '/əkˌseləˈreɪʃn/', pos: 'noun', definition_en: 'Change in velocity per unit time.', definition_zh: '单位时间内速度的变化量。' },
    { term_en: 'force', term_zh: '力', ipa: '/fɔːs/', pos: 'noun', definition_en: 'A push or pull that changes motion or shape.', definition_zh: '改变运动状态或形状的推或拉。' },
    { term_en: 'resultant force', term_zh: '合力', pos: 'noun', definition_en: 'The single force equivalent to all forces acting.', definition_zh: '与所有作用力等效的单一力。' },
    { term_en: 'terminal velocity', term_zh: '收尾速度', pos: 'noun', definition_en: 'Constant velocity when drag equals weight.', definition_zh: '阻力等于重力时的恒定速度。' },
  ],
  '0610': [
    { term_en: 'cell', term_zh: '细胞', ipa: '/sel/', pos: 'noun', definition_en: 'Basic unit of living organisms.', definition_zh: '生物体的基本单位。' },
    { term_en: 'diffusion', term_zh: '扩散', ipa: '/dɪˈfjuːʒn/', pos: 'noun', definition_en: 'Net movement of particles down a concentration gradient.', definition_zh: '粒子沿浓度梯度的净移动。' },
    { term_en: 'osmosis', term_zh: '渗透', ipa: '/ɒzˈməʊsɪs/', pos: 'noun', definition_en: 'Diffusion of water through a partially permeable membrane.', definition_zh: '水通过半透膜的扩散。' },
    { term_en: 'enzyme', term_zh: '酶', ipa: '/ˈenzaɪm/', pos: 'noun', definition_en: 'Protein that catalyses a reaction.', definition_zh: '催化反应的蛋白质。' },
    { term_en: 'chloroplast', term_zh: '叶绿体', pos: 'noun', definition_en: 'Organelle where photosynthesis occurs.', definition_zh: '进行光合作用的细胞器。' },
    { term_en: 'respiration', term_zh: '呼吸作用', pos: 'noun', definition_en: 'Release of energy from glucose.', definition_zh: '从葡萄糖释放能量的过程。' },
  ],
  '0620': [
    { term_en: 'atom', term_zh: '原子', ipa: '/ˈætəm/', pos: 'noun', definition_en: 'Smallest particle of an element.', definition_zh: '元素的最小粒子。' },
    { term_en: 'ion', term_zh: '离子', ipa: '/ˈaɪən/', pos: 'noun', definition_en: 'A charged particle from loss or gain of electrons.', definition_zh: '得失电子形成的带电粒子。' },
    { term_en: 'mole', term_zh: '摩尔', ipa: '/məʊl/', pos: 'noun', definition_en: 'Amount containing 6.02 x 10^23 particles.', definition_zh: '含 6.02 x 10^23 个粒子的物质的量。' },
    { term_en: 'covalent bond', term_zh: '共价键', pos: 'noun', definition_en: 'Bond formed by a shared pair of electrons.', definition_zh: '共享电子对形成的键。' },
    { term_en: 'ionic bond', term_zh: '离子键', pos: 'noun', definition_en: 'Electrostatic attraction between oppositely charged ions.', definition_zh: '带相反电荷离子间的静电吸引。' },
    { term_en: 'electrolysis', term_zh: '电解', pos: 'noun', definition_en: 'Decomposition of an electrolyte by electric current.', definition_zh: '电流使电解质分解。' },
  ],
  '0606': [
    { term_en: 'logarithm', term_zh: '对数', pos: 'noun', definition_en: 'The power to which a base must be raised.', definition_zh: '底数需要升到的幂次。' },
    { term_en: 'composite function', term_zh: '复合函数', pos: 'noun', definition_en: 'A function applied after another function.', definition_zh: '在另一个函数之后应用的函数。' },
  ],
  '0460': [
    { term_en: 'population pyramid', term_zh: '人口金字塔', pos: 'noun', definition_en: 'Graph of age and sex structure.', definition_zh: '表示年龄与性别结构的图。' },
    { term_en: 'push factor', term_zh: '推力因素', pos: 'noun', definition_en: 'A reason that encourages migration away.', definition_zh: '促使人口迁出的原因。' },
    { term_en: 'choropleth map', term_zh: '分级统计图', pos: 'noun', definition_en: 'Map shading areas by value.', definition_zh: '按数值给区域着色的地图。' },
  ],
  '0495': [
    { term_en: 'primary data', term_zh: '一手数据', pos: 'noun', definition_en: 'Data collected first-hand.', definition_zh: '研究者亲自收集的数据。' },
    { term_en: 'validity', term_zh: '效度', pos: 'noun', definition_en: 'Whether research measures what it claims.', definition_zh: '研究是否测量了它声称测量的内容。' },
    { term_en: 'informed consent', term_zh: '知情同意', pos: 'noun', definition_en: 'Participants agree knowingly to take part.', definition_zh: '参与者在知情前提下同意参与。' },
  ],
  '0511': [
    { term_en: 'skim', term_zh: '略读', pos: 'verb', definition_en: 'Read quickly for the general idea.', definition_zh: '快速阅读以把握大意。' },
    { term_en: 'scan', term_zh: '扫读', pos: 'verb', definition_en: 'Look quickly for specific information.', definition_zh: '快速查找特定信息。' },
    { term_en: 'summary', term_zh: '摘要', pos: 'noun', definition_en: 'Main points restated in your own words.', definition_zh: '用自己的话重述要点。' },
  ],
};

export interface TermHit {
  term: SeedTerm;
  excerpt: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findTerms(text: string, terms: SeedTerm[]): TermHit[] {
  if (!text) return [];
  const hits: TermHit[] = [];
  for (const term of terms) {
    const pattern = new RegExp(`\\b${escapeRegExp(term.term_en)}(?:s|es)?\\b`, 'i');
    const match = pattern.exec(text);
    if (!match) continue;
    const start = Math.max(0, match.index - 60);
    const end = Math.min(text.length, match.index + match[0].length + 60);
    hits.push({ term, excerpt: text.slice(start, end).replace(/\s+/g, ' ').trim() });
  }
  return hits;
}
