/** WebCrypto 封装：PBKDF2 密码哈希、HMAC 会话签名、AES-GCM 加密 API Key。Worker 仅做这些轻量 I/O 级运算。 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomHex(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(input)));
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

export async function pbkdf2Hash(password: string, saltHex: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromHex(saltHex), iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return toHex(bits);
}

async function importAesKey(secretB64: string): Promise<CryptoKey> {
  const raw = fromBase64(secretB64);
  if (raw.byteLength !== 32) throw new Error('LLM_KEY_SECRET 必须是 32 字节的 base64 字符串');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** 返回 base64(iv | ciphertext)，用于 llm_providers.api_key_enc */
export async function aesGcmEncrypt(secretB64: string, plaintext: string): Promise<string> {
  const key = await importAesKey(secretB64);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext)));
  const merged = new Uint8Array(iv.length + cipher.length);
  merged.set(iv, 0);
  merged.set(cipher, iv.length);
  return toBase64(merged);
}

export async function aesGcmDecrypt(secretB64: string, payload: string): Promise<string> {
  const key = await importAesKey(secretB64);
  const merged = fromBase64(payload);
  const iv = merged.slice(0, 12);
  const cipher = merged.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return decoder.decode(plain);
}

/** 后台只显示掩码，禁止回显明文（AGENT_NOTES 3.5） */
export function maskKey(apiKey: string): string {
  const value = apiKey.trim();
  if (value.length <= 8) return '***';
  return `${value.slice(0, 3)}***${value.slice(-4)}`;
}
