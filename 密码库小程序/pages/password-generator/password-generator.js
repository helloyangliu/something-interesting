// pages/password-generator/password-generator.js
var passwordUtil = require('../../utils/password.js');
var app = getApp();

var HISTORY_KEY = 'passwordHistory';
var HISTORY_MAX = 10;

Page({
  data: {
    isDark: false, // 新增：双主题状态
    fromAdd: false,          // 是否从「添加密码」页进入（决定是否显示「用这个密码」）
    presetId: 'standard',
    presets: passwordUtil.PRESETS,
    length: 16,
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
    excludeAmbiguous: false,
    generatedPassword: '',
    strength: null,
    history: []
  },

  onLoad: function (options) {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    var opts = options || {};
    var fromAdd = opts.from === 'add';

    var history = [];
    try {
      history = wx.getStorageSync(HISTORY_KEY) || [];
    } catch (e) {
      history = [];
    }

    this.setData({ fromAdd: fromAdd, history: history });
    this.generate();
  },

  // 新增：每次显示时同步全局主题
  onShow: function () {
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
  },

  // 新增：切换主题
  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  // ---------------- 生成 ----------------

  generate: function () {
    var d = this.data;
    var password = passwordUtil.generatePassword(d.length, {
      uppercase: d.uppercase,
      lowercase: d.lowercase,
      numbers: d.numbers,
      symbols: d.symbols,
      excludeAmbiguous: d.excludeAmbiguous
    });

    this.setData({
      generatedPassword: password,
      strength: passwordUtil.checkPasswordStrength(password)
    });
    return password;
  },

  // ---------------- 预设 ----------------

  selectPreset: function (e) {
    var id = e.currentTarget.dataset.id;
    var preset = passwordUtil.getPreset(id);
    if (!preset || preset.custom) {
      // 自定义：保留当前勾选，只切标记
      this.setData({ presetId: 'custom' });
      return;
    }

    this.setData({
      presetId: id,
      length: preset.length,
      uppercase: !!preset.uppercase,
      lowercase: !!preset.lowercase,
      numbers: !!preset.numbers,
      symbols: !!preset.symbols,
      excludeAmbiguous: !!preset.excludeAmbiguous
    });
    this.generate();
  },

  // ---------------- 选项 ----------------

  onLengthChange: function (e) {
    this.setData({ length: e.detail.value, presetId: 'custom' });
    this.generate();
  },

  toggleOption: function (e) {
    var option = e.currentTarget.dataset.option;
    var patch = { presetId: 'custom' };
    patch[option] = !this.data[option];

    // 至少要留一个字符类，不能让用户把密码"优化"成空
    var next = Object.assign({}, this.data, patch);
    if (!next.uppercase && !next.lowercase && !next.numbers && !next.symbols) {
      wx.showToast({ title: '至少保留一种字符', icon: 'none' });
      return;
    }

    this.setData(patch);
    this.generate();
  },

  toggleAmbiguous: function () {
    this.setData({
      excludeAmbiguous: !this.data.excludeAmbiguous,
      presetId: 'custom'
    });
    this.generate();
  },

  // ---------------- 输出 ----------------

  copyPassword: function () {
    var pwd = this.data.generatedPassword;
    if (!pwd) return;

    var self = this;
    wx.setClipboardData({
      data: pwd,
      success: function () {
        self.saveHistory(pwd);
        wx.showToast({ title: '已复制到剪贴板', icon: 'none' });
      }
    });
  },

  saveHistory: function (pwd) {
    var history = this.data.history.filter(function (h) { return h.password !== pwd; });
    history.unshift({ password: pwd, time: this.nowText() });
    history = history.slice(0, HISTORY_MAX);
    this.setData({ history: history });
    try {
      wx.setStorageSync(HISTORY_KEY, history);
    } catch (e) {
      console.error('保存生成历史失败:', e);
    }
  },

  nowText: function () {
    var d = new Date();
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  },

  // 把密码回传给「添加密码」页（走事件通道）
  usePassword: function () {
    var pwd = this.data.generatedPassword;
    if (!pwd) return;

    var channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
    if (channel && channel.emit) {
      channel.emit('acceptPassword', pwd);
      wx.navigateBack();
    } else {
      // 兜底：直接复制
      this.copyPassword();
    }
  },

  // ---------------- 历史记录 ----------------

  selectFromHistory: function (e) {
    var password = e.currentTarget.dataset.password;
    this.setData({
      generatedPassword: password,
      strength: passwordUtil.checkPasswordStrength(password)
    });
  },

  clearHistory: function () {
    var self = this;
    wx.showModal({
      title: '清空历史记录',
      content: '生成历史里保存的都是明文密码，清掉更安全。',
      confirmText: '清空',
      success: function (res) {
        if (!res.confirm) return;
        self.setData({ history: [] });
        wx.removeStorageSync(HISTORY_KEY);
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