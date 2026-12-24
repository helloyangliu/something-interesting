// utils/cipher.js - 密码破译引擎：摩斯 / Base64 / URL / 十六进制 / 二进制 / 凯撒 / 反转
// 纯工具函数，不碰存储、不碰网络。乱码进去，密码出来。

// ---------------- UTF-8 编解码（Base64 中文支持的基础） ----------------

function utf8Encode(str) {
  var out = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
    } else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
      // 代理对：合成一个码点再编
      var c2 = str.charCodeAt(i + 1);
      var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
      i++;
      out.push(
        0xF0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3F),
        0x80 | ((cp >> 6) & 0x3F),
        0x80 | (cp & 0x3F)
      );
    } else {
      out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
  }
  return out;
}

function utf8Decode(bytes) {
  var out = '';
  var i = 0;
  while (i < bytes.length) {
    var b = bytes[i];
    var cp;
    if (b < 0x80) {
      cp = b; i += 1;
    } else if ((b >> 5) === 0x06) {
      cp = ((b & 0x1F) << 6) | (bytes[i + 1] & 0x3F); i += 2;
    } else if ((b >> 4) === 0x0E) {
      cp = ((b & 0x0F) << 12) | ((bytes[i + 1] & 0x3F) << 6) | (bytes[i + 2] & 0x3F); i += 3;
    } else {
      cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3F) << 12) | ((bytes[i + 2] & 0x3F) << 6) | (bytes[i + 3] & 0x3F); i += 4;
    }
    if (cp >= 0x10000) {
      cp -= 0x10000;
      out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
    } else {
      out += String.fromCharCode(cp);
    }
  }
  return out;
}

// ---------------- 摩斯密码 ----------------

var MORSE_TABLE = {
  A: '.-',    B: '-...',  C: '-.-.',  D: '-..',   E: '.',     F: '..-.',
  G: '--.',   H: '....',  I: '..',    J: '.---',  K: '-.-',   L: '.-..',
  M: '--',    N: '-.',    O: '---',   P: '.--.',  Q: '--.-',  R: '.-.',
  S: '...',   T: '-',     U: '..-',   V: '...-',  W: '.--',   X: '-..-',
  Y: '-.--',  Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
  5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--',
  '/': '-..-.', '@': '.--.-.', '=': '-...-', '+': '.-.-.'
};

var MORSE_DECODE_TABLE = {};
(function () {
  for (var k in MORSE_TABLE) {
    if (Object.prototype.hasOwnProperty.call(MORSE_TABLE, k)) {
      MORSE_DECODE_TABLE[MORSE_TABLE[k]] = k;
    }
  }
})();

// 统一输入里的各种「点划」写法：· — – _ 等都认
function normalizeMorse(text) {
  return text
    .replace(/[·∙•]/g, '.')
    .replace(/[—–_−-]/g, '-')
    .replace(/[|/]/g, ' ');
}

function decodeMorse(text) {
  var normalized = normalizeMorse(text).trim();
  if (!normalized) return null;
  var words = normalized.split(/\s{2,}/); // 双空格分词
  var out = words.map(function (word) {
    return word
      .split(/\s+/)
      .filter(function (code) { return code.length > 0; })
      .map(function (code) {
        return MORSE_DECODE_TABLE[code] !== undefined ? MORSE_DECODE_TABLE[code] : '';
      })
      .join('');
  }).filter(function (w) { return w.length > 0; }).join(' ');
  return out || null;
}

function encodeMorse(text) {
  var chars = text.toUpperCase().split('');
  var words = [];
  var current = [];
  for (var i = 0; i < chars.length; i++) {
    var ch = chars[i];
    if (ch === ' ') {
      if (current.length > 0) words.push(current.join(' '));
      current = [];
    } else if (MORSE_TABLE[ch] !== undefined) {
      current.push(MORSE_TABLE[ch]);
    }
  }
  if (current.length > 0) words.push(current.join(' '));
  return words.join('   ');
}

// ---------------- Base64 ----------------

var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64Encode(text) {
  var bytes = utf8Encode(text);
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var b1 = bytes[i];
    var b2 = i + 1 < bytes.length ? bytes[i + 1] : null;
    var b3 = i + 2 < bytes.length ? bytes[i + 2] : null;
    out += B64_CHARS.charAt(b1 >> 2);
    out += B64_CHARS.charAt(((b1 & 3) << 4) | (b2 === null ? 0 : b2 >> 4));
    out += b2 === null ? '=' : B64_CHARS.charAt(((b2 & 15) << 2) | (b3 === null ? 0 : b3 >> 6));
    out += b3 === null ? '=' : B64_CHARS.charAt(b3 & 63);
  }
  return out;
}

function base64Decode(text) {
  var clean = text.replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean || clean.length % 4 !== 0) return null;
  var bytes = [];
  for (var i = 0; i < clean.length; i += 4) {
    var e = [
      B64_CHARS.indexOf(clean.charAt(i)),
      B64_CHARS.indexOf(clean.charAt(i + 1)),
      clean.charAt(i + 2) === '=' ? -1 : B64_CHARS.indexOf(clean.charAt(i + 2)),
      clean.charAt(i + 3) === '=' ? -1 : B64_CHARS.indexOf(clean.charAt(i + 3))
    ];
    if (e[0] < 0 || e[1] < 0) return null;
    bytes.push((e[0] << 2) | (e[1] >> 4));
    if (e[2] >= 0) bytes.push(((e[1] & 15) << 4) | (e[2] >> 2));
    if (e[3] >= 0) bytes.push(((e[2] & 3) << 6) | e[3]);
  }
  var decoded = utf8Decode(bytes);
  // 出现大量控制字符说明压根不是合法文本
  if (/[\x00-\x08\x0E-\x1F]/.test(decoded)) return null;
  return decoded;
}

// ---------------- URL 编码 ----------------

function urlDecode(text) {
  if (text.indexOf('%') < 0 && text.indexOf('+') < 0) return null;
  try {
    var withSpaces = text.replace(/\+/g, ' ');
    // 手动解码，比内置 decodeURIComponent 更能容忍残缺序列
    var out = '';
    var bytes = [];
    var i = 0;
    var flush = function () {
      if (bytes.length > 0) {
        out += utf8Decode(bytes);
        bytes = [];
      }
    };
    while (i < withSpaces.length) {
      var ch = withSpaces.charAt(i);
      if (ch === '%' && /^[0-9A-Fa-f]{2}$/.test(withSpaces.substr(i + 1, 2))) {
        bytes.push(parseInt(withSpaces.substr(i + 1, 2), 16));
        i += 3;
      } else {
        flush();
        out += ch;
        i += 1;
      }
    }
    flush();
    return out;
  } catch (e) {
    return null;
  }
}

function urlEncode(text) {
  var bytes = utf8Encode(text);
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i];
    if ((b >= 0x41 && b <= 0x5A) || (b >= 0x61 && b <= 0x7A) || (b >= 0x30 && b <= 0x39) ||
        b === 0x2D || b === 0x5F || b === 0x2E || b === 0x7E) {
      out += String.fromCharCode(b);
    } else {
      out += '%' + (b < 16 ? '0' : '') + b.toString(16).toUpperCase();
    }
  }
  return out;
}

// ---------------- 十六进制 ----------------

function decodeHex(text) {
  var clean = text.replace(/0x/gi, '').replace(/\\x/gi, '').replace(/[^0-9A-Fa-f]/g, '');
  if (!clean || clean.length < 2 || clean.length % 2 !== 0) return null;
  var bytes = [];
  for (var i = 0; i < clean.length; i += 2) {
    bytes.push(parseInt(clean.substr(i, 2), 16));
  }
  var decoded = utf8Decode(bytes);
  if (/[\x00-\x08\x0E-\x1F]/.test(decoded)) return null;
  return decoded;
}

function encodeHex(text) {
  var bytes = utf8Encode(text);
  var out = [];
  for (var i = 0; i < bytes.length; i++) {
    out.push((bytes[i] < 16 ? '0' : '') + bytes[i].toString(16));
  }
  return out.join('');
}

// ---------------- 二进制 ----------------

function decodeBinary(text) {
  var groups = text.trim().split(/[^01]+/).filter(function (g) { return g.length > 0; });
  if (groups.length === 0) return null;
  var allBytes = groups.every(function (g) { return g.length === 8; });
  var bits;
  if (allBytes) {
    bits = groups.join('');
  } else {
    bits = text.replace(/[^01]/g, '');
    if (bits.length < 8 || bits.length % 8 !== 0) return null;
  }
  var bytes = [];
  for (var i = 0; i < bits.length; i += 8) {
    bytes.push(parseInt(bits.substr(i, 8), 2));
  }
  var decoded = utf8Decode(bytes);
  if (/[\x00-\x08\x0E-\x1F]/.test(decoded)) return null;
  return decoded;
}

function encodeBinary(text) {
  var bytes = utf8Encode(text);
  var out = [];
  for (var i = 0; i < bytes.length; i++) {
    var s = bytes[i].toString(2);
    while (s.length < 8) s = '0' + s;
    out.push(s);
  }
  return out.join(' ');
}

// ---------------- 凯撒 / ROT13 ----------------

function caesarShift(text, shift) {
  shift = ((shift % 26) + 26) % 26;
  return text.replace(/[A-Za-z]/g, function (ch) {
    var base = ch <= 'Z' ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + shift) % 26) + base);
  });
}

// 暴力尝试 25 种位移，挑出「看起来像人话」的候选（保留 shift 供展示）
function caesarCandidates(text) {
  var results = [];
  for (var shift = 1; shift <= 25; shift++) {
    var decoded = caesarShift(text, shift);
    if (looksReadable(decoded)) {
      results.push({ shift: shift, text: decoded });
    }
  }
  return results;
}

// 可读性粗判：英文字母占比够高，元音别太离谱
function looksReadable(text) {
  var letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length < 3) return false;
  var ratio = letters.length / text.replace(/\s/g, '').length;
  if (ratio < 0.5) return false;
  var lower = letters.toLowerCase();
  var vowels = (lower.match(/[aeiou]/g) || []).length;
  return vowels / lower.length > 0.1;
}

function decodeROT13(text) {
  return caesarShift(text, 13);
}

// ---------------- 反转 ----------------

function reverseText(text) {
  var arr = [];
  // 按码点拆，避免代理对被拆成乱码
  for (var i = 0; i < text.length; i++) {
    var c = text.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length) {
      arr.push(text.substr(i, 2));
      i++;
    } else {
      arr.push(text.charAt(i));
    }
  }
  return arr.reverse().join('');
}

// ---------------- 自动识别 ----------------
// 把所有能试的都试一遍，成功的都端上来——不押宝，给主人看全场。

var DECODERS = [
  { id: 'morse',  name: '摩斯密码', fn: decodeMorse },
  { id: 'base64', name: 'Base64',   fn: base64Decode },
  { id: 'url',    name: 'URL编码',  fn: urlDecode },
  { id: 'hex',    name: '十六进制', fn: decodeHex },
  { id: 'binary', name: '二进制',   fn: decodeBinary },
  { id: 'rot13',  name: 'ROT13',    fn: decodeROT13 },
  { id: 'reverse', name: '倒序文本', fn: reverseText }
];

// 自动识别：猜最可能的类型（按输入特征打分）
function detectType(text) {
  var t = text.trim();
  if (!t) return null;
  if (/^[·∙•.\-—–_\s/|]+$/.test(t) && /[.\-]/.test(t)) return 'morse';
  if (/^0[01\s]+$/.test(t) && /^[01\s]+$/.test(t.replace(/^0/, ''))) {
    if (/^[01\s]+$/.test(t)) return 'binary';
  }
  if (/^[01\s]+$/.test(t) && t.replace(/\s/g, '').length >= 8) return 'binary';
  if (/%[0-9A-Fa-f]{2}/.test(t)) return 'url';
  if (/^(0x|\\x)?[0-9A-Fa-f\s]+$/.test(t) && /[0-9A-Fa-f]/.test(t) && t.replace(/[\s0xX\\]/g, '').length >= 2) return 'hex';
  if (/^[A-Za-z0-9+/=\s]+$/.test(t) && (t.indexOf('=') >= 0 || /[A-Z]/.test(t))) return 'base64';
  if (/^[A-Za-z\s]+$/.test(t)) return 'caesar';
  return null;
}

// 全量尝试：返回所有解码成功且非平凡的结果
function decodeAll(text) {
  var results = [];
  for (var i = 0; i < DECODERS.length; i++) {
    var d = DECODERS[i];
    var out = null;
    try { out = d.fn(text); } catch (e) { out = null; }
    if (out && out !== text.trim()) {
      results.push({ id: d.id, name: d.name, text: out });
    }
  }
  // 凯撒单独跑（多候选）
  var caesar = caesarCandidates(text);
  if (caesar.length > 0) {
    var best = caesar[0];
    results.push({ id: 'caesar', name: '凯撒位移 ' + best.shift, text: best.text, candidates: caesar });
  }
  return results;
}

// ---------------- 密码格式整理 ----------------
// 破译出来的东西未必适合当密码，按主人的口味修一修。

var FORMAT_OPTIONS_DEFAULT = {
  letterCase: 'keep',   // keep | upper | lower
  stripSpaces: false,   // 去掉所有空格
  alnumOnly: false,     // 只留字母和数字
  spaceToSymbol: false, // 空格替换为符号
  symbol: '-',          // 替换用的符号
  maxLength: 0          // 0 = 不截断
};

function formatPassword(text, options) {
  var opt = options || FORMAT_OPTIONS_DEFAULT;
  var out = text;

  if (opt.alnumOnly) {
    out = out.replace(/[^A-Za-z0-9]/g, '');
  } else if (opt.stripSpaces && opt.spaceToSymbol) {
    out = out.replace(/\s+/g, opt.symbol || '-');
  } else if (opt.stripSpaces) {
    out = out.replace(/\s+/g, '');
  } else if (opt.spaceToSymbol) {
    out = out.replace(/\s+/g, opt.symbol || '-');
  }

  if (opt.letterCase === 'upper') out = out.toUpperCase();
  else if (opt.letterCase === 'lower') out = out.toLowerCase();

  if (opt.maxLength && opt.maxLength > 0) {
    out = out.substr(0, opt.maxLength);
  }
  return out;
}

module.exports = {
  decodeMorse: decodeMorse,
  encodeMorse: encodeMorse,
  base64Encode: base64Encode,
  base64Decode: base64Decode,
  urlEncode: urlEncode,
  urlDecode: urlDecode,
  encodeHex: encodeHex,
  decodeHex: decodeHex,
  encodeBinary: encodeBinary,
  decodeBinary: decodeBinary,
  caesarShift: caesarShift,
  caesarCandidates: caesarCandidates,
  decodeROT13: decodeROT13,
  reverseText: reverseText,
  detectType: detectType,
  decodeAll: decodeAll,
  formatPassword: formatPassword,
  FORMAT_OPTIONS_DEFAULT: FORMAT_OPTIONS_DEFAULT,
  DECODERS: DECODERS
};
