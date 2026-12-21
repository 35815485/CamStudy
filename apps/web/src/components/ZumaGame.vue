<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { api } from '../api';
import { speak } from '../lib/speech';

interface SubjectDto {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
}

interface WordItem {
  id: string;
  term_en: string;
  term_zh: string | null;
  definition_zh: string | null;
  audio_url?: string | null;
}

const props = defineProps<{
  subjectCode: string;
  words: WordItem[];
}>();

const subjectCode = ref(props.subjectCode ?? '');
const localWords = ref<WordItem[]>([]);
const words = ref<WordItem[]>([]);
const loading = ref(false);
const error = ref('');

const MIN_WORDS = 4;
const BALL_RADIUS = 26;
const LANE_TOP = 40;
const LANE_H = 360;
const ROW_H = 58;
const NEW_BUNDLE_MS = 8000;
const MAX_BALLS = 120;

const running = ref(false);
const paused = ref(false);

type BallKind = 'en' | 'zh';

interface Ball {
  id: string;
  termId: string;
  kind: BallKind;
  text: string;
  x: number;
  y: number;
  layer: number;
  active: boolean;
}

const stageW = ref(0);
const stageH = ref(0);
const balls = ref<Ball[]>([]);
const barrelWord = ref<WordItem | null>(null);
const barrelDir = ref<'right' | 'left'>('right');
const barrelX = ref(0);
const barrelY = ref(0);
const tip = ref<'idle' | 'hit' | 'miss'>('idle');
const tipTimer = ref(0);
const score = ref(0);
const missCount = ref(0);
const layer = ref(0);
const ended = ref(false);
const gameOver = ref(false);
const roundLabel = ref('');

let animFrame: number | undefined;
let lastTime = 0;
const newBundleMs = ref(NEW_BUNDLE_MS);
let timerArmed = false;
let bundledCount = 0;
let missCooldown = 0;
let memAutoTimerZuma: ReturnType<typeof setTimeout> | undefined;

function zhOf(w: WordItem): string {
  return (w.term_zh || w.definition_zh || '').trim();
}

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function pickBarrelWord(): WordItem | null {
  const en = words.value.filter((w) => w.term_en.trim().length > 0);
  if (en.length === 0) return null;
  return en[Math.floor(Math.random() * en.length)];
}

function makeInitialBalls(count: number): Ball[] {
  const picked = shuffle(words.value).slice(0, Math.min(count, words.value.length));
  if (picked.length === 0) return [];
  const out: Ball[] = [];
  for (let i = 0; i < picked.length; i++) {
    const w = picked[i]!;
    const kind: BallKind = i % 2 === 0 ? 'en' : 'zh';
    out.push({
      id: `b-${w.id}-${i}`,
      termId: w.id,
      kind,
      text: kind === 'en' ? w.term_en : zhOf(w),
      x: (i + 1) * 10,
      y: LANE_TOP + (ROW_H * 1.4),
      layer: 0,
      active: true,
    });
  }
  return out;
}

function layoutBallsHorizontal(current: Ball[]): Ball[] {
  const gap = BALL_RADIUS * 2 + 10;
  let x = 40;
  return current.map((b) => {
    const next = { ...b, x };
    x += gap + BALL_RADIUS * 1.2 * (1 + b.layer * 0.05);
    return next;
  });
}

function resetGameState(): void {
  balls.value = [];
  barrelWord.value = null;
  barrelDir.value = 'right';
  barrelX.value = stageW.value / 2;
  barrelY.value = stageH.value - 120;
  tip.value = 'idle';
  tipTimer.value = 0;
  score.value = 0;
  missCount.value = 0;
  layer.value = 1;
  ended.value = false;
  gameOver.value = false;
  roundLabel.value = '';
  bundledCount = 0;
  timerArmed = false;
  missCooldown = 0;
  lastTime = performance.now();
}

function startGame(): void {
  if (!subjectCode.value) {
    error.value = "请先选科目";
    return;
  }
  if (words.value.length < MIN_WORDS) {
    error.value = `该科目可用词汇不足（至少需要 ${MIN_WORDS} 个带中文释义的词条）`;
    return;
  }
  if (gameOver.value) {
    resetGameState();
  }
  error.value = '';
  running.value = true;
  paused.value = false;
  if (ended.value) {
    ended.value = false;
  }
  bundleNew();
  barrelWord.value = pickBarrelWord();
  tip.value = 'idle';
  lastTime = performance.now();
  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = requestAnimationFrame(tick);
}

function pauseGame(): void {
  if (!running.value || ended.value) return;
  paused.value = true;
}

function resumeGame(): void {
  if (!running.value || !paused.value || ended.value) return;
  paused.value = false;
  lastTime = performance.now();
  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = requestAnimationFrame(tick);
}

function endGame(): void {
  running.value = false;
  paused.value = false;
  ended.value = true;
  gameOver.value = true;
  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = undefined;
  if (memAutoTimerZuma) {
    clearTimeout(memAutoTimerZuma);
    memAutoTimerZuma = undefined;
  }
  balls.value = [];
  barrelWord.value = null;
}

function bundleNew(): void {
  if (!running.value || paused.value || ended.value) return;
  const pool = shuffle(words.value).slice(0, Math.min(8, words.value.length));
  if (pool.length === 0) return;
  const newBalls: Ball[] = [];
  for (let i = 0; i < pool.length; i++) {
    const w = pool[i]!;
    const kind: BallKind = i % 2 === 0 ? 'en' : 'zh';
    newBalls.push({
      id: `b-${w.id}-${Date.now()}-${i}-${bundledCount}`,
      termId: w.id,
      kind,
      text: kind === 'en' ? w.term_en : zhOf(w),
      x: 40,
      y: LANE_TOP + (ROW_H * 1.4),
      layer: layer.value,
      active: true,
    });
  }
  const combined = [...balls.value, ...newBalls];
  balls.value = layoutBallsHorizontal(combined);
  bundledCount += 1;
  layer.value += 1;
  roundLabel.value = `第 ${bundledCount} 组`;
  timerArmed = false;
}

function tick(now: number): void {
  if (!running.value || ended.value) {
    animFrame = undefined;
    return;
  }
  const dt = Math.min(50, now - lastTime);
  lastTime = now;

  if (missCooldown > 0) missCooldown = Math.max(0, missCooldown - dt);

  if (!paused.value) {
    if (!timerArmed && bundledCount > 0) {
      if (dt > 0) {
        newBundleMs.value -= dt;
        if (newBundleMs.value <= 0) {
          newBundleMs.value = NEW_BUNDLE_MS;
          bundleNew();
        }
      }
    }

    if (missCooldown <= 0) {
      const barrelSpeed = 320;
      if (barrelDir.value === 'right') {
        barrelX.value = Math.min(stageW.value - BALL_RADIUS - 10, barrelX.value + barrelSpeed * (dt / 1000));
      } else {
        barrelX.value = Math.max(BALL_RADIUS + 10, barrelX.value - barrelSpeed * (dt / 1000));
      }
    }
  }

  balls.value = balls.value.map((b) => ({ ...b }));
  animFrame = requestAnimationFrame(tick);
}

function fire(): void {
  if (!running.value || paused.value || ended.value) return;
  if (!barrelWord.value) return;

  const target = findBestHit();
  if (!target) {
    doMiss(null);
    return;
  }
  if (target.termId !== barrelWord.value.id) {
    doMiss(target);
    return;
  }
  doHit(target);
}

function findBestHit(): Ball | null {
  let best: Ball | null = null;
  let bestDist = Infinity;
  const cx = barrelX.value;
  const cy = barrelY.value;
  for (const b of balls.value) {
    if (!b.active) continue;
    const dx = b.x - cx;
    const dy = b.y - cy;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  if (!best || bestDist > (BALL_RADIUS + 30) * (BALL_RADIUS + 30)) return null;
  return best;
}

function doHit(ball: Ball): void {
  balls.value = balls.value.filter((b) => b.id !== ball.id);
  score.value += 10 + ball.layer * 2;
  barrelWord.value = pickBarrelWord();
  if (!barrelWord.value) {
    ended.value = true;
    return;
  }
  tip.value = 'hit';
  tipTimer.value = 320;
  if (balls.value.length === 0) {
    bundleNew();
  }
}

function doMiss(hitBall: Ball | null): void {
  missCount.value += 1;
  if (hitBall) {
    const repeat: Ball = {
      id: `b-miss-${hitBall.termId}-${Date.now()}`,
      termId: hitBall.termId,
      kind: hitBall.kind,
      text: hitBall.text,
      x: hitBall.x,
      y: Math.min(stageH.value - 60, hitBall.y + ROW_H * 0.6),
      layer: hitBall.layer + 1,
      active: true,
    };
    balls.value = [...balls.value, repeat];
  } else {
    const pool = shuffle(words.value).slice(0, 1);
    if (pool.length > 0) {
      const w = pool[0]!;
      const kind: BallKind = Math.random() < 0.5 ? 'en' : 'zh';
      balls.value = [
        ...balls.value,
        {
          id: `b-miss-new-${Date.now()}`,
          termId: w.id,
          kind,
          text: kind === 'en' ? w.term_en : zhOf(w),
          x: 40,
          y: LANE_TOP + (ROW_H * 1.4),
          layer: layer.value,
          active: true,
        },
      ];
    }
  }
  balls.value = layoutBallsHorizontal(balls.value);
  barrelWord.value = pickBarrelWord();
  if (!barrelWord.value) {
    ended.value = true;
    return;
  }
  tip.value = 'miss';
  tipTimer.value = 600;
  missCooldown = 350;

  if (balls.value.length >= MAX_BALLS) {
    ended.value = true;
  }
}

function onCanvasMouse(e: MouseEvent): void {
  if (!running.value || ended.value) return;
  const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  if (x < barrelX.value) barrelDir.value = 'left';
  else barrelDir.value = 'right';
}

function onCanvasClick(e: MouseEvent): void {
  if (!running.value || ended.value) return;
  const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const x = e.clientX - rect.left;
  fire();
}

function draw(ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, stageW.value, stageH.value);

  // 地道
  ctx.fillStyle = '#e9eef0';
  ctx.beginPath();
  ctx.roundRect(20, LANE_TOP - 10, stageW.value - 40, LANE_H + 24, 14);
  ctx.fill();
  ctx.strokeStyle = '#9fb0b6';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(20, LANE_TOP - 10, stageW.value - 40, LANE_H + 24, 14);
  ctx.stroke();

  for (const b of balls.value) {
    if (!b.active) continue;
    const g = ctx.createRadialGradient(b.x - 4, b.y - 4, 2, b.x, b.y, BALL_RADIUS);
    if (b.kind === 'en') {
      g.addColorStop(0, '#3b8fc2');
      g.addColorStop(1, '#1d5c83');
    } else {
      g.addColorStop(0, '#c25b3b');
      g.addColorStop(1, '#8a3a22');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff30';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = b.kind === 'en' ? '#ffffff' : '#fff5e9';
    ctx.font = `600 ${Math.min(15, BALL_RADIUS * 0.7)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = b.text.length > 10 ? b.text.slice(0, 9) + '…' : b.text;
    ctx.fillText(label, b.x, b.y + 1);
  }

  // 炮口
  const bx = barrelX.value;
  const by = barrelY.value;
  ctx.fillStyle = '#222';
  ctx.beginPath();
  ctx.moveTo(bx - 16, by - 14);
  ctx.lineTo(bx + 16, by - 14);
  ctx.lineTo(bx + 10, by + 12);
  ctx.lineTo(bx - 10, by + 12);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#5a5a5a';
  ctx.beginPath();
  ctx.arc(bx, by - 6, 10, 0, Math.PI * 2);
  ctx.fill();

  // 炮口单词
  if (barrelWord.value) {
    ctx.fillStyle = '#1f2937';
    ctx.font = '700 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(barrelWord.value.term_en, bx, by - 22);
  }

  // 提示
  if (tipTimer.value > 0) {
    const alpha = tipTimer.value > 200 ? 1 : tipTimer.value / 200;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = tip.value === 'hit' ? '#166534' : '#b91c1c';
    ctx.font = '600 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const text = tip.value === 'hit' ? '命中 · 消除' : '打错 · 球数增加';
    ctx.fillText(text, stageW.value / 2, LANE_TOP - 18);
    ctx.globalAlpha = 1;
  }

  // HUD
  ctx.fillStyle = '#111827';
  ctx.font = '600 14px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`得分 ${score.value}`, 24, 8);
  ctx.fillStyle = '#b91c1c';
  ctx.fillText(`错 ${missCount.value}`, 120, 8);
  ctx.fillStyle = '#6b7280';
  ctx.textAlign = 'right';
  ctx.fillText(String(roundLabel.value), stageW.value - 24, 8);

  if (ended.value) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, stageW.value, stageH.value);
    ctx.fillStyle = '#fff';
    ctx.font = '700 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`游戏结束 · 得分 ${score.value}`, stageW.value / 2, stageH.value / 2 - 16);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#e5e7eb';
    ctx.fillText(`点击左/右方向控制炮口，点击球阵或空白发射`, stageW.value / 2, stageH.value / 2 + 16);
  }
}

function renderLoop(now: number): void {
  if (!stageW.value || !stageH.value) {
    animFrame = requestAnimationFrame(renderLoop);
    return;
  }
  const canvas = document.querySelector<HTMLCanvasElement>('#zuma-stage canvas');
  if (!canvas) {
    animFrame = requestAnimationFrame(renderLoop);
    return;
  }
  draw(canvas.getContext('2d')!);
  animFrame = requestAnimationFrame(renderLoop);
}

watch([stageW, stageH], () => {
  if (stageW.value && stageH.value && !animFrame) {
    animFrame = requestAnimationFrame(renderLoop);
  }
});

async function loadTerms(): Promise<void> {
  if (props.words && props.words.length > 0) {
    words.value = props.words.filter((item) => item.term_en && zhOf(item));
    loading.value = false;
    return;
  }
  if (!subjectCode.value) {
    words.value = [];
    return;
  }
  if (!subjectCode.value) {
    words.value = [];
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const data = await api<{ vocab: WordItem[] }>(
      `/vocab?subject_code=${encodeURIComponent(subjectCode.value)}&limit=300`,
    );
    words.value = (data.vocab ?? []).filter((item) => item.term_en && zhOf(item));
  } catch (e) {
    words.value = [];
    error.value = e instanceof Error ? e.message : '词汇加载失败';
  } finally {
    loading.value = false;
  }
}

function setZumaAutoTimer(): void {
  if (memAutoTimerZuma) {
    clearTimeout(memAutoTimerZuma);
    memAutoTimerZuma = undefined;
  }
  memAutoTimerZuma = setTimeout(() => {
    if (!running.value || paused.value || ended.value) return;
    bundleNew();
    setZumaAutoTimer();
  }, NEW_BUNDLE_MS);
}

watch(() => props.subjectCode, (v) => {
  subjectCode.value = v ?? '';
  void loadTerms();
});

watch(subjectCode, () => {
  void loadTerms();
});

let zumaResizeObserver: ResizeObserver | undefined;

onMounted(() => {
  void loadTerms();
  const canvas = document.querySelector<HTMLCanvasElement>('#zuma-stage canvas');
  if (canvas) {
    let lastW = 0;
    let lastH = 0;
    const syncSize = () => {
      const r = canvas.getBoundingClientRect();
      const w = Math.floor(r.width);
      const h = Math.floor(r.height);
      if (w > 0 && h > 0) {
        lastW = w;
        lastH = h;
        stageW.value = w;
        stageH.value = h;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      } else if (lastW > 0 && lastH > 0) {
        stageW.value = lastW;
        stageH.value = lastH;
      }
    };
    zumaResizeObserver = new ResizeObserver(() => syncSize());
    zumaResizeObserver.observe(canvas);
    syncSize();
    requestAnimationFrame(() => syncSize());
  }
  animFrame = requestAnimationFrame(renderLoop);
});

onUnmounted(() => {
  if (zumaResizeObserver) {
    zumaResizeObserver.disconnect();
    zumaResizeObserver = undefined;
  }
  if (animFrame) cancelAnimationFrame(animFrame);
  if (memAutoTimerZuma) {
    clearTimeout(memAutoTimerZuma);
    memAutoTimerZuma = undefined;
  }
});
</script>

<template>
  <section class="zuma">
    <div class="zuma-bar">
      <div>
        <span class="zuma-title">🌀 祖玛消除</span>
        <span v-if="subjectCode" class="zuma-sub small muted">炮口单词打中对应球才消除，打错则球数增加。</span>
      </div>
    </div>

    <div class="zuma-field">
      <div class="zuma-bar-top">
        <div class="zuma-current-subject small">
          当前科目：<strong>{{ subjectCode || '未选择' }}</strong>
          <span class="muted">（{{ words.length }} 个词条）</span>
        </div>
        <div class="zuma-look">
          <span class="small">炮口单词：</span>
          <strong v-if="barrelWord">{{ barrelWord.term_en }}</strong>
          <span v-else class="muted">未开始</span>
          <span v-if="barrelWord" class="small muted">{{ zhOf(barrelWord) }}</span>
        </div>
        <div class="zuma-scores">
          <div><strong>{{ score }}</strong><span class="small muted">得分</span></div>
          <div><strong class="zuma-miss">{{ missCount }}</strong><span class="small muted">错（球增）</span></div>
          <div><strong>{{ bundledCount }}</strong><span class="small muted">组</span></div>
        </div>
        <div class="zuma-controls">
          <button
            v-if="!running && !gameOver"
            class="btn primary"
            type="button"
            :disabled="loading || words.length < MIN_WORDS"
            @click="startGame"
          >开始</button>
          <button
            v-else-if="running && !ended && !paused"
            class="btn ghost"
            type="button"
            @click="pauseGame"
          >暂停</button>
          <button
            v-else-if="running && paused && !ended"
            class="btn ghost"
            type="button"
            @click="resumeGame"
          >继续</button>
          <button
            v-if="running || ended"
            class="btn ghost danger"
            type="button"
            @click="endGame"
          >结束</button>
          <button
            v-if="gameOver"
            class="btn primary"
            type="button"
            :disabled="loading || words.length < MIN_WORDS"
            @click="startGame"
          >重新开始</button>
        </div>
      </div>
      <p v-if="error" class="badge bad">{{ error }}</p>

      <div id="zuma-stage" class="zuma-stage" @mousemove="onCanvasMouse" @click="onCanvasClick">
        <canvas></canvas>
        <div v-if="!subjectCode" class="zuma-hint">
          <span class="small muted">选好上方科目后点开始。</span>
        </div>
        <div v-else-if="words.length < MIN_WORDS" class="zuma-hint">
          <span class="small muted">
            该科目可用词汇不足（至少需要 {{ MIN_WORDS }} 个带中文释义的词条）
          </span>
        </div>
        <div v-else-if="ended && gameOver" class="zuma-hint">
          <span class="small muted">游戏已结束，得点右侧「重新开始」</span>
        </div>
        <div v-else-if="paused" class="zuma-hint">
          <span class="small muted">已暂停</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.zuma {
  width: 100%;
  margin: 0 auto;
}

.zuma-bar {
  margin-bottom: 14px;
}

.zuma-title {
  font-size: 1.2rem;
}

.zuma-field {
  display: flex;
  flex-direction: column;
  gap: 10px;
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

.zuma-bar-top .zuma-look {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 6px;
  font-size: 0.9rem;
}

.zuma-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.zuma-field-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  min-width: 200px;
}

.zuma-current-subject {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #f3f6f7;
  font-size: 0.9rem;
}

.zuma-look strong {
  font-size: 1.15rem;
  color: var(--brand, #1f5f66);
}

.zuma-scores {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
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

.zuma-miss {
  color: #b91c1c;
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
}

.zuma-stage canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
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
