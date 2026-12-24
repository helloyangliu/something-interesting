// utils/security.js - 密码库安全检查：弱密码 / 重复使用 / 长期未更新
var passwordUtil = require('./password.js');

var DEFAULT_OLD_DAYS = 365;

function daysBetween(from, to) {
  return Math.floor((to - from) / (24 * 60 * 60 * 1000));
}

function timestampOf(entry) {
  var t = Date.parse(entry.updatedAt || entry.createdAt || '');
  return isNaN(t) ? 0 : t;
}

// 审计整个密码库
// 返回 { total, weak: [], reused: [{password, items}], old: [], oldDays }
function auditPasswords(passwords, options) {
  var list = passwords || [];
  var oldDays = (options && options.oldDays) || DEFAULT_OLD_DAYS;
  var now = Date.now();

  var weak = [];
  var old = [];
  var groups = {};

  for (var i = 0; i < list.length; i++) {
    var item = list[i];

    // 弱密码：强度不足或属于常见密码
    var strength = passwordUtil.checkPasswordStrength(item.password);
    if (strength.level === 'weak' || passwordUtil.isCommonPassword(item.password)) {
      weak.push({
        id: item.id,
        name: item.name,
        username: item.username,
        text: strength.text,
        color: strength.color,
        entropy: strength.entropy,
        reason: passwordUtil.isCommonPassword(item.password) ? '常见弱密码' : '强度不足'
      });
    }

    // 重复使用
    var pwd = item.password || '';
    if (pwd) {
      if (!groups[pwd]) groups[pwd] = [];
      groups[pwd].push(item);
    }

    // 长期未更新
    var ts = timestampOf(item);
    if (ts && daysBetween(ts, now) >= oldDays) {
      old.push({
        id: item.id,
        name: item.name,
        username: item.username,
        days: daysBetween(ts, now)
      });
    }
  }

  var reused = [];
  for (var p in groups) {
    if (Object.prototype.hasOwnProperty.call(groups, p) && groups[p].length > 1) {
      reused.push({
        password: p,
        count: groups[p].length,
        items: groups[p].map(function (it) {
          return { id: it.id, name: it.name, username: it.username };
        })
      });
    }
  }

  // 重复组按条数从多到少
  reused.sort(function (a, b) { return b.count - a.count; });
  // 陈旧条目按天数从多到少
  old.sort(function (a, b) { return b.days - a.days; });

  return {
    total: list.length,
    weak: weak,
    reused: reused,
    old: old,
    oldDays: oldDays,
    issueCount: weak.length + reused.length + old.length
  };
}

module.exports = {
  auditPasswords: auditPasswords,
  DEFAULT_OLD_DAYS: DEFAULT_OLD_DAYS
};
