// pages/password-generator/password-generator.js
var passwordUtil = require('../../utils/password.js');

var HISTORY_KEY = 'passwordHistory';
var HISTORY_MAX = 10;

Component({
  properties: {
    isDark: Boolean
  },

  data: {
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

  lifetimes: {
    attached: function () {
      var history = [];
      try {
        history = getApp().loadGeneratorHistory();
      } catch (e) {
        history = [];
        this.historyUnavailable = true;
        wx.showToast({ title: '历史未能解密或迁移', icon: 'none' });
      }
      this.setData({ history: history });
      this.generate();
    }
  },

  methods: {
    // ---------------- 生成 ----------------

    generate: function () {
      var d = this.data;
      var password;
      try { password = passwordUtil.generatePassword(d.length, {
        uppercase: d.uppercase,
        lowercase: d.lowercase,
        numbers: d.numbers,
        symbols: d.symbols,
        excludeAmbiguous: d.excludeAmbiguous
      }); } catch (e) {
        this.setData({ generatedPassword: '', strength: null });
        wx.showToast({ title: '安全随机源未就绪，请重试', icon: 'none' });
        return '';
      }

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
      if (this.historyUnavailable) return;
      var history = this.data.history.filter(function (h) { return h.password !== pwd; });
      history.unshift({ password: pwd, time: this.nowText() });
      history = history.slice(0, HISTORY_MAX);
      try {
        getApp().saveGeneratorHistory(history);
        this.setData({ history: history });
      } catch (e) {
        wx.showToast({ title: '生成历史未保存', icon: 'none' });
      }
    },

    nowText: function () {
      var d = new Date();
      var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
      return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    },

    usePassword: function () {
      var pwd = this.data.generatedPassword;
      if (pwd) this.triggerEvent('usepassword', { password: pwd });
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
        content: '将删除本机保存的密码生成历史，确定继续吗？',
        confirmText: '清空',
        success: function (res) {
          if (!res.confirm) return;
          try {
            wx.removeStorageSync(HISTORY_KEY);
            self.historyUnavailable = false;
            self.setData({ history: [] });
          } catch (e) { wx.showToast({ title: '清空历史失败', icon: 'none' }); }
        }
      });
    }
  }
});
