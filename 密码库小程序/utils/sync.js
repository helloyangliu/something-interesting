// Encrypted vault synchronization. Never overwrite a conflicting vault implicitly.
var Api = require('./api.js');
var Crypto = require('./crypto.js');
var KEYS = {
  VAULT: 'encrypted_passwords', CHECK: 'vault_check', SALT: 'vault_salt',
  REV: 'vault_cloud_revision', DIRTY: 'vault_cloud_dirty'
};
var queue = Promise.resolve();

function readKey(k) { return wx.getStorageSync(k); }
function snapshot() {
  return { blob: readKey(KEYS.VAULT) || '', check: readKey(KEYS.CHECK) || '', salt: readKey(KEYS.SALT) || '' };
}
function same(a, b) { return a.blob === b.blob && a.check === b.check && a.salt === b.salt; }
function getRev() { return Number(readKey(KEYS.REV) || 0); }
function isDirty() { return !!readKey(KEYS.DIRTY); }
function markDirty() { wx.setStorageSync(KEYS.DIRTY, true); }
function transaction(patch) {
  var keys = Object.keys(patch), previous = {};
  keys.forEach(function (k) { previous[k] = readKey(k); });
  try { keys.forEach(function (k) { wx.setStorageSync(k, patch[k]); }); }
  catch (err) {
    keys.forEach(function (k) { try { wx.setStorageSync(k, previous[k]); } catch (e) {} });
    throw err;
  }
}
function storeLocal(snap) {
  var patch = {};
  patch[KEYS.VAULT] = snap.blob; patch[KEYS.CHECK] = snap.check;
  patch[KEYS.SALT] = snap.salt; patch[KEYS.DIRTY] = true;
  if (Object.prototype.hasOwnProperty.call(snap, 'history')) patch.passwordHistory = snap.history;
  transaction(patch);
}
function serialize(fn) {
  var next = queue.then(fn);
  queue = next.catch(function () {});
  return next;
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
module.exports = { KEYS: KEYS, markDirty: markDirty, isDirty: isDirty, storeLocal: storeLocal, push: push, pull: pull, restore: restore };
