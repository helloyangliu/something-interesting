// pages/password-detail/password-detail.js
var app = getApp();
var passwordUtil = require('../../utils/password.js');
var Random = require('../../utils/random.js');
var Categories = require('../../utils/categories.js');

Page({
  data: {
    isDark: false, // 新增：双主题状态
    id: '',
    entry: null,
    showPassword: false,
    copiedField: '',
    strength: null,
    createdAtText: '',
    updatedAtText: ''
  },

  onLoad: function (options) {
    if (!app.ensureUnlocked()) return;
    // 本页含明文密码，禁止转发/分享，防止误操作泄密
    wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    var id = (options && options.id) || '';
    this.setData({ id: id });
    this.loadEntry();
  },

  // 离开本页时恢复分享菜单，避免影响其他页面
  onHide: function () {
    this.pendingReplacement = null;
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
  },

  onUnload: function () {
    this.pendingReplacement = null;
  },

  onShow: function () {
    // 每次进页面，同步全局主题状态
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
    
    // 从编辑页返回时刷新
    if (this.data.id) this.loadEntry();
  },

  // 新增：切换主题
  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  loadEntry: function () {
    var entry = app.getPasswordById(this.data.id);
    if (!entry) {
      wx.showToast({ title: '条目不存在', icon: 'none' });
      setTimeout(function () { wx.navigateBack(); }, 800);
      return;
    }
    this.setData({
      entry: entry,
      strength: passwordUtil.checkPasswordStrength(entry.password),
      createdAtText: this.formatTime(entry.createdAt),
      updatedAtText: this.formatTime(entry.updatedAt)
    });
  },

  formatTime: function (iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  },

  togglePassword: function () {
    this.setData({ showPassword: !this.data.showPassword });
  },

  copyField: function (e) {
    var field = e.currentTarget.dataset.field;
    var value = this.data.entry ? this.data.entry[field] : '';
    if (!value) {
      wx.showToast({ title: '没有内容可复制', icon: 'none' });
      return;
    }
    this.copyText(value, field);
  },

  copyText: function (value, field) {
    var self = this;
    wx.setClipboardData({
      data: String(value),
      success: function () {
        self.setData({ copiedField: field });
        wx.showToast({ title: '已复制', icon: 'none' });
        setTimeout(function () { self.setData({ copiedField: '' }); }, 1600);
      }
    });
  },

  openUrl: function () {
    var url = this.data.entry && this.data.entry.url;
    if (!url) return;
    this.copyText(url, 'url');
  },

  goToEdit: function () {
    wx.navigateTo({ url: '/pages/add-password/add-password?id=' + this.data.id });
  },

  deletePassword: function () {
    var self = this;
    wx.showModal({
      title: '确认删除',
      content: '删除后无法恢复，确定删除「' + (this.data.entry ? this.data.entry.name : '') + '」吗？',
      confirmText: '删除',
      confirmColor: '#e94560',
      success: function (res) {
        if (!res.confirm) return;
        if (!app.deletePassword(self.data.id)) return wx.showToast({ title: '删除失败', icon: 'none' });
        wx.showToast({ title: '已删除', icon: 'success' });
        setTimeout(function () { wx.navigateBack(); }, 700);
      }
    });
  },

  regeneratePassword: function () {
    if (this.pendingReplacement) return;
    var self = this;
    var id = this.data.id;
    var request = {};
    this.pendingReplacement = request;
    wx.showModal({
      title: '重新生成密码',
      content: '将生成一个 20 位高强度密码并直接替换当前密码，随后可以在对应网站改密码。',
      confirmText: '生成',
      fail: function () {
        if (self.pendingReplacement === request) self.pendingReplacement = null;
      },
      success: async function (res) {
        if (self.pendingReplacement !== request) return;
        if (!res.confirm) { self.pendingReplacement = null; return; }
        var ready = await Random.ready();
        if (self.pendingReplacement !== request) return;
        self.pendingReplacement = null;
        if (self.data.id !== id || !app.ensureUnlocked()) return;
        if (!ready) return wx.showToast({ title: '无法获取安全随机数，请重试', icon: 'none' });
        var pwd;
        try { pwd = passwordUtil.generatePassword(20, {
          uppercase: true, lowercase: true, numbers: true, symbols: true
        }); } catch (e) { return wx.showToast({ title: '密码生成失败，请重试', icon: 'none' }); }
        if (!app.updatePassword(id, { password: pwd })) return wx.showToast({ title: '保存失败', icon: 'none' });
        self.loadEntry();
        self.setData({ showPassword: true });
        wx.showToast({ title: '已替换，记得保存到对应网站', icon: 'none' });
      }
    });
  }
});
