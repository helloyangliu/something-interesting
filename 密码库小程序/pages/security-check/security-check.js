// pages/security-check/security-check.js
var app = getApp();
var Security = require('../../utils/security.js');

Page({
  data: {
    isDark: false, // 新增：双主题状态
    total: 0,
    report: null,
    loading: true,
    safe: false
  },

  onLoad: function () {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (!app.ensureUnlocked()) return;
    this.runAudit();
  },

  onShow: function () {
    if (!app.ensureUnlocked()) return;
    // 每次进页面，同步全局主题状态
    this.setData({ isDark: app.globalData.isDark });
    app.updateNavBarColor();
    
    this.runAudit();
  },

  // 新增：切换主题
  toggleTheme: function () {
    var currentMode = app.toggleTheme();
    this.setData({ isDark: currentMode });
  },

  runAudit: function () {
    var list = app.globalData.passwords || [];
    var report = Security.auditPasswords(list);
    this.setData({
      total: report.total,
      report: report,
      loading: false,
      safe: report.issueCount === 0
    });
  },

  goToDetail: function (e) {
    var id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/password-detail/password-detail?id=' + id });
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