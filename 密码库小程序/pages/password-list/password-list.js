// pages/password-list/password-list.js
var app = getApp();
var Categories = require('../../utils/categories.js');
var Security = require('../../utils/security.js');

Page({
  data: {
    isDark: false,
    passwords: [],
    total: 0,
    shown: 0,
    searchKeyword: '',
    isSearching: false,
    currentCategory: 'all',
    categories: Categories.FILTERS,
    showEmpty: false,
    screenCenterY: 0,
    emptyType: 'empty',
    banner: null
  },

  onLoad: function () {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (!app.ensureUnlocked()) return;
    // 提前获取主题状态
    this.setData({ isDark: app.globalData.isDark, screenCenterY: this.getScreenCenterY() });
    this.refresh();
  },

  getScreenCenterY: function () {
    if (!wx.getWindowInfo) return 0;
    var info = wx.getWindowInfo();
    // 将屏幕中线换算到原生导航栏下方的页面坐标。
    var top = info.screenTop || (info.screenHeight - info.windowHeight);
    var center = info.screenHeight / 2 - top;
    return center > 0 && center < info.windowHeight ? center : 0;
  },

  onResize: function () {
    this.setData({ screenCenterY: this.getScreenCenterY() });
  },

  onShow: function () {
    if (!app.ensureUnlocked()) return;
    this.refresh();
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
  },

  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  refresh: function () {
    var all = app.globalData.passwords || [];
    var keyword = this.data.searchKeyword;
    var category = this.data.currentCategory;
    var searched = app.searchPasswords(keyword);
    var display = app.sortByUpdated(app.filterByCategory(searched, category));

    var categories = Categories.FILTERS.map(function (c) {
      var count = c.id === 'all' ? searched.length : searched.filter(function (p) { return p.category === c.id; }).length;
      return { id: c.id, name: c.name, icon: c.icon, count: count };
    });

    var showEmpty = display.length === 0;
    var emptyType = 'empty';
    if (showEmpty) {
      if (all.length === 0) emptyType = 'empty';
      else if (keyword) emptyType = 'noResult';
      else emptyType = 'noCategory';
    }

    var audit = Security.auditPasswords(all);
    var banner = audit.issueCount > 0 ? {
      weak: audit.weak.length, reused: audit.reused.length, old: audit.old.length, issueCount: audit.issueCount
    } : null;

    this.setData({
      passwords: display, shown: display.length, total: all.length,
      categories: categories, showEmpty: showEmpty, emptyType: emptyType, banner: banner
    });
  },

  onSearchInput: function (e) {
    this.setData({ searchKeyword: e.detail.value, isSearching: !!e.detail.value });
    this.refresh();
  },

  clearSearch: function () {
    this.setData({ searchKeyword: '', isSearching: false });
    this.refresh();
  },

  selectCategory: function (e) {
    this.setData({ currentCategory: e.currentTarget.dataset.category });
    this.refresh();
  },

  stopPropagation: function () {},
  goToAddPassword: function () { wx.navigateTo({ url: '/pages/add-password/add-password' }); },
  goToDetail: function (e) { wx.navigateTo({ url: '/pages/password-detail/password-detail?id=' + e.currentTarget.dataset.id }); },
  goToSecurityCheck: function () { wx.navigateTo({ url: '/pages/security-check/security-check' }); },
  goToSettings: function () { wx.navigateTo({ url: '/pages/settings/settings' }); },

  copyUsername: function (e) {
    var username = e.currentTarget.dataset.username;
    if (!username) return wx.showToast({ title: '这条没有账号', icon: 'none' });
    this.copyText(username, '账号已复制');
  },

  copyPassword: function (e) {
    var password = e.currentTarget.dataset.password;
    if (!password) return wx.showToast({ title: '这条没有密码', icon: 'none' });
    this.copyText(password, '密码已复制');
  },

  copyText: function (text, tip) {
    wx.setClipboardData({
      data: String(text),
      success: function () { wx.showToast({ title: tip, icon: 'none' }); }
    });
  },

  lockVault: function () {
    wx.showModal({
      title: '锁定密码库',
      content: '锁定后需要重新输入主密码才能查看。',
      confirmText: '锁定',
      success: function (res) {
        if (!res.confirm) return;
        app.lock();
        wx.reLaunch({ url: '/pages/index/index' });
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
