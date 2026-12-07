#!/usr/bin/env node
/**
 * 开发用音频夹具：生成 0.5 秒合成音 mp3 → 上传本地 R2 → 给 v_0580_gradient 设置 audio_r2_key。
 * 用途仅为验证「mp3 优先播放」链路；生产种子不含任何音频，音频由阶段 4 的 TTS 流程生成。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mp3Encoder } from '@breezystack/lamejs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(root, 'apps', 'api');
const configHome = path.join(root, '.wrangler-config');
const tmpDir = path.join(configHome, 'tmp');
mkdirSync(tmpDir, { recursive: true });

const sampleRate = 44100;
const durationSec = 0.5;
const samples = Math.floor(sampleRate * durationSec);
const pcm = new Int16Array(samples);
for (let i = 0; i < samples; i += 1) {
  const amplitude = 0.25 * 32767 * (1 - i / samples);
  pcm[i] = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
}

const encoder = new Mp3Encoder(1, sampleRate, 64);
const chunks = [];
const blockSize = 1152;
for (let offset = 0; offset < pcm.length; offset += blockSize) {
  const block = pcm.subarray(offset, offset + blockSize);
  const buffer = encoder.encodeBuffer(block);
  if (buffer.length > 0) chunks.push(Buffer.from(buffer));
}
const end = encoder.flush();
if (end.length > 0) chunks.push(Buffer.from(end));

const mp3 = Buffer.concat(chunks);
const mp3Path = path.join(tmpDir, 'gradient.mp3');
writeFileSync(mp3Path, mp3);
console.log(`已生成测试音频：${mp3Path}（${mp3.length} 字节）`);

const env = { ...process.env, XDG_CONFIG_HOME: configHome };
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const run = (args) => {
  const result = spawnSync(npx, args, { cwd: apiDir, stdio: 'inherit', shell: process.platform === 'win32', env });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

run(['wrangler', 'r2', 'object', 'put', 'camstudy-media/audio/0580/gradient.mp3', '--file', mp3Path, '--content-type', 'audio/mpeg', '--local']);

const sqlFile = path.join(tmpDir, 'audio-fixture.sql');
writeFileSync(
  sqlFile,
  `UPDATE vocabulary SET audio_r2_key = 'audio/0580/gradient.mp3', audio_status = 'ready', updated_at = datetime('now') WHERE id = 'v_0580_gradient';\n`,
  'utf8',
);
run(['wrangler', 'd1', 'execute', 'camstudy', '--local', '--file', sqlFile]);
console.log('本地 R2 与 D1 已写入测试音频夹具（仅开发环境）');
