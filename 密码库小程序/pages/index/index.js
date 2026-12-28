// pages/index/index.js - 首页：首次创建 / 解锁 / 修改主密码
var app = getApp();
var passwordUtil = require('../../utils/password.js');
var Sync = require('../../utils/sync.js');

var MAX_ATTEMPTS = 5;        // 连续错误次数上限
var COOLDOWN_SECONDS = 30;   // 触发上限后的冷却时间

Page({
  data: {
    isDark: false, // 双主题状态
    mode: 'choose',
    database: '',
    password: '',
    confirmPassword: '',
    oldPassword: '',
    newPassword: '',
    showPassword: false,
    errorMsg: '',
    strength: null,
    legacy: false,
    cooldownLeft: 0,
    attempts: 0,
    submitting: false
  },

  onLoad: function (options) {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (options && options.mode === 'change' && app.globalData.isUnlocked) {
      wx.setNavigationBarTitle({ title: '修改主密码' });
      this.setData({ mode: 'change' });
      return;
    }
    wx.setNavigationBarTitle({ title: '密码库' });
  },

  chooseDatabase: function (e) {
    if (this.data.mode !== 'choose') return;
    var database = e.currentTarget.dataset.database;
    if (!app.selectDatabase(database)) {
      wx.showToast({ title: '同步完成后再切换', icon: 'none' });
      return;
    }
    this.setData({ database: database, legacy: app.hasLegacyData() });
    this.retryRestore();
  },

  backToChoice: function () {
    if (this.data.submitting || this.data.mode === 'change') return;
    this.setData({
      mode: 'choose', database: '', legacy: false, password: '', confirmPassword: '',
      showPassword: false, strength: null, errorMsg: ''
    });
  },

  retryRestore: function () {
    var self = this;
    if (app.isInitialized()) return this.setData({ mode: 'unlock', submitting: false, errorMsg: '' });
    if (app.hasLegacyData()) return this.setData({ mode: 'restore_error', legacy: true, errorMsg: '请先备份或处理旧版本数据。' });
    if (this.data.database === 'local') return this.setData({ mode: 'create', submitting: false });
    this.setData({ mode: 'restoring', submitting: true, errorMsg: '' });
    Sync.restore().then(function (restored) {
      self.setData({ mode: restored ? 'unlock' : 'create', submitting: false });
    }).catch(function () {
      self.setData({ mode: 'restore_error', submitting: false, errorMsg: '请检查网络和微信登录状态，或切换到本地数据库。' });
    });
  },

  // 每次显示时同步全局主题
  onShow: function () {
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
  },

  // 切换主题
  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  onUnload: function () {
    this.clearTimer();
  },

  clearTimer: function () {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  // 通用输入处理（通过 data-field 区分字段）
  onInput: function (e) {
    var field = e.currentTarget.dataset.field;
    var patch = { errorMsg: '' };
    patch[field] = e.detail.value;

    if (field === 'password' && this.data.mode === 'create') {
      patch.strength = e.detail.value ? passwordUtil.checkPasswordStrength(e.detail.value) : null;
    }
    this.setData(patch);
  },

  toggleShowPassword: function () {
    this.setData({ showPassword: !this.data.showPassword });
  },

  submit: function () {
    if (this.data.cooldownLeft > 0 || this.data.submitting) return;
    if (this.data.mode === 'choose' || this.data.mode === 'restoring') return;
    if (this.data.mode === 'restore_error') return this.retryRestore();
    if (this.data.mode === 'change') {
      this.doChange();
    } else if (this.data.mode === 'create') {
      this.doCreate();
    } else {
      this.doUnlock();
    }
  },

  // 首次创建密码库
  doCreate: function () {
    var d = this.data;
    if (!d.password) return this.fail('请输入主密码');
    if (d.password.length < 6) return this.fail('主密码至少 6 位，别拿 123456 糊弄自己');
    if (d.password !== d.confirmPassword) return this.fail('两次输入不一致');

    this.setData({ submitting: true });
    if (!app.createVault(d.password)) {
      this.setData({ submitting: false });
      return this.fail('创建失败，请重试');
    }
    wx.showToast({ title: '密码库已创建', icon: 'success' });
    setTimeout(function () {
      wx.reLaunch({ url: '/pages/password-list/password-list' });
    }, 600);
  },

  // 解锁
  doUnlock: function () {
    var password = this.data.password;
    if (!password) return this.fail('请输入主密码');

    this.setData({ submitting: true });
    if (app.unlock(password)) {
      var self = this;
      var finish = function () {
        self.setData({ attempts: 0, submitting: false, password: '' });
        if (app.globalData.isUnlocked) wx.reLaunch({ url: '/pages/password-list/password-list' });
      };
      app.syncNow().then(function (r) {
        if (r.status === 'conflict_pending') wx.showToast({ title: '同步冲突，本机数据保留', icon: 'none' });
        finish();
      }).catch(function () { wx.showToast({ title: '云同步未完成，使用本机数据', icon: 'none' }); finish(); });
      return;
    }
    this.setData({ submitting: false });
    this.registerFailure('主密码不正确或密码库已损坏');
  },

  // 修改主密码
  doChange: function () {
    var d = this.data;
    if (!d.oldPassword) return this.fail('请输入当前主密码');
    if (!d.newPassword) return this.fail('请输入新主密码');
    if (d.newPassword.length < 6) return this.fail('新主密码至少 6 位');
    if (d.newPassword !== d.confirmPassword) return this.fail('两次新密码不一致');
    if (d.newPassword === d.oldPassword) return this.fail('新旧密码一模一样，改了等于没改');

    this.setData({ submitting: true });
    var res = app.changeMasterPassword(d.oldPassword, d.newPassword);
    if (!res.ok) {
      this.setData({ submitting: false });
      return this.registerFailure(res.message);
    }
    wx.showToast({ title: '主密码已更新', icon: 'success' });
    setTimeout(function () {
      wx.navigateBack();
    }, 800);
  },

  fail: function (msg) {
    this.setData({ errorMsg: msg });
  },

  // 错误次数统计 + 冷却
  registerFailure: function (msg) {
    var attempts = this.data.attempts + 1;

    if (attempts >= MAX_ATTEMPTS) {
      this.setData({
        attempts: 0,
        errorMsg: '错误次数过多，请等待 ' + COOLDOWN_SECONDS + ' 秒后再试'
      });
      this.startCooldown();
      return;
    }

    var suffix = this.data.mode === 'change' ? '' : '，还可以试 ' + (MAX_ATTEMPTS - attempts) + ' 次';
    this.setData({ attempts: attempts, errorMsg: (msg || '主密码不正确') + suffix });
  },

  startCooldown: function () {
    var self = this;
    this.clearTimer();
    this.setData({ cooldownLeft: COOLDOWN_SECONDS });
    this.timer = setInterval(function () {
      var left = self.data.cooldownLeft - 1;
      if (left <= 0) {
        self.clearTimer();
        self.setData({ cooldownLeft: 0, errorMsg: '' });
      } else {
        self.setData({ cooldownLeft: left });
      }
    }, 1000);
  },

  // 重置旧版本数据
  resetLegacy: function () {
    var self = this;
    wx.showModal({
      title: '重置旧数据',
      content: '将删除旧版本无法解密的数据，然后重新创建密码库。此操作不可恢复。',
      confirmText: '重置',
      confirmColor: '#e94560',
      success: function (res) {
        if (!res.confirm) return;
        app.clearLegacyData();
        self.setData({ legacy: false, errorMsg: '' });
        self.retryRestore();
        wx.showToast({ title: '已重置', icon: 'success' });
      }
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
