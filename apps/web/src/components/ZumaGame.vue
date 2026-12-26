<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

interface WordItem {
  id: string;
  term_en: string;
  term_zh: string | null;
  definition_zh: string | null;
}

const props = defineProps<{
  subjectCode: string;
  words: WordItem[];
}>();

const MIN_WORDS = 4;
/** 缝隙闭合速度（像素/秒） */
const GAP_CLOSE_PX = 560;
/** 炮弹速度（像素/秒） */
const SHOT_SPEED = 980;
const POP_SCORE = 100;
const WAVE_BONUS = 200;
const COMBO_WINDOW = 2.2;

type Kind = 'en' | 'zh';

interface ChainBall {
  id: string;
  termId: string;
  kind: Kind;
  text: string;
  /** 沿轨道走过的距离占比 0..1（0 是入口，1 是终点洞口） */
  s: number;
}

interface Shot {
  id: string;
  termId: string;
  kind: Kind;
  text: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  life: number;
  color: string;
}

interface LoadedBall {
  termId: string;
  kind: Kind;
  text: string;
}

const zumaRoot = ref<HTMLElement | null>(null);
const zumaStageEl = ref<HTMLElement | null>(null);
const isFullscreen = ref(false);
const stageW = ref(0);
const stageH = ref(0);
const running = ref(false);
const paused = ref(false);
const ended = ref(false);
const lost = ref(false);
const won = ref(false);

const score = ref(0);
const combo = ref(0);
const wave = ref(0);
const ballCount = ref(0);
const loaded = ref<LoadedBall | null>(null);
const nextLoaded = ref<LoadedBall | null>(null);
/** 鼠标悬停在球上时显示的放大文字（含对应中/英文） */
const hoverInfo = ref<{ termId: string; kind: Kind; text: string; en: string; zh: string } | null>(null);

let chain: ChainBall[] = [];
let shots: Shot[] = [];
/** 本局还没出场的原始单词（按范围顺序） */
let wordQueue: WordItem[] = [];
/** 本局打错过的词，稍后会随机中途重新加入 */
let wrongQueue: WordItem[] = [];
let particles: Particle[] = [];
let popups: Popup[] = [];

let pathPts: { x: number; y: number }[] = [];
let pathLens: number[] = [];
let pathLen = 0;

let aimX = 0;
let aimY = 0;
let hasPointer = false;
let comboTimer = 0;
let idSeq = 0;
let animFrame: number | undefined;
let lastTime = 0;
let syncZumaSize: (() => void) | undefined;
let zumaResizeObserver: ResizeObserver | undefined;

function zhOf(w: WordItem): string {
  return (w.term_zh || w.definition_zh || '').trim();
}

/** 完整中文（词义 + 中文解释），悬停时显示 */
function fullZh(w: WordItem): string {
  const t = (w.term_zh ?? '').trim();
  const d = (w.definition_zh ?? '').trim();
  if (t && d && !t.includes(d)) return `${t}：${d}`;
  return t || d;
}

/** 球上的简短中文：只取第一个义项，太长就截断，完整内容悬停看 */
function ballZh(w: WordItem): string {
  const full = zhOf(w);
  const head = full.split(/[：:；;，,、\n]/)[0]?.trim() || full;
  return head.length > 7 ? `${head.slice(0, 6)}…` : head;
}

function ballHue(termId: string, kind: Kind): number {
  let h = 0;
  for (let i = 0; i < termId.length; i += 1) h = (h * 31 + termId.charCodeAt(i)) % 1000;
  return kind === 'en' ? 24 + (h % 34) : 188 + (h % 62);
}

function ballRadius(): number {
  const m = Math.min(stageW.value, stageH.value);
  // 球体放大，让球上的单词/释义更清楚；4 圈轨道仍保持不重叠
  return Math.max(16, Math.min(52, Math.round(m / 20)));
}

function spacingPx(): number {
  return ballRadius() * 2 + 4;
}

/* ================= 轨道（Z 字形往返，终点在炮台正上方） ================= */

function buildPath(): void {
  const w = stageW.value;
  const h = stageH.value;
  pathPts = [];
  pathLens = [];
  pathLen = 0;
  if (!w || !h) return;
  const r = ballRadius();
  const marginX = r * 1.5 + 8;
  const left = marginX;
  const right = w - marginX;
  const topY = Math.max(r * 2.2, h * 0.11);
  const sp = shooterPos();
  const endY = sp.y - r * 3.2;
  const rows = 4;
  const rowY = (i: number) => topY + ((endY - topY) * i) / (rows - 1);
  const raw: { x: number; y: number }[] = [];
  // 第 1 行：左 → 右；第 2 行：右 → 左；第 3 行：左 → 右；第 4 行：右 → 中间（炮台正上方）
  for (let i = 0; i < rows; i += 1) {
    const y = rowY(i);
    if (i === rows - 1) {
      raw.push({ x: right, y }, { x: w / 2, y });
      break;
    }
    if (i % 2 === 0) raw.push({ x: left, y }, { x: right, y });
    else raw.push({ x: right, y }, { x: left, y });
  }
  let acc = 0;
  let prev = raw[0]!;
  for (let i = 0; i < raw.length; i += 1) {
    const p = raw[i]!;
    if (i > 0) acc += Math.hypot(p.x - prev.x, p.y - prev.y);
    pathPts.push({ x: p.x, y: p.y });
    pathLens.push(acc);
    prev = p;
  }
  pathLen = acc || 1;
}

function pointAt(s: number): { x: number; y: number } {
  if (pathPts.length === 0) return { x: 0, y: 0 };
  if (s <= 0) return pathPts[0]!;
  if (s >= 1) return pathPts[pathPts.length - 1]!;
  const target = s * pathLen;
  let lo = 0;
  let hi = pathLens.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (pathLens[mid]! <= target) lo = mid;
    else hi = mid;
  }
  const l0 = pathLens[lo]!;
  const l1 = pathLens[hi]!;
  const t = l1 === l0 ? 0 : (target - l0) / (l1 - l0);
  const a = pathPts[lo]!;
  const b = pathPts[hi]!;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/* ================= 球链生成与选词 ================= */

/** 按给定顺序把一批单词组成球链：先英文一轮、再中文一轮，避免同词相邻自动消除 */
function buildChainFor(words: WordItem[]): ChainBall[] {
  const out: ChainBall[] = [];
  for (const kind of ['en', 'zh'] as Kind[]) {
    for (const w of words) {
      out.push({
        id: `c${++idSeq}`,
        termId: w.id,
        kind,
        text: kind === 'en' ? w.term_en : ballZh(w),
        s: 0,
      });
    }
  }
  return out;
}

function hasClearShot(target: ChainBall): boolean {
  const r = ballRadius();
  const sp = shooterPos();
  const pT = pointAt(target.s);
  const dx = pT.x - sp.x;
  const dy = pT.y - sp.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return true;
  const ux = dx / len;
  const uy = dy / len;
  for (const b of chain) {
    if (b === target) continue;
    const p = pointAt(b.s);
    const ox = p.x - sp.x;
    const oy = p.y - sp.y;
    const proj = ox * ux + oy * uy;
    if (proj <= 0 || proj >= len) continue;
    const perp = Math.abs(ox * uy - oy * ux);
    if (perp < r * 2 - 3) return false;
  }
  return true;
}

function pickLoaded(excludeTermId?: string): LoadedBall | null {
  const pool = props.words.filter((w) => w.term_en.trim().length > 0 && zhOf(w).length > 0);
  if (pool.length === 0) return null;
  // 只挑炮弹能直接打到的球当目标，保证每一发都有解
  const reachable = chain.filter((b) => hasClearShot(b));
  // 按词汇表顺序找第一个能打到的词（尽量不和上一颗炮弹同词）
  const pick = (skipExclude: boolean): LoadedBall | null => {
    for (const w of pool) {
      if (skipExclude && w.id === excludeTermId) continue;
      const b = reachable.find((x) => x.termId === w.id);
      if (!b) continue;
      const kind: Kind = b.kind === 'en' ? 'zh' : 'en';
      return { termId: w.id, kind, text: kind === 'en' ? w.term_en : ballZh(w) };
    }
    return null;
  };
  const found = pick(true) ?? pick(false);
  if (found) return found;
  // 兜底：只从当前球链里挑，避免拿到不在场上的词
  const b = chain.find((x) => x.termId !== excludeTermId) ?? chain[0];
  if (!b) return null;
  const w = pool.find((x) => x.id === b.termId);
  if (!w) return null;
  const kind: Kind = b.kind === 'en' ? 'zh' : 'en';
  return { termId: w.id, kind, text: kind === 'en' ? w.term_en : ballZh(w) };
}

function spawnWave(): void {
  const sp = spacingPx();
  const spacingF = sp / Math.max(1, pathLen);
  const maxBalls = Math.floor((0.56 * pathLen) / sp) + 1;
  let want = Math.min(36, 24 + Math.min(4, wave.value) * 2, maxBalls);
  want -= want % 2;
  const maxPairs = Math.max(1, Math.floor(Math.max(8, want) / 2));

  // 1) 按范围顺序取还没出场的词，每个词只出一次
  const picked: WordItem[] = [];
  while (picked.length < maxPairs && wordQueue.length > 0) picked.push(wordQueue.shift()!);

  // 2) 打错过的词随机中途加入（每波最多 2 个，插在中间位置）
  let injected = 0;
  while (matchWrongAvailable(picked) && injected < 2 && picked.length < maxPairs + 2) {
    if (wordQueue.length > 0 && Math.random() > 0.6) break;
    const candidates = wrongQueue.filter((w) => !picked.some((p) => p.id === w.id));
    if (candidates.length === 0) break;
    const w = candidates[Math.floor(Math.random() * candidates.length)]!;
    wrongQueue = wrongQueue.filter((x) => x.id !== w.id);
    const pos = picked.length > 0 ? 1 + Math.floor(Math.random() * picked.length) : 0;
    picked.splice(pos, 0, w);
    injected += 1;
  }
  if (picked.length === 0) {
    // 只剩打错词时，强制加入一个，避免空转
    const w = wrongQueue.shift();
    if (w) picked.push(w);
  }
  if (picked.length === 0) return;

  wave.value += 1;
  chain = buildChainFor(picked);
  chain.forEach((b, i) => {
    b.s = 0.01 + i * spacingF;
  });
  shots = [];
  loaded.value = pickLoaded();
  nextLoaded.value = pickLoaded(loaded.value?.termId);
  ballCount.value = chain.length;
  popups.push({
    x: stageW.value / 2,
    y: stageH.value * 0.08,
    text: `第 ${wave.value} 波`,
    life: 1.5,
    color: '#ffe14d',
  });
}

function matchWrongAvailable(picked: WordItem[]): boolean {
  return wrongQueue.some((w) => !picked.some((p) => p.id === w.id));
}

/* ================= 控制 ================= */

function allWordsDone(): boolean {
  return wordQueue.length === 0 && wrongQueue.length === 0;
}

function startGame(): void {
  if (!props.subjectCode || props.words.length < MIN_WORDS) return;
  syncZumaSize?.();
  buildPath();
  chain = [];
  shots = [];
  wordQueue = props.words.filter((w) => w.term_en.trim().length > 0 && zhOf(w).length > 0);
  wrongQueue = [];
  won.value = false;
  particles = [];
  popups = [];
  score.value = 0;
  combo.value = 0;
  wave.value = 0;
  comboTimer = 0;
  lost.value = false;
  ended.value = false;
  paused.value = false;
  running.value = true;
  aimX = stageW.value / 2;
  aimY = 0;
  spawnWave();
  lastTime = performance.now();
  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = requestAnimationFrame(renderLoop);
}

function pauseGame(): void {
  if (!running.value || ended.value) return;
  paused.value = true;
}

function resumeGame(): void {
  if (!running.value || !paused.value || ended.value) return;
  paused.value = false;
  lastTime = performance.now();
}

function endGame(): void {
  running.value = false;
  paused.value = false;
  ended.value = true;
  lost.value = false;
  loaded.value = null;
  nextLoaded.value = null;
}

/* ================= 射击 ================= */

function shooterPos(): { x: number; y: number } {
  const r = ballRadius();
  // 炮台在画面底部，球道整体上移，让炮台离球链更远一些
  return { x: stageW.value / 2, y: stageH.value - Math.max(44, r * 1.9) };
}

function aimAngleRad(): number {
  const sp = shooterPos();
  const dx = aimX - sp.x;
  const dy = aimY - sp.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return -Math.PI / 2;
  return Math.atan2(dy, dx);
}

function fire(): void {
  if (!running.value || paused.value || ended.value || lost.value) return;
  if (shots.length > 0) return;
  let cur = loaded.value;
  if (cur) {
    const target = chain.find((b) => b.termId === cur!.termId && b.kind !== cur!.kind && hasClearShot(b));
    const hasTarget = chain.some((b) => b.termId === cur!.termId && b.kind !== cur!.kind);
    // 目标被清掉或被挡住时换一颗炮弹
    if (!hasTarget || !target) {
      const fresh = pickLoaded(cur.termId) ?? pickLoaded();
      if (fresh) {
        cur = fresh;
        loaded.value = fresh;
      }
    }
  }
  if (!cur) return;
  const r = ballRadius();
  const sp = shooterPos();
  const ang = aimAngleRad();
  const dirx = Math.cos(ang);
  const diry = Math.sin(ang);
  const muzzle = r * 2.05;
  shots.push({
    id: `s${++idSeq}`,
    termId: cur.termId,
    kind: cur.kind,
    text: cur.text,
    x: sp.x + dirx * muzzle,
    y: sp.y + diry * muzzle,
    vx: dirx * SHOT_SPEED,
    vy: diry * SHOT_SPEED,
  });
  loaded.value = nextLoaded.value ?? pickLoaded(cur.termId);
  nextLoaded.value = pickLoaded(loaded.value?.termId);
}

/* ================= 消除与插入 ================= */

function spawnBurst(x: number, y: number, kind: Kind, termId: string): void {
  const hue = ballHue(termId, kind);
  for (let i = 0; i < 14; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const sp = 60 + Math.random() * 220;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 60,
      life: 0.5 + Math.random() * 0.3,
      max: 0.8,
      color: `hsl(${hue} 95% 62%)`,
      size: 2 + Math.random() * 4,
    });
  }
}

function popPair(a: ChainBall, b: ChainBall): void {
  const r = ballRadius();
  chain = chain.filter((c) => c.id !== a.id && c.id !== b.id);
  combo.value = Math.min(9, combo.value + 1);
  comboTimer = COMBO_WINDOW;
  const gain = POP_SCORE * combo.value;
  score.value += gain;
  const pa = pointAt(a.s);
  const pb = pointAt(b.s);
  spawnBurst(pa.x, pa.y, a.kind, a.termId);
  spawnBurst(pb.x, pb.y, b.kind, b.termId);
  popups.push({
    x: (pa.x + pb.x) / 2,
    y: (pa.y + pb.y) / 2 - r * 0.6,
    text: combo.value > 1 ? `+${gain} 连击×${combo.value}` : `+${gain}`,
    life: 0.95,
    color: '#ffe14d',
  });
  ballCount.value = chain.length;
}

function checkCascade(): void {
  const touchF = spacingPx() / Math.max(1, pathLen) + 0.004;
  for (let i = 1; i < chain.length; i += 1) {
    const a = chain[i - 1]!;
    const b = chain[i]!;
    if (b.s - a.s > touchF) continue;
    if (a.termId === b.termId && a.kind !== b.kind) {
      popPair(a, b);
      return;
    }
  }
}

function insertShot(shot: Shot): void {
  if (chain.length === 0) return;
  const r = ballRadius();
  const sp = spacingPx();
  const spacingF = sp / Math.max(1, pathLen);

  // 找离炮弹最近的那颗球
  let bestI = 0;
  let bestD = Infinity;
  for (let i = 0; i < chain.length; i += 1) {
    const p = pointAt(chain[i]!.s);
    const d = Math.hypot(p.x - shot.x, p.y - shot.y);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }

  // 决定插在这颗球的前面还是后面（参考 LittleJSArcade zoomi 的插入判定）
  let idx = bestI + 1;
  if (bestI > 0) {
    const prev = chain[bestI - 1]!;
    const pPrev = pointAt(prev.s);
    const pBest = pointAt(chain[bestI]!.s);
    const dPrev = Math.hypot(pPrev.x - shot.x, pPrev.y - shot.y);
    const dBest = Math.hypot(pBest.x - shot.x, pBest.y - shot.y);
    if (dPrev < dBest) idx = bestI;
  }

  // 新球位置：贴着前一颗球；没有前一颗就贴在后面
  let newS: number;
  if (idx <= 0) {
    newS = Math.max(0, chain[0]!.s - spacingF);
  } else {
    newS = chain[idx - 1]!.s + spacingF;
  }
  const newBall: ChainBall = {
    id: `c${++idSeq}`,
    termId: shot.termId,
    kind: shot.kind,
    text: shot.text,
    s: newS,
  };
  chain.splice(idx, 0, newBall);

  // 把前面的球往前推，保持不重叠
  for (let i = idx + 1; i < chain.length; i += 1) {
    const minS = chain[i - 1]!.s + spacingF;
    if (chain[i]!.s < minS) chain[i]!.s = minS;
  }

  // 命中判定：左右相邻有没有同一单词的反向球
  const left = idx > 0 ? chain[idx - 1]! : null;
  const right = idx + 1 < chain.length ? chain[idx + 1]! : null;
  if (left && left.termId === newBall.termId && left.kind !== newBall.kind) {
    popPair(left, newBall);
  } else if (right && right.termId === newBall.termId && right.kind !== newBall.kind) {
    popPair(newBall, right);
  } else if (r > 0) {
    // 没打中：球留在链里，链子更长了；这个词算打错，稍后随机中途重新加入
    if (!wrongQueue.some((w) => w.id === newBall.termId)) {
      const w = props.words.find((x) => x.id === newBall.termId);
      if (w) wrongQueue.push(w);
    }
    ballCount.value = chain.length;
  }
}

/* ================= 每帧更新 ================= */

function tick(dt: number): void {
  const dtS = dt / 1000;

  // 粒子与飘字在暂停时也冻结
  if (!running.value || paused.value || ended.value) return;

  if (comboTimer > 0) {
    comboTimer -= dtS;
    if (comboTimer <= 0) combo.value = 0;
  }

  const r = ballRadius();
  const spPx = spacingPx();
  const spacingF = spPx / Math.max(1, pathLen);

  // 1. 炮弹飞行
  for (let i = shots.length - 1; i >= 0; i -= 1) {
    const sh = shots[i]!;
    sh.x += sh.vx * dtS;
    sh.y += sh.vy * dtS;
    let hit = false;
    for (const b of chain) {
      const p = pointAt(b.s);
      if (Math.hypot(p.x - sh.x, p.y - sh.y) < r * 2 * 0.92) {
        hit = true;
        break;
      }
    }
    if (hit) {
      insertShot(sh);
      shots.splice(i, 1);
      continue;
    }
    if (sh.x < -60 || sh.x > stageW.value + 60 || sh.y < -60 || sh.y > stageH.value + 60) {
      shots.splice(i, 1);
    }
  }

  // 2. 球链前进 + 后面的球加速追上，合上缝隙
  if (chain.length > 0) {
    const speedF = (22 + Math.min(40, (wave.value - 1) * 4.5)) / Math.max(1, pathLen);
    const closeF = GAP_CLOSE_PX / Math.max(1, pathLen);
    let gapI = -1;
    for (let i = 1; i < chain.length; i += 1) {
      if (chain[i]!.s - chain[i - 1]!.s > spacingF + 1e-5) {
        gapI = i;
        break;
      }
    }
    if (gapI === -1) {
      for (const b of chain) b.s += speedF * dtS;
    } else {
      for (let i = gapI; i < chain.length; i += 1) chain[i]!.s += speedF * dtS;
      const limit = chain[gapI]!.s - spacingF;
      const step = (speedF + closeF) * dtS;
      for (let i = 0; i < gapI; i += 1) {
        chain[i]!.s = Math.min(chain[i]!.s + step, limit);
      }
    }
  }

  // 3. 缝隙合上后检查连锁消除
  checkCascade();

  // 4. 通关 / 失败（龙头碰到炮台就失败）
  if (chain.length > 0) {
    const head = chain[chain.length - 1]!;
    if (head.s >= 1 - (r * 0.8) / Math.max(1, pathLen)) {
      lost.value = true;
      ended.value = true;
      running.value = false;
      paused.value = false;
    }
  } else if (wave.value >= 1 || wordQueue.length > 0) {
    if (allWordsDone()) {
      // 范围内的词都出过并消除，且没有待加入的打错词：本局通关
      score.value += WAVE_BONUS;
      won.value = true;
      ended.value = true;
      running.value = false;
      paused.value = false;
    } else {
      score.value += WAVE_BONUS;
      spawnWave();
    }
  }

  // 5. 粒子 / 飘字
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const pt = particles[i]!;
    pt.life -= dtS;
    pt.x += pt.vx * dtS;
    pt.y += pt.vy * dtS;
    pt.vy += 520 * dtS;
    pt.vx *= 0.99;
    if (pt.life <= 0) particles.splice(i, 1);
  }
  for (let i = popups.length - 1; i >= 0; i -= 1) {
    const pp = popups[i]!;
    pp.life -= dtS;
    if (pp.life <= 0) popups.splice(i, 1);
  }

  ballCount.value = chain.length;
}

/* ================= 绘制 ================= */

const BALL_FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

function ballFont(size: number): string {
  return `800 ${size}px ${BALL_FONT}`;
}

function layoutTwoLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  r: number,
): { lines: string[]; size: number } | null {
  if (text.length < 4) return null;
  let cut = Math.ceil(text.length / 2);
  const sp = text.lastIndexOf(' ', cut);
  if (sp > 0) cut = sp;
  const l1 = text.slice(0, cut).trim();
  const l2 = text.slice(cut).trim();
  if (!l1 || !l2) return null;
  const maxW = r * 1.82;
  let size = Math.max(12, Math.round(r * 0.62));
  ctx.font = ballFont(size);
  while (size > 10 && (ctx.measureText(l1).width > maxW || ctx.measureText(l2).width > maxW)) {
    size -= 1;
    ctx.font = ballFont(size);
  }
  if (ctx.measureText(l1).width > maxW || ctx.measureText(l2).width > maxW) return null;
  return { lines: [l1, l2], size };
}

/** 球上文字排版：优先一行，太长就折成两行，字号尽量大 */
function layoutBallText(
  ctx: CanvasRenderingContext2D,
  text: string,
  r: number,
): { lines: string[]; size: number } {
  const singleMaxW = r * 1.84;
  let size = Math.max(13, Math.round(r * 0.76));
  ctx.font = ballFont(size);
  while (size > 9 && ctx.measureText(text).width > singleMaxW) {
    size -= 1;
    ctx.font = ballFont(size);
  }
  if (ctx.measureText(text).width <= singleMaxW) {
    // 一行能放下，但若字太小而单词够长，试试两行能否更大
    if (size < Math.round(r * 0.52) && text.length >= 6) {
      const two = layoutTwoLines(ctx, text, r);
      if (two && two.size > size + 1) return two;
    }
    return { lines: [text], size };
  }
  const two = layoutTwoLines(ctx, text, r);
  if (two) return two;
  let label = text;
  ctx.font = ballFont(8);
  while (label.length > 2 && ctx.measureText(label).width > singleMaxW) {
    label = label.slice(0, -2) + '…';
  }
  return { lines: [label], size: 8 };
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  kind: Kind,
  text: string,
  termId: string,
  alpha = 1,
): void {
  const hue = ballHue(termId, kind);
  const isEn = kind === 'en';
  ctx.save();
  ctx.globalAlpha = alpha;
  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.42, r * 0.86, r * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  // 球体渐变（英文暖色偏深，中文冷色偏深，让文字更清楚）
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.08, x, y, r * 1.05);
  if (isEn) {
    g.addColorStop(0, `hsl(${hue} 100% 74%)`);
    g.addColorStop(0.5, `hsl(${hue} 96% 56%)`);
    g.addColorStop(1, `hsl(${hue} 88% 38%)`);
  } else {
    g.addColorStop(0, `hsl(${hue} 88% 56%)`);
    g.addColorStop(0.5, `hsl(${hue} 84% 38%)`);
    g.addColorStop(1, `hsl(${hue} 84% 24%)`);
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = Math.max(1.2, r * 0.08);
  ctx.stroke();
  // 高光（放在左上角，不遮文字）
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.34, y - r * 0.5, r * 0.28, r * 0.13, -0.55, 0, Math.PI * 2);
  ctx.fill();

  // 文字：深色字加浅色描边 / 白字加深色描边，保证和球面有足够对比
  const { lines, size } = layoutBallText(ctx, text, r);
  ctx.font = ballFont(size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const outlineColor = isEn ? 'rgba(255,247,228,0.9)' : 'rgba(3,16,42,0.95)';
  ctx.fillStyle = isEn ? '#241000' : '#ffffff';
  const lineH = size * 1.04;
  const baseY = y + r * 0.06;
  lines.forEach((line, idx) => {
    const ly = baseY + (idx - (lines.length - 1) / 2) * lineH;
    const textW = ctx.measureText(line).width;
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = Math.max(1.6, size * 0.2);
    ctx.strokeText(line, x, ly);
    ctx.fillStyle = isEn ? '#241000' : '#ffffff';
    ctx.fillText(line, x, ly);
    // 英文下划红线，中文下划蓝线
    const lw = Math.min(textW, r * 1.7);
    ctx.strokeStyle = isEn ? '#dc2626' : '#93c5fd';
    ctx.lineWidth = Math.max(1.4, size * 0.11);
    ctx.beginPath();
    ctx.moveTo(x - lw / 2, ly + size * 0.55);
    ctx.lineTo(x + lw / 2, ly + size * 0.55);
    ctx.stroke();
  });
  ctx.restore();
}

function drawTrack(ctx: CanvasRenderingContext2D): void {
  if (pathPts.length < 2) return;
  const r = ballRadius();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  pathPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.strokeStyle = 'rgba(0,0,0,0.30)';
  ctx.lineWidth = r * 2 + 14;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(120,180,255,0.10)';
  ctx.lineWidth = r * 2 + 4;
  ctx.stroke();
  ctx.setLineDash([8, 14]);
  ctx.strokeStyle = 'rgba(160,200,255,0.20)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
}

/* 球链最前面的球（龙头）的朝向 */
function headAngle(): number {
  if (chain.length === 0) return 0;
  const head = chain[chain.length - 1]!;
  const a = pointAt(head.s);
  const b = pointAt(Math.max(0, head.s - 0.02));
  if (a.x === b.x && a.y === b.y) return 0;
  return Math.atan2(a.y - b.y, a.x - b.x);
}

/** 龙头造型（俯视，朝向 +x，r=20 时设计，按球半径缩放） */
function drawDragonHead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ang: number,
): void {
  const s = r / 20;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';

  // 龙须（压在头部下方）
  ctx.strokeStyle = 'rgba(127,232,192,0.9)';
  ctx.lineWidth = 2;
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(40, sign * 8);
    ctx.quadraticCurveTo(20, sign * 26, 2, sign * 32);
    ctx.stroke();
  }
  // 鬃毛鳍
  ctx.fillStyle = '#e2582f';
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(6, sign * 15);
    ctx.quadraticCurveTo(-10, sign * 26, -4, sign * 33);
    ctx.quadraticCurveTo(6, sign * 26, 16, sign * 20);
    ctx.closePath();
    ctx.fill();
  }
  // 龙角
  ctx.fillStyle = '#e8b347';
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(14, sign * 12);
    ctx.quadraticCurveTo(2, sign * 24, -8, sign * 28);
    ctx.quadraticCurveTo(8, sign * 22, 22, sign * 16);
    ctx.closePath();
    ctx.fill();
  }
  // 头部
  const g = ctx.createRadialGradient(14, -6, 2, 18, 0, 30);
  g.addColorStop(0, '#6fe6a8');
  g.addColorStop(0.55, '#2fbf7a');
  g.addColorStop(1, '#157a4c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(18, 0, 24, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(220,255,235,0.65)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // 鼻吻
  ctx.fillStyle = '#3fd08a';
  ctx.beginPath();
  ctx.ellipse(38, 0, 14, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(220,255,235,0.5)';
  ctx.stroke();
  // 眉骨
  ctx.fillStyle = '#1c8f5a';
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(24, sign * 10, 7, 3.4, sign * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // 眼睛
  for (const sign of [-1, 1]) {
    const ex = 28;
    const ey = sign * 8;
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath();
    ctx.ellipse(ex, ey, 4.6, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a1105';
    ctx.beginPath();
    ctx.ellipse(ex + 1, ey, 1.4, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // 鼻孔
  ctx.fillStyle = '#0f5a37';
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(48, sign * 4, 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  // 獠牙
  ctx.fillStyle = '#ffffff';
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(44, sign * 8);
    ctx.lineTo(55, sign * 10);
    ctx.lineTo(45, sign * 13);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawAim(ctx: CanvasRenderingContext2D): void {
  if (!running.value || paused.value || ended.value) return;
  const r = ballRadius();
  const sp = shooterPos();
  const ang = aimAngleRad();
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  const start = r * 2.1;
  let limit = Math.max(stageW.value, stageH.value) * 0.9;
  for (const b of chain) {
    const p = pointAt(b.s);
    const ox = p.x - sp.x;
    const oy = p.y - sp.y;
    const proj = ox * dx + oy * dy;
    if (proj <= start || proj > limit) continue;
    const perp = Math.abs(ox * dy - oy * dx);
    if (perp < r * 1.9) limit = Math.min(limit, proj - r * 0.6);
  }
  ctx.save();
  ctx.setLineDash([6, 10]);
  ctx.strokeStyle = 'rgba(255,255,255,0.42)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sp.x + dx * start, sp.y + dy * start);
  ctx.lineTo(sp.x + dx * limit, sp.y + dy * limit);
  ctx.stroke();
  ctx.restore();
  if (!hasPointer) return;
  // 准星
  ctx.strokeStyle = 'rgba(255,225,77,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(aimX, aimY, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(aimX - 13, aimY);
  ctx.lineTo(aimX - 7, aimY);
  ctx.moveTo(aimX + 7, aimY);
  ctx.lineTo(aimX + 13, aimY);
  ctx.moveTo(aimX, aimY - 13);
  ctx.lineTo(aimX, aimY - 7);
  ctx.moveTo(aimX, aimY + 7);
  ctx.lineTo(aimX, aimY + 13);
  ctx.stroke();
}

function drawShooter(ctx: CanvasRenderingContext2D): void {
  const r = ballRadius();
  const sp = shooterPos();
  const ang = aimAngleRad();
  const baseR = r * 1.55;

  // 底座阴影
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(sp.x, sp.y + baseR * 0.75, baseR * 1.05, baseR * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 炮管
  ctx.save();
  ctx.translate(sp.x, sp.y);
  ctx.rotate(ang);
  const bw = r * 0.9;
  const bl = r * 2.1;
  const grad = ctx.createLinearGradient(0, -bw / 2, 0, bw / 2);
  grad.addColorStop(0, '#8fa8c4');
  grad.addColorStop(0.5, '#4a6382');
  grad.addColorStop(1, '#1f2f45');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(r * 0.3, -bw / 2, bl, bw, bw / 2);
  ctx.fill();
  ctx.restore();

  // 底座
  const bg = ctx.createRadialGradient(
    sp.x - baseR * 0.3,
    sp.y - baseR * 0.35,
    baseR * 0.1,
    sp.x,
    sp.y,
    baseR,
  );
  bg.addColorStop(0, '#5d7ea3');
  bg.addColorStop(0.6, '#33496a');
  bg.addColorStop(1, '#18263b');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(sp.x, sp.y, baseR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(170,210,255,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 当前炮弹
  const mx = sp.x + Math.cos(ang) * r * 2.05;
  const my = sp.y + Math.sin(ang) * r * 2.05;
  const cur = loaded.value;
  if (cur) {
    // 炮台当前炮弹画大一点，球上文字更清楚
    drawBall(ctx, mx, my, r * 1.18, cur.kind, cur.text, cur.termId);
  }

  // 下一个球预览（球在左，文字在右，不重叠）
  const nx = sp.x + baseR * 1.65;
  const ny = sp.y + baseR * 0.55;
  if (nextLoaded.value) {
    drawBall(ctx, nx, ny, r * 0.78, nextLoaded.value.kind, nextLoaded.value.text, nextLoaded.value.termId, 0.95);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('下一个', nx + r * 0.85, ny + r * 0.1);
  }
}

function draw(ctx: CanvasRenderingContext2D): void {
  const w = stageW.value;
  const h = stageH.value;
  ctx.clearRect(0, 0, w, h);

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0f1d33');
  bg.addColorStop(0.55, '#132a45');
  bg.addColorStop(1, '#0a1626');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.42, Math.max(w, h) * 0.6);
  glow.addColorStop(0, 'rgba(80,160,255,0.16)');
  glow.addColorStop(1, 'rgba(80,160,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  drawTrack(ctx);
  drawAim(ctx);

  const r = ballRadius();
  // 龙头画在球链下层，炮台方向由最前面的球带动
  if (chain.length > 0) {
    const head = chain[chain.length - 1]!;
    const hp = pointAt(head.s);
    const ang = headAngle();
    drawDragonHead(ctx, hp.x + Math.cos(ang) * r * 0.9, hp.y + Math.sin(ang) * r * 0.9, r, ang);
  }
  for (const b of chain) {
    const p = pointAt(b.s);
    drawBall(ctx, p.x, p.y, r, b.kind, b.text, b.termId);
  }
  for (const sh of shots) {
    drawBall(ctx, sh.x, sh.y, r, sh.kind, sh.text, sh.termId);
  }
  drawShooter(ctx);

  // 粒子
  for (const pt of particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, pt.life / pt.max);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // 飘字
  for (const pp of popups) {
    const t = Math.max(0, pp.life / 1.2);
    ctx.save();
    ctx.globalAlpha = Math.min(1, pp.life * 2);
    ctx.fillStyle = pp.color;
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 4;
    ctx.fillText(pp.text, pp.x, pp.y - (1 - t) * 26);
    ctx.restore();
  }

  // 结束遮罩
  if (ended.value) {
    ctx.fillStyle = 'rgba(4, 10, 22, 0.62)';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(won.value ? '通关！范围内的单词都出过并消除了' : lost.value ? '龙头碰到了炮台' : '游戏结束', w / 2, h / 2 - 22);
    ctx.fillStyle = '#ffe14d';
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillText(`得分 ${score.value} · 第 ${wave.value} 波`, w / 2, h / 2 + 14);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillText('点「重新开始」再来一局', w / 2, h / 2 + 46);
  }
}

/* ================= 主循环与事件 ================= */

function renderLoop(now: number): void {
  if (!stageW.value || !stageH.value) {
    animFrame = requestAnimationFrame(renderLoop);
    return;
  }
  const dt = Math.min(50, Math.max(0, now - lastTime));
  lastTime = now;
  tick(dt);
  refreshHover();
  const canvas = document.querySelector<HTMLCanvasElement>('#zuma-stage canvas');
  const ctx = canvas?.getContext('2d');
  if (ctx) draw(ctx);
  animFrame = requestAnimationFrame(renderLoop);
}

async function toggleFullscreen(): Promise<void> {
  const el = zumaRoot.value;
  if (!el) return;
  try {
    if (document.fullscreenElement === el) await document.exitFullscreen();
    else await el.requestFullscreen();
  } catch {
    /* 浏览器不允许全屏时忽略 */
  }
}

function onFullscreenChange(): void {
  isFullscreen.value = document.fullscreenElement === zumaRoot.value;
  // 进入/退出全屏后画布尺寸会变，下一帧重新量一次
  requestAnimationFrame(() => syncZumaSize?.());
}

function onCanvasMouse(e: MouseEvent): void {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  aimX = e.clientX - rect.left;
  aimY = e.clientY - rect.top;
  hasPointer = true;
  const el = zumaStageEl.value;
  if (el) {
    el.style.setProperty('--zuma-hover-x', `${aimX}px`);
    el.style.setProperty('--zuma-hover-y', `${aimY}px`);
  }
  refreshHover();
}

function onCanvasLeave(): void {
  hasPointer = false;
  hoverInfo.value = null;
}

/** 根据鼠标位置找最近的球，更新悬浮放大文字 */
function refreshHover(): void {
  if (!hasPointer || !running.value || paused.value || ended.value) {
    if (hoverInfo.value) hoverInfo.value = null;
    return;
  }
  const r = ballRadius();
  let best = r * r;
  let found: { termId: string; kind: Kind; text: string } | null = null;
  for (const b of chain) {
    const p = pointAt(b.s);
    const d = (p.x - aimX) ** 2 + (p.y - aimY) ** 2;
    if (d <= best) {
      best = d;
      found = b;
    }
  }
  for (const sh of shots) {
    const d = (sh.x - aimX) ** 2 + (sh.y - aimY) ** 2;
    if (d <= best) {
      best = d;
      found = sh;
    }
  }
  if (!found) {
    if (hoverInfo.value) hoverInfo.value = null;
    return;
  }
  const cur = hoverInfo.value;
  if (cur && cur.termId === found.termId && cur.kind === found.kind && cur.text === found.text) return;
  const w = props.words.find((x) => x.id === found!.termId);
  hoverInfo.value = {
    termId: found.termId,
    kind: found.kind,
    text: found.text,
    en: w?.term_en ?? '',
    zh: w ? fullZh(w) : '',
  };
}

function onCanvasClick(e: MouseEvent): void {
  if (!running.value || paused.value || ended.value) return;
  onCanvasMouse(e);
  fire();
}

watch([stageW, stageH], () => {
  buildPath();
  if (stageW.value && stageH.value && !animFrame) {
    animFrame = requestAnimationFrame(renderLoop);
  }
});

watch(
  () => props.subjectCode,
  () => {
    if (!running.value && !ended.value) {
      chain = [];
      shots = [];
      wordQueue = [];
      wrongQueue = [];
      ballCount.value = 0;
    }
  },
);

onMounted(() => {
  syncZumaSize = () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#zuma-stage canvas');
    if (!canvas) return;
    const w = Math.floor(canvas.getBoundingClientRect().width);
    const h = Math.floor(canvas.getBoundingClientRect().height);
    if (w <= 0) return;
    stageW.value = w;
    stageH.value = h > 0 ? h : Math.floor((w * 9) / 16);
    if (canvas.width !== w || canvas.height !== stageH.value) {
      canvas.width = w;
      canvas.height = stageH.value;
    }
  };
  zumaResizeObserver = new ResizeObserver(() => syncZumaSize?.());
  zumaResizeObserver.observe(document.querySelector('#zuma-stage') ?? document.body);
  syncZumaSize();
  requestAnimationFrame(() => syncZumaSize?.());
  document.addEventListener('fullscreenchange', onFullscreenChange);
});

onUnmounted(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  zumaResizeObserver?.disconnect();
  zumaResizeObserver = undefined;
  syncZumaSize = undefined;
  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = undefined;
});

const loadedOther = computed(() => {
  const cur = loaded.value;
  if (!cur) return '';
  const w = props.words.find((x) => x.id === cur.termId);
  if (!w) return '';
  return cur.kind === 'en' ? zhOf(w) : w.term_en;
});
const waveLabel = computed(() => (wave.value > 0 ? `第 ${wave.value} 波` : '-'));
</script>

<template>
  <section ref="zumaRoot" class="zuma" :class="{ 'zuma-fs': isFullscreen }">
    <div class="zuma-bar-top">
      <div class="zuma-current-subject small">
        当前科目：<strong>{{ subjectCode || '未选择' }}</strong>
        <span class="muted">（{{ words.length }} 个词条）</span>
      </div>
      <div class="zuma-look">
        <span class="small">炮弹：</span>
        <template v-if="loaded">
          <span class="zuma-kind" :class="loaded.kind">{{ loaded.kind === 'en' ? 'EN' : '中' }}</span>
          <strong>{{ loaded.text }}</strong>
          <span v-if="loadedOther" class="small muted">{{ loadedOther }}</span>
        </template>
        <span v-else class="muted">未开始</span>
      </div>
      <div class="zuma-scores">
        <div><strong>{{ score }}</strong><span class="small muted">得分</span></div>
        <div><strong>{{ ballCount }}</strong><span class="small muted">球</span></div>
        <div><strong>{{ waveLabel }}</strong><span class="small muted">波次</span></div>
        <div><strong>{{ combo }}</strong><span class="small muted">连击</span></div>
      </div>
      <div class="zuma-controls">
        <button
          v-if="!running && !ended"
          class="btn primary"
          type="button"
          :disabled="words.length < MIN_WORDS"
          @click="startGame"
        >开始</button>
        <button v-else-if="running && !paused" class="btn ghost" type="button" @click="pauseGame">暂停</button>
        <button v-else-if="running && paused" class="btn ghost" type="button" @click="resumeGame">继续</button>
        <button v-if="running || ended" class="btn ghost danger" type="button" @click="endGame">结束</button>
        <button class="btn ghost" type="button" @click="toggleFullscreen">{{ isFullscreen ? '退出全屏' : '全屏' }}</button>
        <button
          v-if="ended"
          class="btn primary"
          type="button"
          :disabled="words.length < MIN_WORDS"
          @click="startGame"
        >重新开始</button>
      </div>
    </div>

    <div
      id="zuma-stage"
      ref="zumaStageEl"
      class="zuma-stage"
      @mousemove="onCanvasMouse"
      @mouseleave="onCanvasLeave"
      @click="onCanvasClick"
    >
      <canvas></canvas>
      <div v-if="hoverInfo" class="zuma-hover">
        <strong>{{ hoverInfo.en }}</strong>
        <span v-if="hoverInfo.zh">{{ hoverInfo.zh }}</span>
      </div>
      <div v-if="words.length < MIN_WORDS" class="zuma-hint">
        <span class="small muted">该科目可用词汇不足（至少需要 {{ MIN_WORDS }} 个词条）</span>
      </div>
      <div v-else-if="paused" class="zuma-hint">
        <span class="small muted">已暂停</span>
      </div>
      <div v-else-if="!running && !ended" class="zuma-hint">
        <span class="small muted">点「开始」，移动鼠标瞄准，点击发射；打到对应翻译的球就消掉一对，别让龙头碰到炮台</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.zuma {
  width: 100%;
  margin: 0 auto;
}

.zuma-bar-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #f3f6f7;
  border: 1px solid var(--border);
}

.zuma-current-subject {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.9rem;
}

.zuma-look {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  font-size: 0.9rem;
}

.zuma-look strong {
  font-size: 1.1rem;
  color: var(--brand, #1f5f66);
}

.zuma-kind {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 800;
  line-height: 1.4;
}

.zuma-kind.en {
  background: #ffb35c;
  color: #5a2c00;
}

.zuma-kind.zh {
  background: #3d7fd6;
  color: #ffffff;
}

.zuma-scores {
  display: grid;
  grid-template-columns: 1fr 1fr 1.2fr 0.8fr;
  gap: 8px;
  font-size: 0.9rem;
}

.zuma-scores > div {
  display: flex;
  flex-direction: column;
  align-items: center;
  background: #f3f6f7;
  border-radius: 8px;
  padding: 6px 4px;
  white-space: nowrap;
}

.zuma-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.zuma-stage {
  position: relative;
  width: 100%;
  min-width: 320px;
  margin-top: 10px;
  background: #0a1626;
  border-radius: 14px;
  overflow: hidden;
  aspect-ratio: 5 / 4;
  min-height: 520px;
  border: 1px solid var(--border);
  cursor: crosshair;
}

.zuma-stage canvas {
  display: block;
  width: 100%;
  height: 100%;
}

/* 全屏：画布铺满除顶部状态栏外的全部空间 */
.zuma.zuma-fs {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100vw;
  height: 100vh;
  padding: 10px 14px 12px;
  background: #0a1626;
  overflow: hidden;
}

.zuma.zuma-fs .zuma-bar-top {
  flex: 0 0 auto;
}

.zuma.zuma-fs .zuma-stage {
  flex: 1 1 auto;
  min-height: 0;
  aspect-ratio: auto;
  margin-top: 10px;
}

.zuma-hover {
  position: absolute;
  left: var(--zuma-hover-x, 50%);
  top: var(--zuma-hover-y, 50%);
  transform: translate(-50%, 16px);
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  max-width: min(78%, 520px);
  padding: 8px 16px;
  border-radius: 12px;
  background: rgba(6, 16, 32, 0.92);
  border: 2px solid #cbd5e1;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  text-align: center;
  line-height: 1.2;
}

.zuma-hover strong {
  font-size: 26px;
  font-weight: 800;
  color: #ffe1a8;
  text-decoration: underline;
  text-decoration-color: #ef4444;
  text-decoration-thickness: 3px;
  text-underline-offset: 3px;
  word-break: break-word;
}

.zuma-hover span {
  font-size: 16px;
  color: rgba(255, 255, 255, 0.92);
  text-decoration: underline;
  text-decoration-color: #3b82f6;
  text-decoration-thickness: 3px;
  text-underline-offset: 3px;
  word-break: break-word;
}

.zuma-hint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  padding: 0 24px;
  text-align: center;
}

.zuma-hint .small {
  color: #dbe7f5;
}
</style>
