// utils/crypto.js - 密码库加密工具
// 方案：PBKDF2(SHA-256) 派生密钥 + AES-256-CBC 加密 + HMAC-SHA256 完整性校验
// 密文自包含格式：PV1.<base64 salt>.<base64 iv>.<base64 密文>.<base64 校验值>
// 说明：本文件不依赖 wx API，可脱离小程序环境单独测试。
//
// 注意：随机数一律走 utils/random.js，不要直接调用 CryptoJS.lib.WordArray.random。
// CryptoJS 4.x 的原生实现在小程序里会抛
// "Native crypto module could not be used to get secure random number."，
// random.js 已用 wx.getRandomValues 播种的 DRBG 覆写了该实现。

const CryptoJS = require('./crypto-js.js');
const Random = require('./random.js');

const MAGIC = 'PV1';
const ITERATIONS = 10000;   // PBKDF2 迭代次数
const SALT_BYTES = 16;
const IV_BYTES = 16;
const WORD_SIZE = 256 / 32; // 每个 Word 32 位
const KEY_WORDS = WORD_SIZE * 2; // 64 字节密钥材料 -> 32B 加密密钥 + 32B 校验密钥
const CACHE_LIMIT = 8;      // 派生密钥缓存上限，避免反复跑 PBKDF2

// 派生密钥缓存：同一个 salt + 同一个主密码只算一次 PBKDF2
const keyCache = {};

function cacheKeyOf(password, saltB64) {
  return saltB64 + '|' + CryptoJS.SHA256(String(password)).toString();
}

// 派生「加密密钥」与「校验密钥」（带缓存）
function deriveKeys(password, salt, saltB64) {
  const ck = cacheKeyOf(password, saltB64);
  if (keyCache[ck]) return keyCache[ck];

  const material = CryptoJS.PBKDF2(String(password), salt, {
    keySize: KEY_WORDS,
    iterations: ITERATIONS,
    hasher: CryptoJS.algo.SHA256
  });
  const hex = material.toString(CryptoJS.enc.Hex);
  const keys = {
    encKey: CryptoJS.enc.Hex.parse(hex.slice(0, 64)),
    macKey: CryptoJS.enc.Hex.parse(hex.slice(64, 128))
  };

  const keysInCache = Object.keys(keyCache);
  if (keysInCache.length >= CACHE_LIMIT) {
    keysInCache.forEach(k => { delete keyCache[k]; });
  }
  keyCache[ck] = keys;
  return keys;
}

// 清空密钥缓存（锁定密码库时调用）
function clearKeyCache() {
  Object.keys(keyCache).forEach(k => { delete keyCache[k]; });
}

// 计算完整性校验值（覆盖 IV 与密文，防止篡改/错密码静默解出乱码）
function computeMac(ivB64, cipherB64, macKey) {
  return CryptoJS.HmacSHA256(ivB64 + '|' + cipherB64, macKey).toString(CryptoJS.enc.Base64);
}

// 取出密文中的 salt（base64），用于复用同一个 salt 以命中密钥缓存
function getSalt(blob) {
  if (typeof blob !== 'string') return '';
  const parts = blob.split('.');
  return parts.length === 5 && parts[0] === MAGIC ? parts[1] : '';
}

// 加密：对象或字符串 -> 自包含密文字符串
// saltB64 可选：传入已有 salt 可复用密钥缓存（同一密码库内保存数据时用）
function encrypt(data, password, saltB64) {
  const plaintext = typeof data === 'string' ? data : JSON.stringify(data);
  const salt = saltB64 ? CryptoJS.enc.Base64.parse(saltB64) : Random.wordArray(SALT_BYTES);
  const effectiveSaltB64 = saltB64 || salt.toString(CryptoJS.enc.Base64);
  const iv = Random.wordArray(IV_BYTES);
  const { encKey, macKey } = deriveKeys(password, salt, effectiveSaltB64);

  const cipher = CryptoJS.AES.encrypt(plaintext, encKey, {
    iv: iv,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7
  });

  const ivB64 = iv.toString(CryptoJS.enc.Base64);
  const cipherB64 = cipher.ciphertext.toString(CryptoJS.enc.Base64);
  const mac = computeMac(ivB64, cipherB64, macKey);

  return [MAGIC, effectiveSaltB64, ivB64, cipherB64, mac].join('.');
}

// 解密：失败（密码错误 / 数据损坏 / 篡改）统一返回空字符串
function decrypt(blob, password) {
  try {
    if (!blob || typeof blob !== 'string') return '';
    const parts = blob.split('.');
    if (parts.length !== 5 || parts[0] !== MAGIC) return '';

    const saltB64 = parts[1];
    const salt = CryptoJS.enc.Base64.parse(saltB64);
    const iv = CryptoJS.enc.Base64.parse(parts[2]);
    const cipherB64 = parts[3];
    const mac = parts[4];

    const { encKey, macKey } = deriveKeys(password, salt, saltB64);
    if (computeMac(parts[2], cipherB64, macKey) !== mac) return '';

    const decrypted = CryptoJS.AES.decrypt(
      { ciphertext: CryptoJS.enc.Base64.parse(cipherB64) },
      encKey,
      { iv: iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }
    );
    return decrypted.toString(CryptoJS.enc.Utf8);
  } catch (e) {
    return '';
  }
}

// 判断字符串是否为本站加密格式
function isEncryptedBlob(text) {
  return typeof text === 'string' && text.indexOf(MAGIC + '.') === 0;
}

// 生成随机字符串（用密码学安全随机源，不再使用 Math.random）
function randomString(length, chars) {
  const pool = chars || 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let result = '';
  const len = pool.length;
  for (let i = 0; i < length; i++) {
    result += pool.charAt(Random.int(len));
  }
  return result;
}

module.exports = {
  encrypt,
  decrypt,
  isEncryptedBlob,
  getSalt,
  clearKeyCache,
  randomString,
  MAGIC,
  ITERATIONS
};
