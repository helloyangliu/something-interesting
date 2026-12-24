// utils/categories.js - 分类与图标常量（各页面共用，避免重复定义）

var CATEGORIES = [
  { id: 'social', name: '社交', icon: '💬' },
  { id: 'finance', name: '金融', icon: '💰' },
  { id: 'work', name: '工作', icon: '💼' },
  { id: 'shopping', name: '购物', icon: '🛒' },
  { id: 'game', name: '游戏', icon: '🎮' },
  { id: 'other', name: '其他', icon: '📌' }
];

// 列表页顶部的筛选项（含「全部」）
var FILTERS = [{ id: 'all', name: '全部', icon: '📁' }].concat(CATEGORIES);

var ICONS = [
  '🔑', '💬', '💰', '💼', '🛒', '🎮', '📧', '🌐', '📱', '💻',
  '☁️', '🎵', '📚', '🏠', '🚗', '✈️', '🏦', '🎬', '🛡️', '📶'
];

function getCategory(id) {
  for (var i = 0; i < CATEGORIES.length; i++) {
    if (CATEGORIES[i].id === id) return CATEGORIES[i];
  }
  return null;
}

function categoryName(id) {
  var c = getCategory(id);
  return c ? c.name : '其他';
}

function categoryIcon(id) {
  var c = getCategory(id);
  return c ? c.icon : '📌';
}

// 把任意输入归一化到合法分类 id
function normalizeCategory(id) {
  return getCategory(id) ? id : 'other';
}

module.exports = {
  CATEGORIES: CATEGORIES,
  FILTERS: FILTERS,
  ICONS: ICONS,
  getCategory: getCategory,
  categoryName: categoryName,
  categoryIcon: categoryIcon,
  normalizeCategory: normalizeCategory
};
