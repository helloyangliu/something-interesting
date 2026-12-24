// utils/password.js - 密码生成与强度评估工具
// 本文件不依赖 wx API，可脱离小程序环境单独测试。

// 随机数走密码学安全源（wx.getRandomValues 播种的 DRBG）
var Random = require('./random.js');

var CHARSETS = {
  uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lowercase: 'abcdefghijklmnopqrstuvwxyz',
  numbers: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.<>?'
};

// 容易看错/抄错的字符：大写 I、小写 l、数字 1、大写 O、数字 0、小写 o
var AMBIGUOUS = 'Il1O0o';

// 常见弱密码（用于安全检查）
var COMMON_PASSWORDS = [
  '123456', '12345678', '123456789', '1234567890', '111111', '000000', '666666', '888888', '88888888',
  'password', 'password1', 'passw0rd', 'p@ssword', 'qwerty', 'qwerty123', 'abc123', 'abcd1234',
  'admin', 'admin123', 'root', 'letmein', 'welcome', 'iloveyou', 'monkey', 'dragon', 'sunshine',
  'woaini', 'woaini1314', '5201314', 'a123456', '123456a', 'qwe123', 'asdfgh', 'zxcvbnm', '1qaz2wsx'
];

// 生成密码时用到的随机数
function randomInt(max) {
  if (max <= 0) return 0;
  return Random.int(max);
}

// Fisher-Yates 洗牌
function shuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = randomInt(i + 1);
    var t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

// 去掉易混淆字符
function stripAmbiguous(str) {
  var result = '';
  for (var i = 0; i < str.length; i++) {
    if (AMBIGUOUS.indexOf(str.charAt(i)) === -1) result += str.charAt(i);
  }
  return result;
}

// 构建各字符类别的字符池
function buildPools(options) {
  var opts = options || {};
  var excludeAmbiguous = !!opts.excludeAmbiguous;
  var pools = [];
  var enabled = [];

  // 顺序固定，保证「至少各出现一次」可复现
  var order = ['uppercase', 'lowercase', 'numbers', 'symbols'];
  for (var i = 0; i < order.length; i++) {
    var key = order[i];
    if (opts[key]) {
      var chars = CHARSETS[key];
      if (excludeAmbiguous) chars = stripAmbiguous(chars);
      if (chars.length > 0) {
        enabled.push(key);
        pools.push(chars);
      }
    }
  }

  // 一个都没选：兜底用字母
  if (pools.length === 0) {
    enabled.push('lowercase');
    pools.push(excludeAmbiguous ? stripAmbiguous(CHARSETS.lowercase) : CHARSETS.lowercase);
  }

  return { pools: pools, enabled: enabled };
}

// 生成随机密码
// options: { uppercase, lowercase, numbers, symbols, excludeAmbiguous, requireEach }
//   requireEach 默认 true：保证每个已选字符类别至少出现一次
function generatePassword(length, options) {
  var opts = options || {};
  var len = parseInt(length, 10);
  if (isNaN(len) || len < 1) len = 12;
  if (len > 128) len = 128;

  var built = buildPools(opts);
  var pools = built.pools;
  var allChars = pools.join('');
  var requireEach = opts.requireEach !== false;

  var result = [];

  if (requireEach) {
    // 长度不够时，随机挑选可容纳的类别
    var guaranteeIndexes = [];
    for (var i = 0; i < pools.length; i++) guaranteeIndexes.push(i);
    shuffle(guaranteeIndexes);
    var guaranteeCount = Math.min(pools.length, len);
    for (var k = 0; k < guaranteeCount; k++) {
      var pool = pools[guaranteeIndexes[k]];
      result.push(pool.charAt(randomInt(pool.length)));
    }
  }

  while (result.length < len) {
    result.push(allChars.charAt(randomInt(allChars.length)));
  }

  // 只打乱前 len 个（result 长度可能小于 len 的极端情况已由上面补齐）
  shuffle(result);
  return result.slice(0, len).join('');
}

// 密码使用到的字符类别
function getCharClasses(password) {
  return {
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    numbers: /[0-9]/.test(password),
    symbols: /[^A-Za-z0-9]/.test(password)
  };
}

// 是否常见弱密码
function isCommonPassword(password) {
  if (!password) return false;
  var lower = String(password).toLowerCase();
  if (COMMON_PASSWORDS.indexOf(lower) > -1) return true;
  // 纯重复字符，例如 aaaaaa / 111111
  if (/^(.)\1+$/.test(lower)) return true;
  // 纯连续序列，例如 123456 / abcdef
  if (/^(0123456789|9876543210|abcdefghij|jihgfedcba)/.test(lower) && lower.length >= 6) return true;
  return false;
}

// 评估密码强度
// 返回 { level, color, text, percent, entropy }
function checkPasswordStrength(password) {
  var pwd = password || '';
  if (!pwd) {
    return { level: 'none', color: '#6a6a7a', text: '—', percent: 0, entropy: 0 };
  }

  var classes = getCharClasses(pwd);
  var poolSize = 0;
  if (classes.lowercase) poolSize += 26;
  if (classes.uppercase) poolSize += 26;
  if (classes.numbers) poolSize += 10;
  if (classes.symbols) poolSize += 33;
  if (poolSize === 0) poolSize = 26;

  // 熵（bit）：长度 × log2(字符池)
  var entropy = pwd.length * (Math.log(poolSize) / Math.LN2);

  // 扣分项
  if (/^(.)\1+$/.test(pwd)) entropy = Math.min(entropy, 12);           // 全重复
  if (/(012|123|234|345|456|567|678|789|890|abc|bcd|cde)/i.test(pwd)) entropy -= 8; // 连续序列
  if (/^(19|20)\d{2}/.test(pwd)) entropy -= 4;                          // 以年份开头
  if (/^\d+$/.test(pwd)) entropy -= 6;                                  // 纯数字
  if (isCommonPassword(pwd)) entropy = Math.min(entropy, 8);            // 常见弱密码

  if (entropy < 0) entropy = 0;

  var level, color, text, percent;
  if (entropy < 36) {
    level = 'weak'; color = '#e94560'; text = '弱'; percent = 25;
  } else if (entropy < 60) {
    level = 'medium'; color = '#ffa500'; text = '中'; percent = 50;
  } else if (entropy < 90) {
    level = 'strong'; color = '#4ade80'; text = '强'; percent = 75;
  } else {
    level = 'very-strong'; color = '#22c55e'; text = '非常强'; percent = 100;
  }

  return {
    level: level,
    color: color,
    text: text,
    percent: percent,
    entropy: Math.round(entropy)
  };
}

// 常用场景预设：按「要求」直接生成对应类型的密码
var PRESETS = [
  { id: 'strong', name: '高安全', desc: '20 位 · 全字符集', icon: '🛡️',
    length: 20, uppercase: true, lowercase: true, numbers: true, symbols: true, excludeAmbiguous: false },
  { id: 'standard', name: '标准', desc: '16 位 · 全字符集', icon: '⚖️',
    length: 16, uppercase: true, lowercase: true, numbers: true, symbols: true, excludeAmbiguous: false },
  { id: 'easy', name: '好记', desc: '12 位 · 字母 + 数字', icon: '🙂',
    length: 12, uppercase: true, lowercase: true, numbers: true, symbols: false, excludeAmbiguous: false },
  { id: 'wifi', name: 'Wi-Fi', desc: '16 位 · 剔除易混字符', icon: '📶',
    length: 16, uppercase: true, lowercase: true, numbers: true, symbols: false, excludeAmbiguous: true },
  { id: 'pin', name: '纯数字', desc: '6 位 · 仅数字', icon: '🔢',
    length: 6, uppercase: false, lowercase: false, numbers: true, symbols: false, excludeAmbiguous: false },
  { id: 'custom', name: '自定义', desc: '自己挑规则', icon: '🎛️', custom: true }
];

function getPreset(id) {
  for (var i = 0; i < PRESETS.length; i++) {
    if (PRESETS[i].id === id) return PRESETS[i];
  }
  return null;
}

// 依据预设生成密码
function generateByPreset(id, overrides) {
  var preset = getPreset(id) || getPreset('standard');
  var opts = {
    uppercase: preset.uppercase,
    lowercase: preset.lowercase,
    numbers: preset.numbers,
    symbols: preset.symbols,
    excludeAmbiguous: preset.excludeAmbiguous
  };
  if (overrides) {
    for (var k in overrides) {
      if (Object.prototype.hasOwnProperty.call(overrides, k)) opts[k] = overrides[k];
    }
  }
  return generatePassword(overrides && overrides.length ? overrides.length : preset.length, opts);
}

module.exports = {
  CHARSETS: CHARSETS,
  AMBIGUOUS: AMBIGUOUS,
  COMMON_PASSWORDS: COMMON_PASSWORDS,
  PRESETS: PRESETS,
  getPreset: getPreset,
  generatePassword: generatePassword,
  generateByPreset: generateByPreset,
  checkPasswordStrength: checkPasswordStrength,
  getCharClasses: getCharClasses,
  isCommonPassword: isCommonPassword
};
