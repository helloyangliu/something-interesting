// 只在设备上解密、比较和重新加密。页面只收到条数和目标库名称。
var Crypto = require('./crypto.js');
var Random = require('./random.js');
var CHECK = 'PASSWORD_VAULT_V1';
var attempts = 0;
var retryAt = 0;

function fail(message) {
  var error = new Error(message);
  error.transferMessage = message;
  throw error;
}

function decode(vault, password, normalize) {
  var items;
  try { items = JSON.parse(Crypto.decrypt(vault.blob, password)); } catch (e) {}
  if (!Array.isArray(items) || items.some(function (item) {
    return !item || typeof item.name !== 'string' || !item.name.trim() ||
      typeof item.password !== 'string' || !item.password;
  })) fail('密码库内容不完整或校验失败，已停止传输。');
  return items.map(normalize);
}

function account(item) { return JSON.stringify([item.name, item.username]); }
function content(item) {
  return JSON.stringify([item.name, item.username, item.password, item.url, item.notes, item.category, item.icon]);
}

function planMerge(source, target, normalize) {
  var counts = new Map(), index = new Map(), seen = new Set();
  var additions = [], updates = new Map();
  source.forEach(function (item) {
    var key = account(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  target.forEach(function (item, i) {
    var key = account(item);
    index.set(key, index.has(key) ? -1 : i);
    seen.add(content(item));
  });
  source.forEach(function (item) {
    var key = account(item), value = content(item), i = index.get(key);
    if (seen.has(value)) return;
    seen.add(value);
    // 同一账号有多条记录时无法确定替换对象，保留各个不同版本。
    if (i >= 0 && counts.get(key) === 1) {
      updates.set(i, Object.assign({}, item, { id: target[i].id, createdAt: target[i].createdAt }));
    } else {
      additions.push(normalize(Object.assign({}, item, { id: '' })));
    }
  });
  return { additions: additions, updates: updates };
}

async function prepare(app, local, remote, cloudActive, upload, ui, guard) {
  var active = cloudActive ? remote : local;
  var other = cloudActive ? local : remote;
  var password = app.globalData.masterPassword;
  if (!active.check || Crypto.decrypt(active.check, password) !== CHECK) {
    fail('当前密码库校验失败，请重新解锁后再试。');
  }
  var otherPassword = password;
  if (other.check && Crypto.decrypt(other.check, otherPassword) !== CHECK) {
    if (Date.now() < retryAt) fail('主密码错误次数过多，请稍后重试。');
    otherPassword = await ui.password(cloudActive ? '本地' : '云端');
    guard();
    if (!otherPassword) return null;
    if (Crypto.decrypt(other.check, otherPassword) !== CHECK) {
      if (++attempts >= 5) { attempts = 0; retryAt = Date.now() + 30000; }
      fail('主密码不正确或密码库校验失败，未传输数据。');
    }
    attempts = 0;
  }
  if (!(await Random.ready())) fail('无法获取安全随机数，请稍后重试。');
  guard();
  var source = upload ? local : remote, target = upload ? remote : local;
  var targetPassword = upload === cloudActive ? password : otherPassword;
  var sourcePassword = upload === cloudActive ? otherPassword : password;
  var entries = decode(source, sourcePassword, app.normalizeEntry);
  if (!entries.length) fail((upload ? '本地' : '云端') + '库没有可传输的密码。');
  var existing = target.check ? decode(target, targetPassword, app.normalizeEntry) : [];
  var plan = planMerge(entries, existing, app.normalizeEntry);
  var summary = {
    create: !target.check, total: entries.length, existing: existing.length,
    added: plan.additions.length, conflicts: plan.updates.size
  };
  if (!summary.added && !summary.conflicts) return { unchanged: true };
  var choice = await ui.confirm(summary);
  guard();
  if (!choice || !choice.confirm) return null;
  var updated = choice.update ? summary.conflicts : 0;
  if (!summary.added && !updated) return null;
  var merged = plan.additions.concat(existing.map(function (item, i) {
    return updated && plan.updates.has(i) ? plan.updates.get(i) : item;
  }));
  // 新库沿用来源库主密码，但独立生成盐和校验密文。已有库保留原主密码。
  var check = target.check || Crypto.encrypt(CHECK, targetPassword);
  var salt = Crypto.getSalt(check);
  return {
    vault: { check: check, salt: salt, blob: Crypto.encrypt(merged, targetPassword, salt) },
    added: summary.added, updated: updated, skipped: summary.total - summary.added - updated
  };
}

module.exports = { prepare: prepare, fail: fail };
