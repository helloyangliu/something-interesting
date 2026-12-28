var Database = require('./utils/database.js');
// app.js - 密码库应用入口与数据层
var Crypto = require('./utils/crypto.js');
var Categories = require('./utils/categories.js');
var Random = require('./utils/random.js');
var Sync = require('./utils/sync.js');

// 主题和声明由两套库共用，沿用已有的偏好设置。
var PREFERENCES = 'vault-dev:tunnel:';
var KEYS = {
  VAULT: 'encrypted_passwords',
  CHECK: 'vault_check',
  SALT: 'vault_salt',
  SETTINGS: 'vault_settings',
  AGREED: 'agreedToDisclaimer',
  HISTORY: 'passwordHistory',
  LEGACY_PWD: 'masterPassword',
  LEGACY_FLAG: 'hasPassword',
  THEME: 'vault_theme_is_dark'
};

var CHECK_PLAINTEXT = 'PASSWORD_VAULT_V1';

var DEFAULT_SETTINGS = {
  autoLock: true,
  autoLockSeconds: 30
};

function newId() {
  var suffix = Random.bytes(6).map(function (b) {
    return ('0' + b.toString(16)).slice(-2);
  }).join('');
  return Date.now().toString(36) + suffix;
}

App({
  globalData: {
    isDark: false, 
    masterPassword: null,
    isUnlocked: false,
    passwords: [],
    settings: Object.assign({}, DEFAULT_SETTINGS),
    hideAt: 0
  },

  onLaunch: function () {
    this.initTheme();
    this.loadSettings();
  },

  onShow: function () {
    this.handleAutoLock();
  },

  onHide: function () {
    if (this.globalData.isUnlocked) {
      this.globalData.hideAt = Date.now();
    }
  },

  // ---------------- 主题切换 ----------------
  initTheme: function () {
    try {
      var savedTheme = wx.getStorageSync(PREFERENCES + KEYS.THEME);
      if (savedTheme !== '') {
        this.globalData.isDark = !!savedTheme;
      }
    } catch (e) {
      console.error('读取主题配置失败:', e);
    }
    this.updateNavBarColor();
  },

  toggleTheme: function () {
    this.globalData.isDark = !this.globalData.isDark;
    try {
      wx.setStorageSync(PREFERENCES + KEYS.THEME, this.globalData.isDark);
    } catch (e) {
      console.error('保存主题配置失败:', e);
    }
    this.updateNavBarColor();
    return this.globalData.isDark;
  },

  // 同步顶部导航栏和页面下拉背景色
  updateNavBarColor: function () {
    if (this.globalData.isDark) {
      wx.setNavigationBarColor({
        frontColor: '#ffffff',
        backgroundColor: '#121212',
        animation: { duration: 0 }
      });
      wx.setBackgroundColor({
        backgroundColor: '#121212',
        backgroundColorTop: '#121212',
        backgroundColorBottom: '#121212'
      });
    } else {
      wx.setNavigationBarColor({
        frontColor: '#000000',
        backgroundColor: '#FDF5E6',
        animation: { duration: 0 }
      });
      wx.setBackgroundColor({
        backgroundColor: '#FDF5E6',
        backgroundColorTop: '#FDF5E6',
        backgroundColorBottom: '#FDF5E6'
      });
    }
  },

  // ---------------- 设置 ----------------
  loadSettings: function () {
    var saved = {};
    try {
      saved = wx.getStorageSync(Database.prefix() + KEYS.SETTINGS) || {};
    } catch (e) {
      saved = {};
    }
    this.globalData.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
  },

  saveSettings: function (patch) {
    this.globalData.settings = Object.assign({}, this.globalData.settings, patch || {});
    try {
      wx.setStorageSync(Database.prefix() + KEYS.SETTINGS, this.globalData.settings);
    } catch (e) {
      console.error('保存设置失败:', e);
    }
    return this.globalData.settings;
  },

  handleAutoLock: function () {
    var g = this.globalData;
    if (!g.isUnlocked || !g.hideAt) return;
    var elapsed = Date.now() - g.hideAt;
    g.hideAt = 0;
    var settings = g.settings || DEFAULT_SETTINGS;
    if (!settings.autoLock) return;
    var limit = (settings.autoLockSeconds === 0 ? 0 : settings.autoLockSeconds * 1000);
    if (settings.autoLockSeconds === 0 || elapsed >= limit) {
      this.lock();
      wx.reLaunch({ url: '/pages/index/index' });
    }
  },

  // ---------------- 主密码 / 密码库状态 ----------------
  selectDatabase: function (database) {
    if (!Database.select(database)) return false;
    this.lock();
    this.loadSettings();
    return true;
  },

  isInitialized: function () {
    try { return !!wx.getStorageSync(Database.prefix() + KEYS.CHECK); } catch (e) { return false; }
  },

  hasLegacyData: function () {
    try {
      var legacyFlag = wx.getStorageSync(Database.prefix() + KEYS.LEGACY_FLAG);
      var hasNew = !!wx.getStorageSync(Database.prefix() + KEYS.CHECK);
      return !!(legacyFlag && !hasNew);
    } catch (e) { return false; }
  },

  clearLegacyData: function () {
    try {
      wx.removeStorageSync(Database.prefix() + KEYS.LEGACY_FLAG);
      wx.removeStorageSync(Database.prefix() + KEYS.LEGACY_PWD);
      wx.removeStorageSync(Database.prefix() + KEYS.VAULT);
      wx.removeStorageSync(Database.prefix() + KEYS.SALT);
    } catch (e) { console.error('清除旧数据失败:', e); }
  },

  verifyMasterPassword: function (password) {
    if (!password) return false;
    try {
      var check = wx.getStorageSync(Database.prefix() + KEYS.CHECK);
      if (!check) return false;
      return Crypto.decrypt(check, password) === CHECK_PLAINTEXT;
    } catch (e) { return false; }
  },

  createVault: function (password) {
    try {
      if (this.isInitialized() || wx.getStorageSync(Database.prefix() + KEYS.VAULT)) return false;
      var check = Crypto.encrypt(CHECK_PLAINTEXT, password);
      var salt = Crypto.getSalt(check);
      Sync.storeLocal({ check: check, salt: salt, blob: Crypto.encrypt('[]', password, salt) });
    } catch (e) { return false; }
    this.globalData.masterPassword = password;
    this.globalData.isUnlocked = true;
    this.globalData.passwords = [];
    this.syncAfterSave();
    return true;
  },

  unlock: function (password) {
    if (!this.verifyMasterPassword(password)) return false;
    this.globalData.masterPassword = password;
    this.globalData.isUnlocked = true;
    this.globalData.hideAt = 0;
    if (this.loadPasswords() === null) { this.lock(); return false; }
    try {
      if (Array.isArray(wx.getStorageSync(Database.prefix() + KEYS.HISTORY))) this.loadGeneratorHistory();
    } catch (e) { wx.showToast({ title: '旧生成历史尚未加密，请重试', icon: 'none' }); }
    return true;
  },

  lock: function () {
    this.globalData.masterPassword = null;
    this.globalData.isUnlocked = false;
    this.globalData.passwords = [];
    this.globalData.hideAt = 0;
    Crypto.clearKeyCache();
  },

  changeMasterPassword: function (oldPassword, newPassword) {
    if (!this.verifyMasterPassword(oldPassword)) {
      return { ok: false, message: '当前主密码不正确' };
    }
    var passwords = this.globalData.passwords || [];
    try {
      if (!this.globalData.isUnlocked) throw new Error('Locked');
      var check = Crypto.encrypt(CHECK_PLAINTEXT, newPassword);
      var salt = Crypto.getSalt(check);
      var snap = { check: check, salt: salt, blob: Crypto.encrypt(JSON.stringify(passwords), newPassword, salt) };
      var history = wx.getStorageSync(Database.prefix() + KEYS.HISTORY);
      if (history) {
        var items = Array.isArray(history) ? history : JSON.parse(Crypto.decrypt(history, oldPassword));
        if (!Array.isArray(items)) throw new Error('Invalid generator history');
        snap.history = Crypto.encrypt(JSON.stringify(items), newPassword, salt);
      }
      Sync.storeLocal(snap);
    } catch (e) { return { ok: false, message: '保存失败，请重试' }; }
    this.globalData.masterPassword = newPassword;
    this.globalData.passwords = passwords;
    Crypto.clearKeyCache();
    this.syncAfterSave();
    return { ok: true };
  },

  ensureUnlocked: function () {
    if (this.globalData.isUnlocked && this.globalData.masterPassword) return true;
    wx.reLaunch({ url: '/pages/index/index' });
    return false;
  },

  // ---------------- 数据读写 ----------------
  vaultSalt: function () {
    try { return wx.getStorageSync(Database.prefix() + KEYS.SALT) || ''; } catch (e) { return ''; }
  },

  loadPasswords: function () {
    try {
      var encrypted = wx.getStorageSync(Database.prefix() + KEYS.VAULT);
      if (Crypto.isEncryptedBlob(encrypted) && this.globalData.masterPassword) {
        var decrypted = Crypto.decrypt(encrypted, this.globalData.masterPassword);
        if (decrypted) {
          var parsed = JSON.parse(decrypted);
          if (Array.isArray(parsed)) {
            this.globalData.passwords = parsed.map(this.normalizeEntry);
            return this.globalData.passwords;
          }
        }
      }
    } catch (e) {}
    return null;
  },

  syncAfterSave: function () {
    if (!Database.isCloud()) return;
    Sync.push(this).then(function (result) {
      if (result.status === 'conflict_pending') wx.showToast({ title: '云端有冲突，本机已保存', icon: 'none' });
    }).catch(function () { wx.showToast({ title: '已本地保存，云同步待重试', icon: 'none' }); });
  },

  syncNow: function () { return Sync.pull(this); },

  loadGeneratorHistory: function () {
    if (!this.globalData.isUnlocked) throw new Error('Locked');
    var raw = wx.getStorageSync(Database.prefix() + KEYS.HISTORY);
    if (!raw) return [];
    if (Array.isArray(raw)) {
      // Migrate old plaintext history without dropping entries.
      this.saveGeneratorHistory(raw);
      return raw;
    }
    var history = JSON.parse(Crypto.decrypt(raw, this.globalData.masterPassword));
    if (!Array.isArray(history)) throw new Error('Invalid generator history');
    return history;
  },

  saveGeneratorHistory: function (history) {
    if (!this.globalData.isUnlocked || !this.globalData.masterPassword) throw new Error('Locked');
    wx.setStorageSync(Database.prefix() + KEYS.HISTORY, Crypto.encrypt(JSON.stringify(history), this.globalData.masterPassword, this.vaultSalt()));
  },

  savePasswords: function () {
    try {
      if (!this.globalData.masterPassword) return false;
      var blob = Crypto.encrypt(
        JSON.stringify(this.globalData.passwords || []),
        this.globalData.masterPassword,
        this.vaultSalt()
      );
      Sync.storeLocal({ blob: blob, check: wx.getStorageSync(Database.prefix() + KEYS.CHECK), salt: Crypto.getSalt(blob) });
      this.syncAfterSave();
      return true;
    } catch (e) { return false; }
  },

  normalizeEntry: function (raw) {
    var entry = raw || {};
    var category = Categories.normalizeCategory(entry.category);
    var now = new Date().toISOString();
    return {
      id: entry.id || newId(),
      name: String(entry.name || '').trim(),
      username: String(entry.username || '').trim(),
      password: String(entry.password || ''),
      url: String(entry.url || '').trim(),
      notes: String(entry.notes || '').trim(),
      category: category,
      categoryName: Categories.categoryName(category),
      icon: entry.icon || Categories.categoryIcon(category),
      createdAt: entry.createdAt || now,
      updatedAt: entry.updatedAt || entry.createdAt || now
    };
  },

  getPasswordById: function (id) {
    var list = this.globalData.passwords || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  },

  addPassword: function (entry) {
    var item;
    try { item = this.normalizeEntry(entry); } catch (e) { return null; }
    var now = new Date().toISOString();
    if (!item.createdAt) item.createdAt = now;
    item.updatedAt = now;
    this.globalData.passwords.unshift(item);
    if (!this.savePasswords()) { this.globalData.passwords.shift(); return null; }
    return item;
  },

  updatePassword: function (id, entry) {
    var list = this.globalData.passwords || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var merged = this.normalizeEntry(Object.assign({}, list[i], entry));
        merged.id = id;
        merged.createdAt = list[i].createdAt || merged.createdAt;
        merged.updatedAt = new Date().toISOString();
        var previous = list[i];
        list[i] = merged;
        if (!this.savePasswords()) { list[i] = previous; return false; }
        return true;
      }
    }
    return false;
  },

  deletePassword: function (id) {
    var list = this.globalData.passwords || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var removed = list.splice(i, 1)[0];
        if (!this.savePasswords()) { list.splice(i, 0, removed); return false; }
        return true;
      }
    }
    return false;
  },

  isDuplicate: function (name, username, excludeId) {
    var list = this.globalData.passwords || [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (excludeId && it.id === excludeId) continue;
      if (it.name === name && it.username === username) return true;
    }
    return false;
  },

  searchPasswords: function (keyword) {
    var list = this.globalData.passwords || [];
    var kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return list.slice();
    return list.filter(function (p) {
      var fields = [p.name, p.username, p.url, p.notes, p.categoryName];
      for (var i = 0; i < fields.length; i++) {
        if (String(fields[i] || '').toLowerCase().indexOf(kw) > -1) return true;
      }
      return false;
    });
  },

  filterByCategory: function (list, category) {
    if (!category || category === 'all') return (list || []).slice();
    return (list || []).filter(function (p) { return p.category === category; });
  },

  sortByUpdated: function (list) {
    return (list || []).slice().sort(function (a, b) {
      var ta = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      var tb = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      return ta - tb;
    });
  },

  exportData: function () {
    if (!this.globalData.masterPassword) return '';
    var payload = {
      app: 'password-vault', version: 1,
      exportedAt: new Date().toISOString(),
      items: this.globalData.passwords || []
    };
    return Crypto.encrypt(JSON.stringify(payload), this.globalData.masterPassword);
  },

  importData: function (text, password) {
    var content = String(text || '').trim();
    if (!content) return { ok: false, message: '剪贴板没有内容' };
    var json = '';
    if (Crypto.isEncryptedBlob(content)) {
      var pwd = password || this.globalData.masterPassword;
      json = Crypto.decrypt(content, pwd);
      if (!json) return { ok: false, message: '密码错误或数据已损坏' };
    } else {
      json = content;
    }
    var data;
    try { data = JSON.parse(json); } catch (e) { return { ok: false, message: '数据格式无法识别' }; }
    var items = null;
    if (Array.isArray(data)) items = data;
    else if (data && Array.isArray(data.items)) items = data.items;
    if (!items) return { ok: false, message: '数据里没有找到密码条目' };

    if (!Random.isSeeded()) { Random.seed(); return { ok: false, message: '安全随机源未就绪，请重试' }; }
    var added = 0, skipped = 0;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || typeof it !== 'object' || !String(it.name || '').trim()) { skipped++; continue; }
      if (this.isDuplicate(String(it.name).trim(), String(it.username || '').trim(), null)) { skipped++; continue; }
      var entry = this.normalizeEntry(it);
      entry.id = newId();
      this.globalData.passwords.unshift(entry);
      added++;
    }
    if (added > 0 && !this.savePasswords()) {
      this.globalData.passwords.splice(0, added);
      return { ok: false, message: '保存失败，未导入数据' };
    }
    return { ok: true, added: added, skipped: skipped };
  },

  hasAgreed: function () {
    try { return !!wx.getStorageSync(PREFERENCES + KEYS.AGREED); } catch (e) { return false; }
  },

  setAgreed: function () {
    try { wx.setStorageSync(PREFERENCES + KEYS.AGREED, true); } catch (e) {}
  },

  KEYS: KEYS
});
