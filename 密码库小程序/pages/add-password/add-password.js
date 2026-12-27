// pages/add-password/add-password.js
var app = getApp();
var passwordUtil = require('../../utils/password.js');
var Categories = require('../../utils/categories.js');

Page({
  data: {
    isDark: false, // 新增：双主题状态
    isEdit: false,
    showGenerator: false,
    generatorReady: false,
    id: '',
    name: '',
    username: '',
    password: '',
    url: '',
    notes: '',
    category: 'other',
    icon: '🔑',
    showPassword: false,
    showIconPicker: false,
    strength: null,
    saving: false,
    categories: Categories.CATEGORIES,
    icons: Categories.ICONS
  },

  onLoad: function (options) {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (!app.ensureUnlocked()) return;
    var opts = options || {};

    if (opts.id) {
      var entry = app.getPasswordById(opts.id);
      if (!entry) {
        wx.showToast({ title: '条目不存在', icon: 'none' });
        setTimeout(function () { wx.navigateBack(); }, 800);
        return;
      }
      wx.setNavigationBarTitle({ title: '编辑密码' });
      this.setData({
        isEdit: true,
        id: entry.id,
        name: entry.name,
        username: entry.username,
        password: entry.password,
        url: entry.url || '',
        notes: entry.notes || '',
        category: entry.category,
        icon: entry.icon || '🔑',
        strength: passwordUtil.checkPasswordStrength(entry.password)
      });
    } else {
      wx.setNavigationBarTitle({ title: '添加密码' });
      // 从破译页带密码过来：直接预填
      if (opts.pwd) {
        var prefill = '';
        try {
          prefill = decodeURIComponent(opts.pwd);
        } catch (e) {
          prefill = opts.pwd;
        }
        this.setData({
          password: prefill,
          showPassword: true,
          strength: passwordUtil.checkPasswordStrength(prefill)
        });
        wx.showToast({ title: '已填入破译结果', icon: 'none' });
      }
    }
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

  // ---------------- 输入 ----------------

  onInput: function (e) {
    var field = e.currentTarget.dataset.field;
    var value = e.detail.value;
    var patch = {};
    patch[field] = value;
    if (field === 'password') {
      patch.strength = value ? passwordUtil.checkPasswordStrength(value) : null;
    }
    this.setData(patch);
  },

  togglePassword: function () {
    this.setData({ showPassword: !this.data.showPassword });
  },

  // ---------------- 分类 / 图标 ----------------

  selectCategory: function (e) {
    this.setData({ category: e.currentTarget.dataset.category });
  },

  selectIcon: function (e) {
    this.setData({ icon: e.currentTarget.dataset.icon, showIconPicker: false });
  },

  showIconPicker: function () {
    this.setData({ showIconPicker: true });
  },

  closeIconPicker: function () {
    this.setData({ showIconPicker: false });
  },

  stopPropagation: function () {},

  // ---------------- 生成器 ----------------

  goToGenerator: function () {
    if (this.data.showGenerator || this.data.saving) return;
    this.setData({ showGenerator: true, generatorReady: true });
    wx.setNavigationBarTitle({ title: '密码生成器' });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  showForm: function () {
    if (!this.data.showGenerator) return;
    this.setData({ showGenerator: false });
    wx.setNavigationBarTitle({ title: this.data.isEdit ? '编辑密码' : '添加密码' });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  acceptPassword: function (e) {
    var pwd = e.detail.password;
    if (!pwd) return;
    this.setData({
      password: pwd,
      showPassword: true,
      strength: passwordUtil.checkPasswordStrength(pwd)
    });
    this.showForm();
    wx.showToast({ title: '已填入生成的密码', icon: 'none' });
  },

  // ---------------- 保存 ----------------

  savePassword: function () {
    if (this.data.saving) return;

    var name = String(this.data.name || '').trim();
    var username = String(this.data.username || '').trim();
    var password = String(this.data.password || '');

    if (!name) return wx.showToast({ title: '请输入名称', icon: 'none' });
    if (!username) return wx.showToast({ title: '请输入账号', icon: 'none' });
    if (!password) return wx.showToast({ title: '请输入密码', icon: 'none' });

    var self = this;
    var excludeId = this.data.isEdit ? this.data.id : null;

    if (app.isDuplicate(name, username, excludeId)) {
      wx.showModal({
        title: '可能重复',
        content: '已经有一条「' + name + ' + ' + username + '」了，还要再存一条吗？',
        confirmText: '仍要保存',
        success: function (res) {
          if (res.confirm) self.doSave();
        }
      });
      return;
    }

    this.doSave();
  },

  doSave: function () {
    var d = this.data;
    var category = Categories.normalizeCategory(d.category);
    var entry = {
      name: String(d.name || '').trim(),
      username: String(d.username || '').trim(),
      password: String(d.password || ''),
      url: String(d.url || '').trim(),
      notes: String(d.notes || '').trim(),
      category: category,
      categoryName: Categories.categoryName(category),
      icon: d.icon
    };

    this.setData({ saving: true });

    var ok;
    var tip;
    if (d.isEdit) {
      ok = app.updatePassword(d.id, entry);
      tip = '已更新';
    } else {
      ok = !!app.addPassword(entry);
      tip = '已保存';
    }

    if (!ok) {
      this.setData({ saving: false });
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
      return;
    }

    wx.showToast({ title: tip, icon: 'success' });
    setTimeout(function () {
      var pages = getCurrentPages();
      if (pages.length > 1) {
        wx.navigateBack();
      } else {
        wx.reLaunch({ url: '/pages/password-list/password-list' });
      }
    }, 700);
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