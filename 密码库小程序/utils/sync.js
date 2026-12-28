var Database = require('./database.js');
// Encrypted vault synchronization. Never overwrite a conflicting vault implicitly.
var Api = require('./api.js');
var Crypto = require('./crypto.js');
var Transfer = require('./transfer.js');
var KEYS = {
  VAULT: 'encrypted_passwords', CHECK: 'vault_check', SALT: 'vault_salt',
  REV: 'vault_cloud_revision', DIRTY: 'vault_cloud_dirty'
};
var queue = Promise.resolve();

function readKey(k, database) { return wx.getStorageSync(Database.prefix(database) + k); }
function snapshot(database) {
  return { blob: readKey(KEYS.VAULT, database) || '', check: readKey(KEYS.CHECK, database) || '', salt: readKey(KEYS.SALT, database) || '' };
}
function same(a, b) { return a.blob === b.blob && a.check === b.check && a.salt === b.salt; }
function getRev() { return Number(readKey(KEYS.REV) || 0); }
function isDirty() { return !!readKey(KEYS.DIRTY); }
function markDirty() { wx.setStorageSync(Database.prefix() + KEYS.DIRTY, true); }
function transaction(patch, database) {
  var prefix = Database.prefix(database);
  var keys = Object.keys(patch), previous = {};
  keys.forEach(function (k) { previous[k] = readKey(k, database); });
  try { keys.forEach(function (k) { wx.setStorageSync(prefix + k, patch[k]); }); }
  catch (err) {
    keys.forEach(function (k) { try { wx.setStorageSync(prefix + k, previous[k]); } catch (e) {} });
    throw err;
  }
}
function storeLocal(snap) {
  var patch = {};
  patch[KEYS.VAULT] = snap.blob; patch[KEYS.CHECK] = snap.check;
  patch[KEYS.SALT] = snap.salt; patch[KEYS.DIRTY] = Database.isCloud();
  if (Object.prototype.hasOwnProperty.call(snap, 'history')) patch.passwordHistory = snap.history;
  transaction(patch);
}
function serialize(fn, explicitTransfer) {
  return Database.runCloud(function () {
    var next = queue.then(fn);
    queue = next.catch(function () {});
    return next;
  }, explicitTransfer);
}
function validRevision(n) { return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0; }
function validateRemote(r) {
  if (!r || typeof r.exists !== 'boolean') throw new Error('Invalid vault response');
  if (r.exists && (!validRevision(r.revision) || !Crypto.isEncryptedBlob(r.blob) || !Crypto.isEncryptedBlob(r.check) || typeof r.salt !== 'string' || !r.salt || Crypto.getSalt(r.blob) !== r.salt || Crypto.getSalt(r.check) !== r.salt)) {
    throw new Error('Invalid encrypted vault response');
  }
  return r;
}
function upload(snap, revision, app) {
  if (!snap.blob || !snap.check) return Promise.resolve({ status: 'nothing' });
  return Api.putVault({ blob: snap.blob, check: snap.check, salt: snap.salt, revision: revision }).then(function (res) {
    if (!res || !validRevision(res.revision) || res.revision <= revision) throw new Error('Invalid upload revision');
    var patch = {};
    patch[KEYS.REV] = res.revision;
    // An edit made while the request was in flight still needs uploading.
    patch[KEYS.DIRTY] = !same(snapshot(), snap);
    transaction(patch);
    return { status: 'pushed', revision: res.revision };
  }, function (err) {
    if (!err || err.statusCode !== 409) throw err;
    // Stay inside the current queue slot. Calling pull() here would deadlock.
    // A second conflict after confirmation needs a new manual sync.
    var pending = { status: 'conflict_pending' };
    if (!app || !same(snapshot(), snap)) return pending;
    return Api.getVault().then(validateRemote).then(function (remote) {
      if (!remote.exists || !same(snapshot(), snap)) return pending;
      return conflict(app, remote, snap, true);
    });
  });
}
function adopt(app, remote, expected) {
  if (!same(snapshot(), expected)) return { status: 'conflict_pending' };
  var password = app && app.globalData.masterPassword;
  if (app && !password) return { status: 'conflict_pending' };
  if (password) {
    var decoded;
    try { decoded = JSON.parse(Crypto.decrypt(remote.blob, password)); } catch (e) {}
    if (Crypto.decrypt(remote.check, password) !== 'PASSWORD_VAULT_V1' || !Array.isArray(decoded)) {
      throw new Error('Cloud vault uses another master password or is damaged; local vault retained');
    }
  }
  var patch = {};
  patch[KEYS.VAULT] = remote.blob; patch[KEYS.CHECK] = remote.check;
  patch[KEYS.SALT] = remote.salt; patch[KEYS.REV] = remote.revision; patch[KEYS.DIRTY] = false;
  transaction(patch);
  if (app && password) app.loadPasswords();
  return { status: 'pulled', revision: remote.revision };
}
function conflict(app, remote, local, interactive) {
  if (!interactive || !app || !app.globalData.isUnlocked) return Promise.resolve({ status: 'conflict_pending' });
  return new Promise(function (resolve, reject) {
    wx.showActionSheet({
      itemList: ['保留本机并覆盖云端', '采用云端并覆盖本机'],
      success: function (choice) {
        if (!app.globalData.isUnlocked || !same(snapshot(), local)) return resolve({ status: 'conflict_pending' });
        wx.showModal({
          title: '确认同步冲突处理',
          content: choice.tapIndex === 0 ? '云端现有数据将被覆盖，确定继续？' : '本机未同步数据将被覆盖，确定继续？',
          success: function (r) {
            if (!r.confirm || !app.globalData.isUnlocked || !same(snapshot(), local)) return resolve({ status: 'conflict_pending' });
            Promise.resolve().then(function () {
              return choice.tapIndex === 0 ? upload(local, remote.revision) : adopt(app, remote, local);
            }).then(resolve, reject);
          }, fail: function () { resolve({ status: 'conflict_pending' }); }
        });
      }, fail: function () { resolve({ status: 'conflict_pending' }); }
    });
  });
}
function reconcile(app, interactive) {
  return Api.getVault().then(validateRemote).then(function (remote) {
    var local = snapshot(), rev = getRev(), dirty = isDirty();
    if (!validRevision(rev)) throw new Error('Invalid local revision');
    if (!remote.exists) {
      if (!local.check) return { status: 'empty' };
      if (rev !== 0) throw new Error('Cloud vault missing; local data retained');
      return upload(local, 0, app);
    }
    if (!local.check) return adopt(app, remote, local);
    if (rev === 0 || remote.revision !== rev) {
      if (dirty || rev === 0 || remote.revision < rev) return conflict(app, remote, local, interactive);
      if (!interactive) return { status: 'conflict_pending' };
      return adopt(app, remote, local);
    }
    if (dirty) return upload(local, rev, app);
    return { status: 'up_to_date', revision: rev };
  });
}
function push(app) { return serialize(function () { return isDirty() ? reconcile(app, false) : { status: 'up_to_date' }; }); }
function pull(app) { return serialize(function () { return reconcile(app, true); }); }
function restore() {
  if (!Database.isCloud()) return Promise.resolve(false);
  return serialize(function () {
    var local = snapshot();
    if (local.check || local.blob) throw new Error('Local vault already exists');
    return Api.getVault().then(validateRemote).then(function (remote) {
      if (!remote.exists) return false;
      if (adopt(null, remote, local).status !== 'pulled') throw new Error('Local vault changed');
      return true;
    });
  });
}

// 与自动同步共用队列，显式指定两套存储键，传输期间不切换当前数据库。
function transfer(app, direction, ui) {
  var cloudActive = Database.isCloud();
  var uploadToCloud = direction === 'upload';
  var session = app.globalData.passwords;
  function guard() {
    if (!ui.active() || !app.globalData.isUnlocked || !app.globalData.masterPassword ||
        app.globalData.passwords !== session || Database.isCloud() !== cloudActive) {
      Transfer.fail('当前会话已变化，请重新发起传输。');
    }
  }
  return serialize(async function () {
    guard();
    if (!uploadToCloud && direction !== 'download') Transfer.fail('传输方向无效。');
    var local = snapshot('local'), cache = snapshot('cloud');
    var rev = Number(readKey(KEYS.REV, 'cloud') || 0);
    function cleanCache() {
      return !readKey(KEYS.DIRTY, 'cloud') && same(snapshot('cloud'), cache) &&
        Number(readKey(KEYS.REV, 'cloud') || 0) === rev;
    }
    var syncFirst = '云端库有待同步的数据或版本变化，请切换到云端数据库，完成“立即同步”后重试。';
    if (!cleanCache() || !validRevision(rev)) Transfer.fail(syncFirst);
    if (!local.check && (local.blob || local.salt || readKey('hasPassword', 'local') || readKey('passwordHistory', 'local'))) {
      Transfer.fail('本地库有旧数据或缺少校验信息，请先检查本地库。');
    }
    if (uploadToCloud && !local.check) Transfer.fail('本地库还没有密码可上传。');
    if (local.check) validateRemote(Object.assign({ exists: true, revision: 0 }, local));
    var remote = validateRemote(await Api.getVault());
    guard();
    if (!remote.exists) {
      if (!uploadToCloud) Transfer.fail('云端还没有密码库可下载。');
      if (rev || cache.check || cache.blob || cache.salt || readKey('passwordHistory', 'cloud') ||
          readKey('hasPassword', 'cloud') || remote.check || remote.blob || remote.salt || remote.revision) Transfer.fail(syncFirst);
      remote = { exists: false, revision: 0 };
    } else {
      // 本地库主动下载时直接读服务器，允许干净的云端缓存落后，不改写该缓存。
      var hasCache = cache.check || cache.blob || cache.salt || rev;
      if (rev > remote.revision || (hasCache && rev === remote.revision && !same(cache, remote)) ||
          (cloudActive && !same(cache, remote)) ||
          (uploadToCloud && hasCache && (rev === 0 || cache.check !== remote.check))) Transfer.fail(syncFirst);
    }
    var result;
    try {
      result = await Transfer.prepare(app, local, remote, cloudActive, uploadToCloud, ui, guard);
    } finally {
      Crypto.clearKeyCache();
    }
    if (!result) return { status: 'cancelled' };
    if (result.unchanged) return { status: 'unchanged' };
    guard();
    if (!cleanCache() || !same(snapshot('local'), local)) Transfer.fail('密码库内容已变化，请重新预览后再传输。');
    var target = uploadToCloud ? 'cloud' : 'local';
    var patch = {};
    patch[KEYS.VAULT] = result.vault.blob;
    patch[KEYS.CHECK] = result.vault.check;
    patch[KEYS.SALT] = result.vault.salt;
    patch[KEYS.DIRTY] = false;
    var done = { status: 'done', added: result.added, updated: result.updated, skipped: result.skipped };
    if (uploadToCloud) {
      var res;
      try {
        res = await Api.putVault(Object.assign({ revision: remote.revision }, result.vault));
      } catch (e) {
        if (e.statusCode === 409) Transfer.fail('云端已有新版本，未覆盖。请先同步云端库再试。');
        Transfer.fail('未能确认上传结果，请检查连接并同步云端库后再试。');
      }
      if (!res || !validRevision(res.revision) || res.revision <= remote.revision) {
        Transfer.fail('未能确认上传版本，请同步云端库后核对。');
      }
      patch[KEYS.REV] = res.revision;
      // 服务端已提交。请求期间若有新编辑，保留本机待同步的密文。
      try {
        if (!cleanCache()) return { status: 'uploaded_pending' };
        transaction(patch, target);
      } catch (e) { return { status: 'uploaded_pending' }; }
    } else {
      try { transaction(patch, target); }
      catch (e) { Transfer.fail('本地保存失败，请检查存储空间后重试。'); }
    }
    if (cloudActive === uploadToCloud && app.globalData.isUnlocked && !app.loadPasswords()) {
      app.lock();
      wx.reLaunch({ url: '/pages/index/index' });
    }
    return done;
  }, true);
}
module.exports = { KEYS: KEYS, markDirty: markDirty, isDirty: isDirty, storeLocal: storeLocal, push: push, pull: pull, restore: restore, transfer: transfer };
