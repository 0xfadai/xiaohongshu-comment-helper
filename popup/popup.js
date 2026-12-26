(() => {
  const {
    QUICK_PICK_REGIONS,
    parseRegionInput,
    loadSettings,
    saveSettings,
    onSettingsChanged
  } = window.XHSHelperCommon;

  const els = {
    showFloatingButton: document.getElementById('showFloatingButton'),
    onlyMainComments: document.getElementById('onlyMainComments'),
    syncHidePageComments: document.getElementById('syncHidePageComments'),
    autoLoadMore: document.getElementById('autoLoadMore'),
    autoLoadMaxRounds: document.getElementById('autoLoadMaxRounds'),
    autoLoadTargetVisible: document.getElementById('autoLoadTargetVisible'),
    autoLoadIntervalSec: document.getElementById('autoLoadIntervalSec'),
    regionInput: document.getElementById('regionInput'),
    addRegionBtn: document.getElementById('addRegionBtn'),
    clearRegionBtn: document.getElementById('clearRegionBtn'),
    selectedTags: document.getElementById('selectedTags'),
    quickRegions: document.getElementById('quickRegions'),
    statusText: document.getElementById('statusText')
  };

  let currentSettings = null;

  function showStatus(text) {
    els.statusText.textContent = text;
    clearTimeout(showStatus._timer);
    showStatus._timer = setTimeout(() => {
      els.statusText.textContent = '设置将自动同步到已打开的小红书页面';
    }, 1800);
  }

  function render(settings) {
    currentSettings = settings;
    els.showFloatingButton.checked = settings.showFloatingButton !== false;
    els.onlyMainComments.checked = !!settings.onlyMainComments;
    els.syncHidePageComments.checked = !!settings.syncHidePageComments;
    els.autoLoadMore.checked = !!settings.autoLoadMore;

    if (document.activeElement !== els.autoLoadMaxRounds) {
      els.autoLoadMaxRounds.value = settings.autoLoadMaxRounds;
    }
    if (document.activeElement !== els.autoLoadTargetVisible) {
      els.autoLoadTargetVisible.value = settings.autoLoadTargetVisible;
    }
    if (document.activeElement !== els.autoLoadIntervalSec) {
      els.autoLoadIntervalSec.value = settings.autoLoadIntervalSec;
    }

    const selected = Array.isArray(settings.selectedRegions) ? settings.selectedRegions : [];

    els.selectedTags.innerHTML = '';
    selected.forEach((region) => {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = region;
      const rm = document.createElement('span');
      rm.className = 'tag-remove';
      rm.textContent = '×';
      rm.addEventListener('click', () => {
        update({ selectedRegions: selected.filter((r) => r !== region) }, `已移除 ${region}`);
      });
      tag.appendChild(rm);
      els.selectedTags.appendChild(tag);
    });

    els.quickRegions.innerHTML = '';
    QUICK_PICK_REGIONS.forEach((region) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      const active = selected.includes(region);
      chip.className = 'chip' + (active ? ' active' : '');
      chip.textContent = region;
      chip.addEventListener('click', () => {
        const next = active ? selected.filter((r) => r !== region) : [...selected, region];
        update({ selectedRegions: next }, active ? `已取消 ${region}` : `已添加 ${region}`);
      });
      els.quickRegions.appendChild(chip);
    });
  }

  function update(partial, tip) {
    saveSettings(partial).then((next) => {
      render(next);
      if (tip) showStatus(tip);
    });
  }

  function handleAddInput() {
    const parsed = parseRegionInput(els.regionInput.value);
    if (parsed.length === 0) return;
    const prev = (currentSettings && currentSettings.selectedRegions) || [];
    const next = Array.from(new Set([...prev, ...parsed]));
    els.regionInput.value = '';
    update({ selectedRegions: next }, `已添加：${parsed.join('、')}`);
  }

  els.showFloatingButton.addEventListener('change', () => {
    update({ showFloatingButton: els.showFloatingButton.checked }, '已更新悬浮按钮显示');
  });
  els.onlyMainComments.addEventListener('change', () => {
    update({ onlyMainComments: els.onlyMainComments.checked }, '已更新主评论设置');
  });
  els.syncHidePageComments.addEventListener('change', () => {
    update({ syncHidePageComments: els.syncHidePageComments.checked }, '已更新原网页同步隐藏设置');
  });
  els.autoLoadMore.addEventListener('change', () => {
    update({ autoLoadMore: els.autoLoadMore.checked }, '已更新自动补页开关');
  });
  els.autoLoadMaxRounds.addEventListener('change', () => {
    update({ autoLoadMaxRounds: els.autoLoadMaxRounds.value }, '已更新单批补页上限');
  });
  els.autoLoadTargetVisible.addEventListener('change', () => {
    update({ autoLoadTargetVisible: els.autoLoadTargetVisible.value }, '已更新命中停止条数');
  });
  els.autoLoadIntervalSec.addEventListener('change', () => {
    update({ autoLoadIntervalSec: els.autoLoadIntervalSec.value }, '已更新补页间隔');
  });

  els.addRegionBtn.addEventListener('click', handleAddInput);
  els.regionInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddInput();
    }
  });
  els.clearRegionBtn.addEventListener('click', () => {
    update({ selectedRegions: [] }, '已清空地区筛选');
  });

  loadSettings().then(render);
  onSettingsChanged(render);
})();
