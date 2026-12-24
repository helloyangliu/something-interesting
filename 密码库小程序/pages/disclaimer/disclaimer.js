// pages/disclaimer/disclaimer.js
var app = getApp();

Page({
  data: {
    isDark: false, // 新增：双主题状态
    agreed: false
  },

  onLoad: function () {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    // 已同意过则直接进入，不再重复拦截
    if (app.hasAgreed()) {
      wx.redirectTo({ url: '/pages/index/index' });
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

  toggleAgree: function () {
    this.setData({ agreed: !this.data.agreed });
  },

  goToIndex: function () {
    if (!this.data.agreed) {
      wx.showToast({ title: '请先阅读并同意', icon: 'none' });
      return;
    }
    app.setAgreed();
    wx.redirectTo({ url: '/pages/index/index' });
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