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
//   随机数用于 salt、IV、生成密码等敏感操作；系统安全随机源未就绪时
//   拒绝生成，而不是退回到 Math.random。

var CryptoJS = require('./crypto-js.js');

var SEED_BYTES = 64;     // 每次向系统索取的种子字节数
var MIN_SEED_BYTES = 32; // 可接受的最少种子字节数
var RESEED_EVERY = 64;   // 每生成多少次输出后自动补种

var HEX_ZERO_32 = '0000000000000000000000000000000000000000000000000000000000000000';
var HEX_ONE_32 = '0101010101010101010101010101010101010101010101010101010101010101';

var K = HEX_ZERO_32;        // DRBG 密钥
var V = HEX_ONE_32;         // DRBG 中间值
var seededBySystem = false; // 是否已用系统 CSPRNG 播种
var seeding = null;         // 多个调用方共享同一次系统随机数请求
var SEED_TIMEOUT_MS = 3000;
var generatedSinceSeed = 0; // 自上次播种以来生成过多少次

// ---------------- 基础工具 ----------------

function hexOf(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    hex += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
  }
  return hex;
}

// 微信桥接层可能在另一个 JS 上下文创建 ArrayBuffer，不能只用 instanceof。
function toBytes(buf) {
  if (!buf || buf.byteLength !== SEED_BYTES) return [];
  if (ArrayBuffer.isView(buf)) {
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (Object.prototype.toString.call(buf) === '[object ArrayBuffer]') return new Uint8Array(buf);
  return [];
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

// 初始化成功后才允许同步读取随机数。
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
  if (seeding) return seeding;
  var resolveSeed;
  var request = new Promise(function (resolve) { resolveSeed = resolve; });
  seeding = request;
  var timer = setTimeout(function () { finish(''); }, SEED_TIMEOUT_MS);

  function finish(hex) {
    // 超时后迟到的回调不能覆盖后续请求的状态。
    if (seeding !== request) return;
    clearTimeout(timer);
    var ok = false;
    try { ok = applySeed(hex); } catch (e) { /* 保持未就绪 */ }
    if (!ok) generatedSinceSeed = 0;
    seeding = null;
    resolveSeed(ok);
  }

  try {
    var envHex = readEnvRandom();
    if (envHex) {
      finish(envHex);
    } else if (typeof wx !== 'undefined' && typeof wx.getRandomValues === 'function') {
      wx.getRandomValues({
        length: SEED_BYTES,
        success: function (res) {
          try { finish(hexOf(toBytes(res && res.randomValues))); }
          catch (e) { finish(''); }
        },
        fail: function () { finish(''); }
      });
    } else {
      finish('');
    }
  } catch (e) {
    finish('');
  }
  return request;
}

// 首次生成时等待预取完成，失败时自动再试一次。后台补种不阻塞已有调用。
function ready() {
  if (seededBySystem) return Promise.resolve(true);
  return seedAsync().then(function (ok) {
    return ok || seededBySystem || seedAsync();
  });
}

// 输出量达到阈值后后台补种，避免长期使用同一内部状态
function maybeReseed() {
  if (generatedSinceSeed >= RESEED_EVERY && !seeding) {
    seedAsync();
  }
}

// ---------------- 同步取值接口 ----------------

// n 个随机字节，返回普通数组
function bytes(n) {
  var len = Math.floor(n);
  if (!(len > 0)) return [];
  if (!seededBySystem) {
    seedAsync();
    if (!seededBySystem) throw new Error('Secure randomness is not ready');
  }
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

// 是否已用系统 CSPRNG 播种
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
  ready: ready,
  seed: seed,
  __setSeedForTest: __setSeedForTest,
  SEED_BYTES: SEED_BYTES
};
