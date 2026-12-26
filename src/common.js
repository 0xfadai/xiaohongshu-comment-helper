/**
 * 小红书评论区IP筛选与采集助手 - 公共配置与工具
 */
(() => {
  const STORAGE_KEY = 'xhs_comment_helper_settings_v1';

  const DEFAULT_SETTINGS = {
    showFloatingButton: true,
    selectedRegions: [],
    onlyMainComments: false,
    syncHidePageComments: false,
    autoLoadMore: false,
    autoLoadMaxRounds: 8,
    autoLoadTargetVisible: 10,
    autoLoadIntervalSec: 1.2
  };

  const QUICK_PICK_REGIONS = [
    '广东', '北京', '上海', '江苏', '浙江', '四川', '山东', '河南',
    '湖北', '湖南', '福建', '安徽', '河北', '陕西', '重庆', '辽宁',
    '江西', '广西', '云南', '山西', '贵州', '黑龙江', '吉林', '天津',
    '内蒙古', '新疆', '甘肃', '海南', '宁夏', '青海', '西藏',
    '香港', '澳门', '台湾'
  ];

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function sanitizeSettings(raw) {
    const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    merged.showFloatingButton = merged.showFloatingButton !== false;
    merged.selectedRegions = Array.isArray(merged.selectedRegions) ? merged.selectedRegions : [];
    merged.onlyMainComments = !!merged.onlyMainComments;
    merged.syncHidePageComments = !!merged.syncHidePageComments;
    merged.autoLoadMore = !!merged.autoLoadMore;
    merged.autoLoadMaxRounds = Math.round(clampNumber(merged.autoLoadMaxRounds, 1, 50, DEFAULT_SETTINGS.autoLoadMaxRounds));
    merged.autoLoadTargetVisible = Math.round(clampNumber(merged.autoLoadTargetVisible, 1, 200, DEFAULT_SETTINGS.autoLoadTargetVisible));
    merged.autoLoadIntervalSec = Math.round(clampNumber(merged.autoLoadIntervalSec, 0.5, 15, DEFAULT_SETTINGS.autoLoadIntervalSec) * 10) / 10;
    return merged;
  }

  function normalizeRegion(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim();
    if (!s) return '';
    s = s.replace(/^中国(?=(香港|澳门|台湾))/, '');
    s = s.replace(/(省|市|自治区|特别行政区|壮族自治区|回族自治区|维吾尔自治区)$/, '');
    return s.trim();
  }

  function parseRegionInput(input) {
    if (!input || typeof input !== 'string') return [];
    const parts = input
      .split(/[\s,，、;；|｜/]+/)
      .map(normalizeRegion)
      .filter(Boolean);
    return Array.from(new Set(parts));
  }

  function matchRegions(commentRegion, selectedRegions) {
    if (!selectedRegions || selectedRegions.length === 0) return true;
    const normComment = normalizeRegion(commentRegion);
    if (!normComment) return false;
    return selectedRegions.some((target) => {
      const normTarget = normalizeRegion(target);
      if (!normTarget) return false;
      return (
        normComment === normTarget ||
        normComment.includes(normTarget) ||
        normTarget.includes(normComment)
      );
    });
  }

  function loadSettings() {
    return new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get([STORAGE_KEY], (res) => {
          resolve(sanitizeSettings(res && res[STORAGE_KEY] ? res[STORAGE_KEY] : {}));
        });
      } else {
        resolve(sanitizeSettings({}));
      }
    });
  }

  function saveSettings(partial) {
    return loadSettings().then((current) => {
      const next = sanitizeSettings({ ...current, ...partial });
      return new Promise((resolve) => {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ [STORAGE_KEY]: next }, () => resolve(next));
        } else {
          resolve(next);
        }
      });
    });
  }

  function onSettingsChanged(callback) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[STORAGE_KEY]) {
          callback(sanitizeSettings(changes[STORAGE_KEY].newValue || {}));
        }
      });
    }
  }

  function escapeCsvCell(val) {
    const str = String(val == null ? '' : val).replace(/\r?\n/g, ' ');
    if (/[",]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportCommentsCsv(items, filenamePrefix = '小红书评论采集') {
    const headers = ['昵称', 'IP属地', '类型', '时间', '评论内容', '用户主页'];
    const rows = [headers.map(escapeCsvCell).join(',')];
    items.forEach((item) => {
      rows.push(
        [
          item.nickname,
          item.region || '未知',
          item.isSub ? '二级回复' : '主评论',
          item.timeText || '',
          item.content || '',
          item.profileUrl || ''
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    });
    const bom = '\uFEFF';
    const blob = new Blob([bom + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `${filenamePrefix}_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.XHSHelperCommon = {
    DEFAULT_SETTINGS,
    QUICK_PICK_REGIONS,
    STORAGE_KEY,
    clampNumber,
    sanitizeSettings,
    normalizeRegion,
    parseRegionInput,
    matchRegions,
    loadSettings,
    saveSettings,
    onSettingsChanged,
    exportCommentsCsv
  };
})();
