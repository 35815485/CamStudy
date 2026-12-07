import { describe, expect, it } from 'vitest';
import { aesGcmDecrypt, aesGcmEncrypt, maskKey, pbkdf2Hash, randomHex } from '../src/lib/crypto';

describe('密码与密钥处理', () => {
  it('PBKDF2 同盐同密码结果稳定，不同盐不同', async () => {
    const salt = randomHex(16);
    const a = await pbkdf2Hash('CamStudy@2026', salt, 1000);
    const b = await pbkdf2Hash('CamStudy@2026', salt, 1000);
    const c = await pbkdf2Hash('CamStudy@2026', randomHex(16), 1000);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });

  it('API Key AES-GCM 加解密可逆且每次密文不同', async () => {
    const secret = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');
    const cipher1 = await aesGcmEncrypt(secret, 'sk-live-1234567890');
    const cipher2 = await aesGcmEncrypt(secret, 'sk-live-1234567890');
    expect(cipher1).not.toBe(cipher2);
    expect(cipher1).not.toContain('sk-live');
    expect(await aesGcmDecrypt(secret, cipher1)).toBe('sk-live-1234567890');
  });

  it('错误密钥无法解密', async () => {
    const secret = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');
    const other = Buffer.from(new Uint8Array(32).fill(9)).toString('base64');
    const cipher = await aesGcmEncrypt(secret, 'sk-live-1234567890');
    await expect(aesGcmDecrypt(other, cipher)).rejects.toBeTruthy();
  });

  it('掩码不泄露完整 Key', () => {
    expect(maskKey('sk-live-abcdef123456')).toBe('sk-***3456');
    expect(maskKey('short')).toBe('***');
  });
});
