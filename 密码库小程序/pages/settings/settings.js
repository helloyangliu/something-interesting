// pages/settings/settings.js
var app = getApp();
var Database = require('../../utils/database.js');
var Categories = require('../../utils/categories.js');
var Crypto = require('../../utils/crypto.js');
var Sync = require('../../utils/sync.js');

var AUTO_LOCK_OPTIONS = [
  { label: '关闭（不自动锁定）', enabled: false, seconds: 30 },
  { label: '立即锁定', enabled: true, seconds: 0 },
  { label: '离开 30 秒后锁定', enabled: true, seconds: 30 },
  { label: '离开 2 分钟后锁定', enabled: true, seconds: 120 }
];

Page({
  data: {
    isDark: false, // 双主题状态
    cloud: false,
    transferStep: '',
    transferTitle: '',
    transferPreview: null,
    updateConflicts: false,
    stats: { total: 0, items: [] },
    version: '1.1.0',
    autoLock: true,
    autoLockSeconds: 30,
    autoLockText: '离开 30 秒后锁定',
    weakCount: 0,
    reusedCount: 0
  },

  onLoad: function () {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (!app.ensureUnlocked()) return;
    this.refresh();
  },

  onShow: function () {
    if (!app.ensureUnlocked()) return;
    this.refresh();
    // 每次进页面，同步全局主题状态
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
  },

  onHide: function () { this.stopTransfer(); },
  onUnload: function () { this.stopTransfer(); },

  // 切换主题
  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  refresh: function () {
    var passwords = app.globalData.passwords || [];
    var items = Categories.CATEGORIES.map(function (c) {
      return {
        id: c.id,
        name: c.name,
        icon: c.icon,
        count: passwords.filter(function (p) { return p.category === c.id; }).length
      };
    });

    var settings = app.globalData.settings || {};

    this.setData({
      cloud: Database.isCloud(),
      stats: { total: passwords.length, items: items },
      autoLock: settings.autoLock !== false,
      autoLockSeconds: settings.autoLockSeconds,
      autoLockText: this.textOfAutoLock(settings.autoLock, settings.autoLockSeconds)
    });
  },

  textOfAutoLock: function (enabled, seconds) {
    if (!enabled) return '关闭（不自动锁定）';
    if (seconds === 0 || seconds === 1) return '立即锁定';
    if (seconds === 30) return '离开 30 秒后锁定';
    if (seconds === 120) return '离开 2 分钟后锁定';
    return '离开 ' + seconds + ' 秒后锁定';
  },

  // ---------------- 自动锁定 ----------------

  chooseAutoLock: function () {
    var self = this;
    var labels = AUTO_LOCK_OPTIONS.map(function (o) { return o.label; });

    wx.showActionSheet({
      itemList: labels,
      success: function (res) {
        var picked = AUTO_LOCK_OPTIONS[res.tapIndex];
        if (!picked) return;
        var enabled = !!picked.enabled;
        var seconds = picked.seconds;
        app.saveSettings({ autoLock: enabled, autoLockSeconds: seconds });
        self.refresh();
        wx.showToast({ title: '已设置', icon: 'none' });
      }
    });
  },

  // ---------------- 修改主密码 ----------------

  changeMasterPassword: function () {
    wx.navigateTo({ url: '/pages/index/index?mode=change' });
  },

  // ---------------- 数据库与加密传输 ----------------
  stopTransfer: function () {
    if (!this.transferRequest) return;
    this.transferRequest.cancelled = true;
    this.answerTransfer(null);
    this.setData({ transferStep: '', transferPreview: null });
  },

  answerTransfer: function (answer) {
    var resolve = this.transferReply;
    this.transferReply = null;
    if (resolve) resolve(answer);
  },

  cancelTransfer: function () { this.answerTransfer(null); },

  submitTransferPassword: function (event) {
    var password = event.detail.value.password;
    if (!password) return wx.showToast({ title: '请输入主密码', icon: 'none' });
    this.setData({ transferStep: 'reading' });
    this.answerTransfer(password);
  },

  toggleTransferUpdate: function (e) {
    this.setData({ updateConflicts: e.detail.value });
  },

  confirmTransfer: function () {
    this.setData({ transferStep: 'writing' });
    this.answerTransfer({ confirm: true, update: this.data.updateConflicts });
  },

  blockScroll: function () {},

  transferVault: async function (e) {
    if (this.syncing || !app.ensureUnlocked()) return;
    var self = this, direction = e.currentTarget.dataset.direction;
    var upload = direction === 'upload';
    var request = { cancelled: false };
    this.syncing = true;
    this.transferRequest = request;
    this.setData({
      transferTitle: upload ? '本地上传到云端' : '云端下载到本地',
      transferStep: 'reading', transferPreview: null, updateConflicts: false,
      sourceName: upload ? '本地' : '云端', targetName: upload ? '云端' : '本地'
    });
    function active() { return !request.cancelled && app.globalData.isUnlocked; }
    function prompt(patch) {
      return new Promise(function (resolve) {
        self.transferReply = resolve;
        self.setData(patch);
      });
    }
    var title, message;
    try {
      var result = await Sync.transfer(app, direction, {
        active: active,
        password: function (name) { return prompt({ transferStep: 'password', unlockName: name }); },
        confirm: function (preview) { return prompt({ transferStep: 'review', transferPreview: preview }); }
      });
      if (!active() || result.status === 'cancelled') return;
      title = upload ? '上传完成' : '下载完成';
      if (result.status === 'unchanged') {
        message = '目标库已包含全部来源记录，无需写入。';
      } else if (result.status === 'uploaded_pending') {
        title = '云端已收到数据';
        message = '本机云端缓存尚未更新，请在云端数据库中点“立即同步”核对。';
      } else {
        message = '新增 ' + result.added + ' 条，更新 ' + result.updated + ' 条，跳过 ' + result.skipped + ' 条。';
      }
      this.refresh();
    } catch (error) {
      title = '传输未完成';
      message = error.transferMessage || '请检查云端连接、微信登录和密码库数据后重试。';
    } finally {
      this.syncing = false;
      this.transferRequest = null;
      this.transferReply = null;
      if (active()) this.setData({ transferStep: '', transferPreview: null });
    }
    if (active()) wx.showModal({ title: title, content: message, showCancel: false });
  },

  switchDatabase: function () {
    if (!app.ensureUnlocked() || this.syncing) return;
    app.lock();
    wx.reLaunch({ url: '/pages/index/index' });
  },

  syncNow: function () {
    if (!app.ensureUnlocked() || this.syncing) return;
    var self = this;
    this.syncing = true;
    wx.showToast({ title: '正在同步', icon: 'loading', duration: 1500 });
    app.syncNow().then(function (r) {
      self.syncing = false;
      if (!app.globalData.isUnlocked) return;
      self.refresh();
      wx.showToast({ title: r.status === 'conflict_pending' ? '冲突未处理，数据保留' : '同步完成', icon: 'none' });
    }).catch(function () {
      self.syncing = false;
      wx.showToast({ title: '同步失败，本机数据保留', icon: 'none' });
    });
  },

  // ---------------- 导入 / 导出 ----------------
  exportData: function () {
    var passwords = app.globalData.passwords || [];
    if (passwords.length === 0) {
      wx.showToast({ title: '还没有数据可以导出', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '导出数据',
      content: '将 ' + passwords.length + ' 条数据用当前主密码加密后复制到剪贴板，可粘贴到别处备份。',
      confirmText: '导出',
      success: function (res) {
        if (!res.confirm) return;
        var blob = app.exportData();
        if (!blob) {
          wx.showToast({ title: '导出失败', icon: 'none' });
          return;
        }
        wx.setClipboardData({
          data: blob,
          success: function () {
            wx.showModal({
              title: '导出完成',
              content: '已复制到剪贴板（约 ' + Math.ceil(blob.length / 1024) + ' KB）。\n\n导入时需要用到当前主密码，请务必记牢。',
              showCancel: false
            });
          }
        });
      }
    });
  },

  importData: function () {
    var self = this;
    wx.getClipboardData({
      success: function (clip) {
        var text = (clip && clip.data) || '';
        if (!text.trim()) {
          wx.showToast({ title: '剪贴板是空的', icon: 'none' });
          return;
        }
        self.confirmImport(text);
      },
      fail: function () {
        wx.showToast({ title: '读取剪贴板失败', icon: 'none' });
      }
    });
  },

  confirmImport: function (text) {
    var self = this;
    var isEncrypted = Crypto.isEncryptedBlob(text);

    if (!isEncrypted) {
      wx.showModal({
        title: '导入数据',
        content: '检测到明文数据，将直接导入。确定继续吗？',
        confirmText: '导入',
        success: function (res) {
          if (res.confirm) self.doImport(text, '');
        }
      });
      return;
    }

    // 加密数据：需要输入导出时使用的主密码
    wx.showModal({
      title: '输入导出时的主密码',
      editable: true,
      placeholderText: '如果就是当前主密码，直接确定即可',
      content: '',
      confirmText: '导入',
      success: function (res) {
        if (!res.confirm) return;
        self.doImport(text, (res.content || '').trim());
      }
    });
  },

  doImport: function (text, password) {
    var result = app.importData(text, password);
    if (!result.ok) {
      wx.showModal({ title: '导入失败', content: result.message, showCancel: false });
      return;
    }
    this.refresh();
    wx.showModal({
      title: '导入完成',
      content: '新增 ' + result.added + ' 条，跳过 ' + result.skipped + ' 条（重复或格式不完整）。',
      showCancel: false
    });
  },

  // ---------------- 安全体检 ----------------

  goToSecurityCheck: function () {
    wx.navigateTo({ url: '/pages/security-check/security-check' });
  },

  // ---------------- 密码破译 ----------------

  goToCipherDecoder: function () {
    wx.navigateTo({ url: '/pages/cipher-decoder/cipher-decoder' });
  },

  // ---------------- 清空数据 ----------------

  clearAllData: function () {
    var self = this;
    wx.showModal({
      title: '清空所有数据',
      content: '这会永久删除全部密码，且无法恢复。确定继续吗？',
      confirmText: '继续',
      confirmColor: '#e94560',
      success: function (res) {
        if (!res.confirm) return;
        wx.showModal({
          title: '最后确认',
          content: '真的确定吗？建议先导出备份。',
          confirmText: '全部删除',
          confirmColor: '#e94560',
          success: function (res2) {
            if (!res2.confirm) return;
            var previous = app.globalData.passwords;
            app.globalData.passwords = [];
            if (!app.savePasswords()) {
              app.globalData.passwords = previous;
              return wx.showToast({ title: '清空失败', icon: 'none' });
            }
            self.refresh();
            wx.showToast({ title: '已清空', icon: 'success' });
          }
        });
      }
    });
  },

  // ---------------- 其他 ----------------

  lockVault: function () {
    wx.showModal({
      title: '锁定密码库',
      content: '锁定后需要重新输入主密码。',
      confirmText: '锁定',
      success: function (res) {
        if (!res.confirm) return;
        app.lock();
        wx.reLaunch({ url: '/pages/index/index' });
      }
    });
  },

  showAbout: function () {
    wx.showModal({
      title: '关于密码库',
      content: '密码库 v' + this.data.version +
        '\n\n云端数据库在加密后同步。本地数据库和云端数据库各自独立。' +
        '\n加密方式：PBKDF2 + AES-256-CBC + HMAC 校验。' +
        '\n\n主密码一旦忘记，数据无法找回——这不是我们小气，是数学。',
      showCancel: false
    });
  },

  // 转发给朋友：只推广应用，不带任何数据
  onShareAppMessage: function () {
    return {
      title: '密码库——把密码锁进自己口袋',
      path: '/pages/index/index'
    };
  },

  // 分享到朋友圈（iOS 暂不支持，微信平台限制）
  onShareTimeline: function () {
    return { title: '密码库——把密码锁进自己口袋' };
  }
});
