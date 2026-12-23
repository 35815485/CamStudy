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
/** 螺旋轨道圈数（至少 4 圈，圈与圈之间保持球径间距） */
const TURNS = 4.1;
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

let chain: ChainBall[] = [];
let shots: Shot[] = [];
/** 本局已经出现过的词 id */
let appearedTerms = new Set<string>();
/** 本局已经击中（配对消除）过的词 id */
let hitTerms = new Set<string>();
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

function ballHue(termId: string, kind: Kind): number {
  let h = 0;
  for (let i = 0; i < termId.length; i += 1) h = (h * 31 + termId.charCodeAt(i)) % 1000;
  return kind === 'en' ? 24 + (h % 34) : 188 + (h % 62);
}

function ballRadius(): number {
  const m = Math.min(stageW.value, stageH.value);
  // 4 圈轨道需要更小的球，否则圈与圈会重叠
  return Math.max(12, Math.min(40, Math.round(m / 25)));
}

function spacingPx(): number {
  return ballRadius() * 2 + 4;
}

/* ================= 轨道（弧长参数化，参考 GitHub 上的祖玛实现） ================= */

function buildPath(): void {
  const w = stageW.value;
  const h = stageH.value;
  pathPts = [];
  pathLens = [];
  pathLen = 0;
  if (!w || !h) return;
  const cx = w * 0.5;
  // 球道整体上移：外圈上沿约 0.07h、下沿约 0.73h，向内收到 4.1 圈，底部给炮台留出更大空间
  const cy = h * 0.40;
  const rx0 = w * 0.40;
  const ry0 = h * 0.33;
  const rx1 = w * 0.05;
  const ry1 = h * 0.015;
  const N = 420;
  const theta0 = -Math.PI / 2; // 从正上方入口进入
  const thetaMax = Math.PI * 2 * TURNS;
  let acc = 0;
  let prev = { x: cx, y: cy - ry0 };
  for (let i = 0; i <= N; i += 1) {
    const t = i / N;
    const rx = rx0 + (rx1 - rx0) * t;
    const ry = ry0 + (ry1 - ry0) * t;
    const th = theta0 + thetaMax * t;
    const x = cx + rx * Math.cos(th);
    const y = cy + ry * Math.sin(th);
    if (i > 0) acc += Math.hypot(x - prev.x, y - prev.y);
    pathPts.push({ x, y });
    pathLens.push(acc);
    prev = { x, y };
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

function buildChain(count: number): ChainBall[] {
  const pool = props.words.filter((w) => w.term_en.trim().length > 0 && zhOf(w).length > 0);
  const pairs = Math.max(1, Math.floor(count / 2));
  // 1. 先按词把对数分匀（每个词最多差一对）
  const order = [...pool];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const byWord = new Map<string, { kind: Kind; text: string }[]>();
  for (let i = 0; i < pairs; i += 1) {
    const w = order[i % order.length]!;
    const list = byWord.get(w.id) ?? [];
    list.push({ kind: 'en', text: w.term_en });
    list.push({ kind: 'zh', text: zhOf(w) });
    byWord.set(w.id, list);
  }
  // 2. 每次挑剩余球最多、且和上一颗不同词的球，保证相邻不同词
  const out: ChainBall[] = [];
  let prevTerm = '';
  const total = pairs * 2;
  while (out.length < total) {
    let bestTerm = '';
    let bestN = -1;
    for (const [termId, arr] of byWord) {
      if (arr.length === 0 || termId === prevTerm) continue;
      if (arr.length > bestN) {
        bestN = arr.length;
        bestTerm = termId;
      }
    }
    if (!bestTerm) {
      for (const [termId, arr] of byWord) {
        if (arr.length > 0) {
          bestTerm = termId;
          break;
        }
      }
    }
    const arr = byWord.get(bestTerm)!;
    const pick = arr.splice(Math.floor(Math.random() * arr.length), 1)[0]!;
    prevTerm = bestTerm;
    out.push({ id: `c${++idSeq}`, termId: bestTerm, kind: pick.kind, text: pick.text, s: 0 });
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
  const candidates = reachable.filter(
    (b) => pool.some((w) => w.id === b.termId) && b.termId !== excludeTermId,
  );
  let target: ChainBall | null = null;
  if (candidates.length > 0) {
    target = candidates[Math.floor(Math.random() * candidates.length)]!;
  } else if (reachable.length > 0) {
    target = reachable[Math.floor(Math.random() * reachable.length)]!;
  }
  if (target) {
    const w = pool.find((x) => x.id === target!.termId)!;
    const kind: Kind = target.kind === 'en' ? 'zh' : 'en';
    return { termId: w.id, kind, text: kind === 'en' ? w.term_en : zhOf(w) };
  }
  const w = pool[Math.floor(Math.random() * pool.length)]!;
  const kind: Kind = Math.random() < 0.5 ? 'en' : 'zh';
  return { termId: w.id, kind, text: kind === 'en' ? w.term_en : zhOf(w) };
}

function spawnWave(): void {
  wave.value += 1;
  const sp = spacingPx();
  const spacingF = sp / Math.max(1, pathLen);
  const maxBalls = Math.floor((0.56 * pathLen) / sp) + 1;
  let want = Math.min(36, 24 + (wave.value - 1) * 2, maxBalls);
  want -= want % 2;
  const count = Math.max(8, want);
  chain = buildChain(count);
  chain.forEach((b, i) => {
    b.s = 0.01 + i * spacingF;
    appearedTerms.add(b.termId);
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

/* ================= 控制 ================= */

function allWordsDone(): boolean {
  const pool = props.words.filter((w) => w.term_en.trim().length > 0 && zhOf(w).length > 0);
  return pool.length > 0 && pool.every((w) => appearedTerms.has(w.id) && hitTerms.has(w.id));
}

function startGame(): void {
  if (!props.subjectCode || props.words.length < MIN_WORDS) return;
  syncZumaSize?.();
  buildPath();
  chain = [];
  shots = [];
  appearedTerms = new Set<string>();
  hitTerms = new Set<string>();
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
  hitTerms.add(a.termId);
  hitTerms.add(b.termId);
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
  appearedTerms.add(newBall.termId);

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
    // 没打中：球留在链里，链子更长了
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

  // 4. 通关 / 失败
  if (chain.length > 0) {
    const head = chain[chain.length - 1]!;
    if (head.s >= 1 - (r * 0.4) / Math.max(1, pathLen)) {
      lost.value = true;
      ended.value = true;
      running.value = false;
      paused.value = false;
    }
  } else if (wave.value >= 1) {
    if (allWordsDone()) {
      // 所有单词都出现过且都击中过：不再出新波次，本局通关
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
  const maxW = r * 1.62;
  let size = Math.max(10, Math.round(r * 0.5));
  ctx.font = ballFont(size);
  while (size > 9 && (ctx.measureText(l1).width > maxW || ctx.measureText(l2).width > maxW)) {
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
  const singleMaxW = r * 1.74;
  let size = Math.max(11, Math.round(r * 0.64));
  ctx.font = ballFont(size);
  while (size > 8 && ctx.measureText(text).width > singleMaxW) {
    size -= 1;
    ctx.font = ballFont(size);
  }
  if (ctx.measureText(text).width <= singleMaxW) {
    // 一行能放下，但若字太小而单词够长，试试两行能否更大
    if (size < Math.round(r * 0.45) && text.length >= 6) {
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
  ctx.lineWidth = Math.max(1.6, size * 0.2);
  ctx.strokeStyle = isEn ? 'rgba(255,247,228,0.9)' : 'rgba(3,16,42,0.95)';
  ctx.fillStyle = isEn ? '#241000' : '#ffffff';
  const lineH = size * 1.04;
  const baseY = y + r * 0.06;
  lines.forEach((line, idx) => {
    const ly = baseY + (idx - (lines.length - 1) / 2) * lineH;
    ctx.strokeText(line, x, ly);
    ctx.fillText(line, x, ly);
  });

  // 类型小标
  if (r >= 17) {
    ctx.font = `700 ${Math.max(8, Math.round(r * 0.32))}px system-ui, sans-serif`;
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = isEn ? 'rgba(255,247,228,0.75)' : 'rgba(3,16,42,0.85)';
    ctx.fillStyle = isEn ? 'rgba(70,30,0,0.95)' : 'rgba(255,255,255,0.97)';
    const tag = isEn ? 'EN' : '中';
    const ty = y - r * 0.66;
    ctx.strokeText(tag, x, ty);
    ctx.fillText(tag, x, ty);
  }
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

function drawHole(ctx: CanvasRenderingContext2D): void {
  if (pathPts.length === 0) return;
  const p = pathPts[pathPts.length - 1]!;
  const r = ballRadius();
  const rad = r * 1.5;
  const g = ctx.createRadialGradient(p.x, p.y, rad * 0.1, p.x, p.y, rad);
  g.addColorStop(0, '#05070d');
  g.addColorStop(0.65, '#141d33');
  g.addColorStop(1, 'rgba(20,29,51,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,180,255,0.55)';
  ctx.lineWidth = 2;
  for (let k = 0; k < 3; k += 1) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * (0.35 + k * 0.22), k * 1.2, k * 1.2 + 2.1);
    ctx.stroke();
  }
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
    drawBall(ctx, mx, my, r, cur.kind, cur.text, cur.termId);
  }

  // 下一个球预览（球在左，文字在右，不重叠）
  const nx = sp.x + baseR * 1.55;
  const ny = sp.y + baseR * 0.55;
  if (nextLoaded.value) {
    drawBall(ctx, nx, ny, r * 0.62, nextLoaded.value.kind, nextLoaded.value.text, nextLoaded.value.termId, 0.95);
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
  drawHole(ctx);
  drawAim(ctx);

  const r = ballRadius();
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
    ctx.fillText(won.value ? '通关！所有单词都击中过了' : lost.value ? '终点失守' : '游戏结束', w / 2, h / 2 - 22);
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

    <div id="zuma-stage" class="zuma-stage" @mousemove="onCanvasMouse" @click="onCanvasClick">
      <canvas></canvas>
      <div v-if="words.length < MIN_WORDS" class="zuma-hint">
        <span class="small muted">该科目可用词汇不足（至少需要 {{ MIN_WORDS }} 个词条）</span>
      </div>
      <div v-else-if="paused" class="zuma-hint">
        <span class="small muted">已暂停</span>
      </div>
      <div v-else-if="!running && !ended" class="zuma-hint">
        <span class="small muted">点「开始」，移动鼠标瞄准，点击发射；打到对应翻译的球就消掉一对，别让球链滚进终点</span>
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
