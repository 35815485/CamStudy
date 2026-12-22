<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';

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
const BALL_RADIUS = 26;
const GUN_REST_Y = 120;
const NEW_BUNDLE_MS = 9000;

const EN_COLORS = ['#2f6f9f', '#3b7fb5', '#4a86b8', '#35678f', '#5b8f4f', '#7a7a3a', '#8a5a9a', '#8a5a3a'];
const ZH_COLORS = ['#b5542f', '#c0602f', '#a84c2a', '#cf6a3f', '#8f4a7a', '#7a4a9a', '#9a5a2f', '#6a8a2f'];

type BallKind = 'en' | 'zh';

interface Ball {
  id: string;
  termId: string;
  kind: BallKind;
  text: string;
  color: string;
  x: number;
  y: number;
}

interface Projectile {
  id: string;
  termId: string;
  text: string;
  color: string;
  x: number;
  y: number;
  target: { x: number; y: number } | null;
  finished: boolean;
}

const stageW = ref(0);
const stageH = ref(0);

const balls = ref<Ball[]>([]);
const projectiles = ref<Projectile[]>([]);
const barrelX = ref(0);
const barrelY = ref(0);
const barrelWord = ref<WordItem | null>(null);
const barrelEn = ref('');
const barrelZh = ref('');

const score = ref(0);
const roundLabel = ref('new');
const running = ref(false);
const paused = ref(false);
const ended = ref(false);
const hitCooldown = ref(0);

let animFrame: number | undefined;
let lastTime = 0;
let newBundleMs = NEW_BUNDLE_MS;

function zhOf(w: WordItem): string {
  return (w.term_zh || w.definition_zh || '').trim();
}

function pickBarrelWord(): WordItem | null {
  const pool = props.words.filter((w) => w.term_en.trim().length > 0 && zhOf(w).length > 0);
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

function makeBall(w: WordItem, kind: BallKind, color: string): Ball {
  return {
    id: `b-${w.id}-${kind}-${Math.random().toString(36).slice(2, 9)}`,
    termId: w.id,
    kind,
    text: kind === 'en' ? w.term_en : zhOf(w),
    color,
    x: 0,
    y: 0,
  };
}

function makeBundle(): Ball[] {
  const pool = [...props.words].sort(() => Math.random() - 0.5);
  const picked = pool.slice(0, Math.min(10, pool.length));
  const out: Ball[] = [];
  picked.forEach((w, i) => {
    const kind: BallKind = i % 2 === 0 ? 'en' : 'zh';
    out.push(
      makeBall(w, kind, kind === 'en' ? EN_COLORS[i % EN_COLORS.length]! : ZH_COLORS[i % ZH_COLORS.length]!),
    );
  });
  layoutChain(out);
  return out;
}

function layoutChain(list: Ball[]): void {
  // 球挨着：两球相距 2 * 半径，左右贴边，顶部留出炮口和文字空间
  const y = BALL_RADIUS + 40;
  const startX = BALL_RADIUS + 12;
  const gap = BALL_RADIUS * 2 + 2;
  list.forEach((b, i) => {
    b.x = Math.min(startX + i * gap, stageW.value - BALL_RADIUS - 12);
    b.y = y;
  });
}

function startGame(): void {
  if (!props.subjectCode || props.words.length < MIN_WORDS) return;
  if (ended.value) {
    balls.value = [];
    projectiles.value = [];
    barrelWord.value = null;
    barrelEn.value = '';
    barrelZh.value = '';
    score.value = 0;
    roundLabel.value = 'new';
  }
  syncZumaSize?.();
  barrelX.value = stageW.value / 2;
  barrelY.value = stageH.value - 120;
  const ballsIn = makeBundle();
  balls.value = ballsIn;
  const word = pickBarrelWord();
  barrelWord.value = word;
  if (word) {
    barrelEn.value = word.term_en;
    barrelZh.value = zhOf(word);
  }
  roundLabel.value = 'start';
  score.value = 0;
  hitCooldown.value = 0;
  newBundleMs = NEW_BUNDLE_MS;
  running.value = true;
  paused.value = false;
  ended.value = false;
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
  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = undefined;
  barrelWord.value = null;
  barrelEn.value = '';
  barrelZh.value = '';
}

function removeBall(b: Ball): void {
  balls.value = balls.value.filter((x) => x.id !== b.id);
  score.value += 10;
}

function pickTarget(x: number, y: number, r: number): Ball | null {
  let best: Ball | null = null;
  let bestDist = Infinity;
  for (const b of balls.value) {
    const dx = b.x - x;
    const dy = b.y - y;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  if (!best || bestDist > r * r) return null;
  return best;
}

function fire(target: Ball | null): void {
  if (!running.value || paused.value || ended.value) return;
  if (hitCooldown.value > 0 || projectiles.value.length > 0) return;
  if (!barrelWord.value) return;

  const word = barrelWord.value;
  const p: Projectile = {
    id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    termId: word.id,
    text: word.term_en,
    color: '#ffffff',
    x: barrelX.value,
    y: barrelY.value,
    target: target ? { x: target.x, y: target.y } : null,
    finished: false,
  };
  projectiles.value = [...projectiles.value, p];
  hitCooldown.value = 150;
}

function aimAt(x: number, y: number): void {
  const ball = pickTarget(x, y, 40);
  if (ball) {
    barrelWord.value = props.words.find((w) => w.id === ball.termId) ?? barrelWord.value;
    if (barrelWord.value) {
      barrelEn.value = barrelWord.value.term_en;
      barrelZh.value = zhOf(barrelWord.value);
    }
    // 炮弹指向这个球
    const p = projectiles.value.find((q) => !q.finished);
    if (p) {
      p.target = { x: ball.x, y: ball.y };
    }
  } else {
    barrelX.value = Math.max(BALL_RADIUS + 10, Math.min(stageW.value - BALL_RADIUS - 10, x));
    barrelY.value = Math.max(GUN_REST_Y, Math.min(stageH.value - BALL_RADIUS - 10, y));
  }
}

function onCanvasClick(e: MouseEvent): void {
  if (!running.value || ended.value) return;
  const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const ball = pickTarget(x, y, 40);
  aimAt(x, y);
  fire(ball);
}

function onCanvasMouse(e: MouseEvent): void {
  if (!running.value || ended.value) return;
  const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  barrelX.value = Math.max(BALL_RADIUS + 10, Math.min(stageW.value - BALL_RADIUS - 10, x));
  barrelY.value = Math.max(GUN_REST_Y, Math.min(stageH.value - BALL_RADIUS - 10, y));
}

function addBundle(): void {
  balls.value = [...balls.value, ...makeBundle()];
  roundLabel.value = `new ${balls.value.length}`;
}

function tick(now: number): void {
  const dt = Math.min(50, now - lastTime);
  lastTime = now;

  if (ended.value) return;
  if (hitCooldown.value > 0) hitCooldown.value = Math.max(0, hitCooldown.value - dt);
  if (!paused.value) {
    newBundleMs -= dt;
    if (newBundleMs <= 0) {
      newBundleMs = NEW_BUNDLE_MS;
      addBundle();
    }
  }

  projectiles.value = projectiles.value.map((p) => {
    const tx = p.target?.x ?? p.x;
    const ty = p.target?.y ?? p.y;
    const dx = tx - p.x;
    const dy = ty - p.y;
    const dist = Math.hypot(dx, dy);
    const step = 480 * (dt / 1000);
    if (dist <= step || p.target) {
      const target = pickTarget(tx, ty, 46);
      if (target) {
        removeBall(target);
        score.value += 10;
        return { ...p, finished: true };
      }
      return { ...p, finished: true };
    }
    return { ...p, x: p.x + (dx / dist) * step, y: p.y + (dy / dist) * step };
  });
  projectiles.value = projectiles.value.filter((p) => !p.finished);

  if (projectiles.value.length === 0 && hitCooldown.value <= 0) {
    // 炮弹飞完没命中：重新选择下一个炮口词
    if (running.value && !paused.value && !ended.value) {
      const word = pickBarrelWord();
      barrelWord.value = word;
      if (word) {
        barrelEn.value = word.term_en;
        barrelZh.value = zhOf(word);
      }
    }
  }

  // 没有鼠标位置时炮口缓慢移动
  if (!paused.value) {
    barrelX.value = Math.max(BALL_RADIUS + 10, Math.min(stageW.value - BALL_RADIUS - 10, barrelX.value + (dt / 1000) * 90));
  }

  if (balls.value.length === 0) {
    addBundle();
    roundLabel.value = 'all cleared';
  }
}

function draw(ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, stageW.value, stageH.value);

  const bg = ctx.createLinearGradient(0, 0, 0, stageH.value);
  bg.addColorStop(0, '#e8eef1');
  bg.addColorStop(1, '#cfd9dd');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, stageW.value, stageH.value);

  // 球链：一条条圆
  for (const b of balls.value) {
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '600 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = b.text.length > 9 ? b.text.slice(0, 8) + '…' : b.text;
    ctx.fillText(label, b.x, b.y + 1);
  }

  // 炮
  const bx = barrelX.value;
  const by = barrelY.value;
  ctx.fillStyle = '#2b2b2b';
  ctx.beginPath();
  ctx.arc(bx, by, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5a5a5a';
  ctx.beginPath();
  ctx.arc(bx, by, 16, 0, Math.PI * 2);
  ctx.fill();

  if (barrelWord.value) {
    ctx.fillStyle = '#1f2937';
    ctx.font = '700 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const label = barrelEn.value.length > 16 ? barrelEn.value.slice(0, 15) + '…' : barrelEn.value;
    ctx.fillText(label, bx, by - 34);
  }

  for (const p of projectiles.value) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, BALL_RADIUS * 0.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  if (ended.value) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, stageW.value, stageH.value);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Game over · score ${score.value}`, stageW.value / 2, stageH.value / 2 - 16);
    ctx.font = '14px sans-serif';
    ctx.fillText('Click restart', stageW.value / 2, stageH.value / 2 + 20);
  }
}

function renderLoop(now: number): void {
  if (!stageW.value || !stageH.value) {
    animFrame = requestAnimationFrame(renderLoop);
    return;
  }
  tick(now);
  const canvas = document.querySelector<HTMLCanvasElement>('#zuma-stage canvas');
  const ctx = canvas?.getContext('2d');
  if (ctx) draw(ctx);
  animFrame = requestAnimationFrame(renderLoop);
}

watch([stageW, stageH], () => {
  if (stageW.value && stageH.value && !animFrame) {
    animFrame = requestAnimationFrame(renderLoop);
  }
});

let syncZumaSize: (() => void) | undefined;
let zumaResizeObserver: ResizeObserver | undefined;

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
});

onUnmounted(() => {
  zumaResizeObserver?.disconnect();
  zumaResizeObserver = undefined;
  syncZumaSize = undefined;
  if (animFrame) cancelAnimationFrame(animFrame);
});

watch(() => props.subjectCode, () => {
  if (!running.value && !ended.value) {
    balls.value = [];
    projectiles.value = [];
  }
});
</script>

<template>
  <section class="zuma">
    <div class="zuma-bar-top">
      <div class="zuma-current-subject small">
        当前科目：<strong>{{ props.subjectCode || '未选择' }}</strong>
        <span class="muted">（{{ words.length }} 个词条）</span>
      </div>
      <div class="zuma-look">
        <span class="small">炮口：</span>
        <strong v-if="barrelWord">{{ barrelEn }}</strong>
        <span v-if="barrelWord && barrelZh" class="small muted">{{ barrelZh }}</span>
        <span v-else class="muted">未开始</span>
      </div>
      <div class="zuma-scores">
        <div><strong>{{ score }}</strong><span class="small muted">得分</span></div>
        <div><strong>{{ balls.length }}</strong><span class="small muted">球</span></div>
        <div><strong>{{ roundLabel }}</strong><span class="small muted">状态</span></div>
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
      <div v-else-if="ended" class="zuma-hint">
        <span class="small muted">已结束，点「重新开始」再玩</span>
      </div>
      <div v-else-if="paused" class="zuma-hint">
        <span class="small muted">已暂停</span>
      </div>
      <div v-else-if="!running" class="zuma-hint">
        <span class="small muted">点「开始」，再点一个球来射击</span>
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
  align-items: baseline;
  gap: 4px 6px;
  font-size: 0.9rem;
}

.zuma-look strong {
  font-size: 1.1rem;
  color: var(--brand, #1f5f66);
}

.zuma-scores {
  display: grid;
  grid-template-columns: 1fr 1fr 1.6fr;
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
  background: #dfe7ea;
  border-radius: 14px;
  overflow: hidden;
  aspect-ratio: 16 / 9;
  min-height: 360px;
  border: 1px solid var(--border);
  cursor: crosshair;
}

.zuma-stage canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.zuma-hint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
</style>