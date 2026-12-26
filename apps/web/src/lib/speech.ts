/**
 * 发音：严格按 AGENT_NOTES 第 5 节顺序
 *   ① 有 mp3（audio_r2_key 已就绪，经 Worker 代理）→ 播 mp3
 *   ② 无 mp3 / 加载超时 / 播放失败 → Web Speech API（voice 优先 en-GB）
 *   ③ 都不可用 → 静默，不报错
 * 全局单实例：每次发音前先 stop 掉上一条（Audio 与 Speech 都停），禁止叠音。
 *
 * 整句朗读同样走 speak(): 传 text + audioUrl=null 就只走 Web Speech。
 */

export type SpeakResult = 'mp3' | 'speech' | 'silent';

let currentAudio: HTMLAudioElement | null = null;
let generation = 0;

/** 停掉当前音频与语音合成，并让正在等待播放的调用失效 */
export function stopSpeaking(): void {
  generation += 1;
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {
      // 忽略
    }
    currentAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function playMp3(url: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    audio.preload = 'auto';
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        audio.pause();
      } catch {
        // 忽略
      }
      reject(new Error('audio-timeout'));
    }, timeoutMs);

    audio.addEventListener('playing', () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    });
    audio.addEventListener('ended', () => {
      if (currentAudio === audio) currentAudio = null;
    });
    audio.addEventListener('error', () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error('audio-error'));
    });

    currentAudio = audio;
    void audio.play().catch((error: unknown) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error('audio-play-failed'));
    });
  });
}

/** 女声优先：浏览器本地语音没有统一性别字段，用已知女声名 / Female 关键字判断 */
const FEMALE_HINTS = ['female', 'sonia', 'libby', 'hazel', 'maisie', 'serena', 'kate', 'stephanie', 'zira', 'aria', 'jenny', 'susan', 'samantha', 'victoria'];
/** 已知男声名：尽量不选，避免默认落到男声 */
const MALE_HINTS = ['male', 'guy', 'ryan', 'george', 'daniel', 'david', 'mark', 'arthur', 'oliver', 'thomas', 'william', 'james', 'eric', 'andrew', 'brian', 'christopher', 'roger', 'steffan'];
function looksFemale(voice: SpeechSynthesisVoice): boolean {
  const name = voice.name.toLowerCase();
  // female 里含 male，先判断女声
  if (name.includes('female')) return true;
  if (MALE_HINTS.some((hint) => name.includes(hint))) return false;
  return FEMALE_HINTS.some((hint) => name.includes(hint));
}
function pickEnGbVoice(): SpeechSynthesisVoice | null {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const enGb = voices.filter((voice) => voice.lang === 'en-GB');
  const enGbFemale = enGb.find(looksFemale);
  if (enGbFemale) return enGbFemale;
  const enAny = voices.filter((voice) => voice.lang.toLowerCase().startsWith('en'));
  const enFemale = enAny.find(looksFemale);
  // 英式女声 → 任意英文女声 → 英式（含男声）→ 任意英文
  return enFemale ?? enGb[0] ?? enAny[0] ?? null;
}

/** Chrome 等浏览器会在第一次调用前异步加载语音列表；没有就等一小段时间再取 */
export function ensureVoicesLoaded(): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return Promise.resolve();
  const synth = window.speechSynthesis;
  if (synth.getVoices().length > 0) return Promise.resolve();
  return new Promise((resolve) => {
    let tries = 0;
    const tick = () => {
      if (synth.getVoices().length > 0 || tries >= 20) resolve();
      else if (++tries <= 20) window.setTimeout(tick, 50);
    };
    synth.addEventListener('voiceschanged', tick, { once: true });
    window.setTimeout(tick, 50);
  });
}

function speakWithWebSpeech(text: string, rate: number): SpeakResult {
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return 'silent';
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  utterance.rate = rate;
  const voice = pickEnGbVoice();
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
  return 'speech';
}

/**
 * @param text 要朗读的文本。整句朗读传完整句子，词条朗读只传单词。
 * @param audioUrl 词条 mp3 代理地址；整句朗读传 null（不预生成整句 mp3）。
 */
export async function speak(text: string, audioUrl?: string | null, rate = 1): Promise<SpeakResult> {
  stopSpeaking();
  const token = generation;
  if (audioUrl) {
    try {
      await playMp3(audioUrl, 1500);
      return 'mp3';
    } catch {
      if (token !== generation) return 'silent';
      // 落到 Web Speech
    }
  }
  if (token !== generation) return 'silent';
  // 先等浏览器语音列表加载完，否则第一次会落到系统默认（常常是男声）
  await ensureVoicesLoaded();
  if (token !== generation) return 'silent';
  return speakWithWebSpeech(text, rate);
}