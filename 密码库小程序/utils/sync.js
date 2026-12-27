// utils/sync.js - 云端同步（整库密文）
//
// 服务器只保存 app.js 写进本地存储的那几个密文串：
//   encrypted_passwords（整库密文）、vault_check（主密码校验块）、vault_salt
// 主密码和明文密码永远不上传。
//
// 冲突规则：整库密文在服务端没法合并，所以两台设备同时改过时，
// 由用户选「保留本机」或「采用云端」，程序绝不悄悄覆盖。

var Api = require('./api.js');

var KEYS = {
  VAULT: 'encrypted_passwords',
  CHECK: 'vault_check',
  SALT: 'vault_salt',
  REV: 'vault_cloud_revision',
  DIRTY: 'vault_cloud_dirty'
};

function readKey(k) {
  try { return wx.getStorageSync(k) || ''; } catch (e) { return ''; }
}

function snapshot() {
  return { blob: readKey(KEYS.VAULT), check: readKey(KEYS.CHECK), salt: readKey(KEYS.SALT) };
}

function getRev() {
  var n = Number(readKey(KEYS.REV));
  return isNaN(n) ? 0 : n;
}

function markDirty() {
  try { wx.setStorageSync(KEYS.DIRTY, true); } catch (e) {}
}

function clearDirty() {
  try { wx.setStorageSync(KEYS.DIRTY, false); } catch (e) {}
}

function isDirty() {
  return !!readKey(KEYS.DIRTY);
}

// 上传队列：同一时刻只允许一个 PUT 在飞，期间的新改动合并成下一次上传。
// 否则连续保存会用同一个旧版本号连发两次，第二次被服务器判成冲突而丢掉。
var pushing = false;
var pending = false;

// 上传本机密文。baseRevision 不传就用本机记的版本号
function push(app, baseRevision) {
  if (pushing) {
    pending = true;
    return Promise.resolve({ status: 'queued' });
  }

  var snap = snapshot();
  if (!snap.blob || !snap.check) return Promise.resolve({ status: 'nothing' });

  pushing = true;
  var rev = (typeof baseRevision === 'number') ? baseRevision : getRev();

  return Api.putVault({
    blob: snap.blob,
    check: snap.check,
    salt: snap.salt,
    revision: rev
  }).then(function (res) {
    try { wx.setStorageSync(KEYS.REV, res.revision); } catch (e) {}
    clearDirty();
    pushing = false;
    if (pending) {
      pending = false;
      return push(app);
    }
    return { status: 'pushed', revision: res.revision };
  }).catch(function (err) {
    pushing = false;
    if (err.statusCode === 409) {
      // 云端版本比本地新（另一台设备改过）：先拉取，交给用户选择
      pending = false;
      return pull(app).then(function (r) {
        if (r.status === 'pulled') return { status: 'conflict_resolved', revision: r.revision };
        return { status: 'conflict', revision: r.revision };
      });
    }
    if (pending) {
      pending = false;
      return push(app);
    }
    throw err;
  });
}

// 采用云端数据，覆盖本机
function adopt(app, remote) {
  try {
    wx.setStorageSync(KEYS.VAULT, remote.blob);
    wx.setStorageSync(KEYS.CHECK, remote.check);
    wx.setStorageSync(KEYS.SALT, remote.salt);
    wx.setStorageSync(KEYS.REV, remote.revision);
  } catch (e) {}
  clearDirty();
  if (app && app.globalData && app.globalData.masterPassword && app.loadPasswords) {
    app.loadPasswords();
  }
  return { status: 'pulled', revision: remote.revision };
}

// 两边都改过：让用户选
function resolveConflict(app, remote) {
  return new Promise(function (resolve) {
    wx.showModal({
      title: '云端有更新的数据',
      content: '本机和云端都改过密码库，服务器没法替你合并。\n\n选「保留本机」会用本机数据覆盖云端；选「采用云端」会丢掉本机还没上传的改动。',
      confirmText: '保留本机',
      cancelText: '采用云端',
      success: function (res) {
        if (res.confirm) {
          push(app, remote.revision).then(resolve, function (err) {
            resolve({ status: 'error', message: err.message });
          });
        } else {
          resolve(adopt(app, remote));
        }
      },
      fail: function () {
        resolve({ status: 'conflict_pending' });
      }
    });
  });
}

// 解锁后调用：先看云端，再决定拉还是推
function pull(app) {
  return Api.getVault().then(function (remote) {
    var local = snapshot();
    var localExists = !!local.check;
    var localRev = getRev();
    var dirty = isDirty();

    // 云端还没有数据：把本机推上去（首次同步）
    if (!remote.exists) {
      if (!localExists) return { status: 'empty' };
      return push(app, 0);
    }

    if (remote.revision > localRev) {
      var neverSynced = localExists && localRev === 0;
      if (dirty || neverSynced) return resolveConflict(app, remote);
      return adopt(app, remote);
    }

    if (dirty) return push(app, remote.revision);

    return { status: 'up_to_date', revision: remote.revision };
  });
}

// 新设备恢复：本机没有密码库时，先把云端那份下载下来
function restore() {
  return Api.getVault().then(function (remote) {
    if (!remote.exists) return false;
    adopt(null, remote);
    return true;
  });
}

module.exports = {
  KEYS: KEYS,
  markDirty: markDirty,
  isDirty: isDirty,
  push: push,
  pull: pull,
  restore: restore
};
