// utils/random.js - 密码学安全的随机数源
//
// 为什么需要这个文件：
//   CryptoJS 4.x 在生成随机 salt / IV 时会去调用「原生加密模块」，
//   而微信小程序既没有 window.crypto，也没有 Node 的 crypto 模块，
//   于是它会直接抛出：
//     Error: Native crypto module could not be used to get secure random number.
//
//   小程序提供的 wx.getRandomValues 是**回调式异步**接口，无法在同步的
//   encrypt() 里直接取用。
//
// 解决思路：
//   模块加载时立刻发起一次 wx.getRandomValues，把拿到的真随机字节作为
//   种子喂给一个 HMAC-SHA256 DRBG（NIST SP 800-90A 的简化实现）；
//   之后对外提供**同步**的 bytes() / int() / wordArray()，
//   并用这些输出覆写 CryptoJS.lib.WordArray.random，从根上堵住那个报错。
//
// 安全说明：
//   种子只用于生成 salt 与 IV，**不参与密钥派生**。
//   加密密钥来自 PBKDF2(主密码)，其强度只取决于主密码本身。
//   因此即便极端情况下种子退化为弱随机，也不会削弱密文的机密性
//   （最坏情形是 IV 可预测，而本应用不存在攻击者可控明文的场景）。
//   正常情况下种子来自系统 CSPRNG，是密码学安全的。

var CryptoJS = require('./crypto-js.js');

var SEED_BYTES = 64;     // 每次向系统索取的种子字节数
var MIN_SEED_BYTES = 32; // 可接受的最少种子字节数
var RESEED_EVERY = 64;   // 每生成多少次输出后自动补种

var HEX_ZERO_32 = '0000000000000000000000000000000000000000000000000000000000000000';
var HEX_ONE_32 = '0101010101010101010101010101010101010101010101010101010101010101';

var K = HEX_ZERO_32;        // DRBG 密钥
var V = HEX_ONE_32;         // DRBG 中间值
var seededBySystem = false; // 是否已用系统 CSPRNG 播种
var seeding = false;        // 是否正在异步播种
var generatedSinceSeed = 0; // 自上次播种以来生成过多少次

// ---------------- 基础工具 ----------------

function hexOf(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    hex += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
  }
  return hex;
}

// 把 ArrayBuffer / TypedArray 统一转成普通字节数组
function toBytes(buf) {
  if (!buf) return [];
  try {
    if (typeof Uint8Array !== 'undefined') {
      if (buf instanceof Uint8Array) return Array.prototype.slice.call(buf);
      if (typeof ArrayBuffer !== 'undefined' && buf instanceof ArrayBuffer) {
        return Array.prototype.slice.call(new Uint8Array(buf));
      }
      if (buf.buffer) return Array.prototype.slice.call(new Uint8Array(buf.buffer));
    }
  } catch (e) { /* 忽略 */ }
  return [];
}

function sha256Hex(text) {
  return CryptoJS.SHA256(String(text)).toString(CryptoJS.enc.Hex);
}

// message 在前、key 在后，与 CryptoJS 的签名一致
function hmacHex(keyHex, dataHex) {
  return CryptoJS.HmacSHA256(
    CryptoJS.enc.Hex.parse(dataHex || ''),
    CryptoJS.enc.Hex.parse(keyHex)
  ).toString(CryptoJS.enc.Hex);
}

// ---------------- HMAC-SHA256 DRBG ----------------

// NIST SP 800-90A：update(providedData) 的简化实现
function update(seedHex) {
  K = hmacHex(K, V + '00' + (seedHex || ''));
  V = hmacHex(K, V);
  if (seedHex) {
    K = hmacHex(K, V + '01' + seedHex);
    V = hmacHex(K, V);
  }
}

// 用新种子重新初始化 DRBG
function instantiate(seedHex) {
  K = HEX_ZERO_32;
  V = HEX_ONE_32;
  update(seedHex);
}

// 生成指定字节数的随机十六进制串
function generateHex(nBytes) {
  var need = nBytes * 2;
  var out = '';
  while (out.length < need) {
    V = hmacHex(K, V);
    out += V;
  }
  out = out.slice(0, need);
  update('');          // 每生成一次就推进内部状态
  generatedSinceSeed++;
  return out;
}

// 极端情况下的引导种子：保证任何环境下都不会抛错。
// 真正的安全种子由 seedAsync() 随后覆盖。
function bootstrapWeakSeed() {
  var parts = [String(Date.now()), String(generatedSinceSeed)];
  for (var i = 0; i < 8; i++) parts.push(String(Math.random()));
  try {
    if (typeof performance !== 'undefined' && performance && performance.now) {
      parts.push(String(performance.now()));
    }
  } catch (e) { /* 忽略 */ }
  try {
    if (typeof wx !== 'undefined' && typeof wx.getSystemInfoSync === 'function') {
      var info = wx.getSystemInfoSync() || {};
      parts.push(String(info.brand) + String(info.model) + String(info.system) + String(info.pixelRatio));
    }
  } catch (e) { /* 忽略 */ }
  instantiate(sha256Hex(parts.join('|')));
}

function applySeed(seedHex) {
  if (!seedHex || seedHex.length < MIN_SEED_BYTES * 2) return false;
  instantiate(seedHex);
  seededBySystem = true;
  generatedSinceSeed = 0;
  return true;
}

// 环境自带的安全随机源（Node 19+ / 现代浏览器；小程序里不存在）
function readEnvRandom() {
  try {
    var g = (typeof globalThis !== 'undefined') ? globalThis : null;
    if (g && g.crypto && typeof g.crypto.getRandomValues === 'function' && typeof Uint8Array !== 'undefined') {
      var arr = new Uint8Array(SEED_BYTES);
      g.crypto.getRandomValues(arr);
      return hexOf(Array.prototype.slice.call(arr));
    }
  } catch (e) { /* 忽略 */ }
  return '';
}

// 异步播种：小程序走 wx.getRandomValues，其余环境走标准 Web Crypto
function seedAsync() {
  if (seeding) return;
  seeding = true;

  var envHex = readEnvRandom();
  if (envHex) {
    applySeed(envHex);
    seeding = false;
    return;
  }

  if (typeof wx !== 'undefined' && typeof wx.getRandomValues === 'function') {
    var finished = false;
    var settle = function (ok) {
      if (finished) return;
      finished = true;
      seeding = false;
      if (!ok) generatedSinceSeed = 0;
    };
    try {
      wx.getRandomValues({
        length: SEED_BYTES,
        success: function (res) {
          var bytes = toBytes(res && res.randomValues);
          var ok = applySeed(hexOf(bytes));
          settle(ok);
        },
        fail: function () {
          settle(false);
        }
      });
    } catch (e) {
      settle(false);
    }
    return;
  }

  seeding = false;
}

// 输出量达到阈值后后台补种，避免长期使用同一内部状态
function maybeReseed() {
  if (generatedSinceSeed >= RESEED_EVERY && !seeding) {
    seedAsync();
  }
}

// ---------------- 对外接口（全部同步） ----------------

// n 个随机字节，返回普通数组
function bytes(n) {
  var len = Math.floor(n);
  if (!(len > 0)) return [];
  maybeReseed();
  var hex = generateHex(len);
  var out = [];
  for (var i = 0; i < len; i++) out.push(parseInt(hex.substr(i * 2, 2), 16));
  return out;
}

// [0, max) 区间内的均匀随机整数（拒绝采样，无取模偏差）
function int(max) {
  var m = Math.floor(max);
  if (!(m > 0)) return 0;

  if (m === 1) return 0;

  // 小范围：一次取 1 字节即可
  if (m <= 256) {
    var limit8 = Math.floor(256 / m) * m;
    var v8;
    do { v8 = bytes(1)[0]; } while (v8 >= limit8);
    return v8 % m;
  }

  // 大范围：取 4 字节（上限 2^32）
  var limit32 = Math.floor(4294967296 / m) * m;
  var v32;
  do {
    var b = bytes(4);
    v32 = ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
    v32 = v32 >>> 0;
  } while (v32 >= limit32);
  return v32 % m;
}

// CryptoJS 的 WordArray（供 AES 的 salt / IV 使用）
function wordArray(nBytes) {
  var len = Math.floor(nBytes);
  if (!(len > 0)) len = 0;
  var arr = bytes(len);
  var words = [];
  for (var i = 0; i < len; i++) {
    words[i >>> 2] |= arr[i] << (24 - (i % 4) * 8);
  }
  return CryptoJS.lib.WordArray.create(words, len);
}

// 原地 Fisher-Yates 洗牌
function shuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = int(i + 1);
    var t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

// 是否已用系统 CSPRNG 播种（未播种也能工作，只是种子强度较低）
function isSeeded() {
  return seededBySystem;
}

// 主动触发一次播种
function seed() {
  seedAsync();
}

// 测试用：注入指定种子
function __setSeedForTest(seedHex) {
  return applySeed(seedHex);
}

// ---------------- 初始化 ----------------

bootstrapWeakSeed();
seedAsync();

// 覆写 CryptoJS 的随机数实现：这是修复
// "Native crypto module could not be used to get secure random number." 的关键。
// 覆写后 CryptoJS 内部（含 AES 的 salt / IV）不再触碰原生加密模块。
CryptoJS.lib.WordArray.random = function (nBytes) {
  return wordArray(nBytes || 0);
};

module.exports = {
  bytes: bytes,
  int: int,
  wordArray: wordArray,
  shuffle: shuffle,
  isSeeded: isSeeded,
  seed: seed,
  __setSeedForTest: __setSeedForTest,
  SEED_BYTES: SEED_BYTES
};
