/**
 * 小红书评论区IP筛选与采集助手 - 悬浮按钮 & 采集筛选抽屉面板
 */
(() => {
  const {
    QUICK_PICK_REGIONS,
    normalizeRegion,
    parseRegionInput,
    saveSettings,
    exportCommentsCsv
  } = window.XHSHelperCommon;

  const collector = window.XHSHelperCollector;

  let settings = {};
  let latestSnapshot = null;
  let isDrawerOpen = false;
  let searchKeyword = '';
  let refs = null;
  let lastControlsSig = '';
  let lastListSig = '';
  const renderedCardsByKey = new Map();

  function stopKeyPropagation(el) {
    ['keydown', 'keyup', 'keypress'].forEach((evt) => {
      el.addEventListener(evt, (e) => e.stopPropagation());
    });
  }

  function makeFabDraggable(fab) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    fab.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      const rect = fab.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      fab.style.transition = 'none';
      fab.style.transform = 'none';
      fab.style.right = 'auto';
      fab.style.left = `${startLeft}px`;
      fab.style.top = `${startTop}px`;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      const maxLeft = Math.max(8, window.innerWidth - fab.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - fab.offsetHeight - 8);
      const nextLeft = Math.max(8, Math.min(maxLeft, startLeft + dx));
      const nextTop = Math.max(8, Math.min(maxTop, startTop + dy));
      fab.style.left = `${nextLeft}px`;
      fab.style.top = `${nextTop}px`;
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      fab.style.transition = '';
    });

    fab.addEventListener('click', () => {
      if (moved) {
        moved = false;
        return;
      }
      toggleDrawer(true);
    });
  }

  function makeDrawerDraggable(drawer, handle) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest('button, a, input')) return;
      dragging = true;
      const rect = drawer.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      drawer.style.transform = 'none';
      drawer.style.right = 'auto';
      drawer.style.left = `${startLeft}px`;
      drawer.style.top = `${startTop}px`;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const maxLeft = Math.max(8, window.innerWidth - drawer.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - 60);
      const nextLeft = Math.max(8, Math.min(maxLeft, startLeft + dx));
      const nextTop = Math.max(8, Math.min(maxTop, startTop + dy));
      drawer.style.left = `${nextLeft}px`;
      drawer.style.top = `${nextTop}px`;
    });

    window.addEventListener('mouseup', () => {
      dragging = false;
    });
  }

  function mountUI() {
    if (document.getElementById('xhs-helper-root')) return;

    const root = document.createElement('div');
    root.id = 'xhs-helper-root';

    root.innerHTML = `
      <div class="xhs-helper-fab" title="打开小红书评论区IP筛选与采集面板（可自由拖动到任意位置）">
        <span class="xhs-helper-fab-title">IP采集</span>
        <span class="xhs-helper-fab-badge">0</span>
      </div>

      <div class="xhs-helper-drawer xhs-helper-hidden">
        <div class="xhs-helper-header" title="按住标题栏可拖动窗口">
          <div class="xhs-helper-header-left">
            <span class="xhs-helper-logo-dot"></span>
            <span class="xhs-helper-header-title">小红书评论 IP 筛选采集</span>
          </div>
          <div class="xhs-helper-header-actions">
            <button type="button" class="xhs-helper-btn xhs-helper-btn-mini" data-action="export">导出CSV</button>
            <button type="button" class="xhs-helper-close-btn" data-action="close" title="收起">×</button>
          </div>
        </div>

        <div class="xhs-helper-filters">
          <div class="xhs-helper-row">
            <input type="text" class="xhs-helper-input" data-field="region" placeholder="输入IP地区，如：广东 浙江（回车生效）" />
            <button type="button" class="xhs-helper-btn xhs-helper-btn-primary" data-action="add-region">筛选</button>
            <button type="button" class="xhs-helper-btn" data-action="toggle-regions">地区 ▾</button>
            <button type="button" class="xhs-helper-btn" data-action="clear-regions">清空</button>
          </div>

          <div class="xhs-helper-tags"></div>

          <div class="xhs-helper-dropdown xhs-helper-hidden">
            <div class="xhs-helper-dropdown-sec" data-sec="detected">
              <div class="xhs-helper-dropdown-title">当前帖子已出现的地区（点击切换多选）</div>
              <div class="xhs-helper-chip-grid" data-grid="detected"></div>
            </div>
            <div class="xhs-helper-dropdown-sec">
              <div class="xhs-helper-dropdown-title">常用地区快选</div>
              <div class="xhs-helper-chip-grid" data-grid="preset"></div>
            </div>
          </div>

          <div class="xhs-helper-row" style="margin-top: 7px;">
            <input type="text" class="xhs-helper-input" data-field="keyword" placeholder="搜索昵称或评论关键词…" />
            <button type="button" class="xhs-helper-btn" data-action="refresh">刷新</button>
          </div>

          <div class="xhs-helper-checks">
            <label class="xhs-helper-check-label">
              <input type="checkbox" data-check="onlyMain" />
              <span>只看主评论</span>
            </label>
            <label class="xhs-helper-check-label" title="开启后同步隐藏原网页评论区里不匹配的评论">
              <input type="checkbox" data-check="syncPage" />
              <span>同步过滤原评论区</span>
            </label>
            <label class="xhs-helper-check-label" title="默认关闭；勾选后命中不足时自动下拉加载更多评论">
              <input type="checkbox" data-check="autoLoad" />
              <span>自动补页</span>
            </label>
          </div>

          <div class="xhs-helper-status-bar">
            <span class="xhs-helper-stats">等待打开帖子…</span>
            <div class="xhs-helper-status-actions">
              <button type="button" class="xhs-helper-btn xhs-helper-btn-mini" data-action="toggle-params" title="设置自动补页页数、命中条数和间隔">⚙</button>
              <button type="button" class="xhs-helper-btn xhs-helper-btn-mini" data-action="load-more">继续加载</button>
            </div>
          </div>

          <div class="xhs-helper-params xhs-helper-hidden">
            <label class="xhs-helper-param-item">
              <span>补页</span>
              <input type="number" class="xhs-helper-param-input" data-param="rounds" min="1" max="50" step="1" />
              <span>页</span>
            </label>
            <label class="xhs-helper-param-item">
              <span>命中</span>
              <input type="number" class="xhs-helper-param-input" data-param="target" min="1" max="200" step="1" />
              <span>条停</span>
            </label>
            <label class="xhs-helper-param-item">
              <span>间隔</span>
              <input type="number" class="xhs-helper-param-input" data-param="interval" min="0.5" max="15" step="0.1" />
              <span>秒</span>
            </label>
          </div>
        </div>

        <div class="xhs-helper-list"></div>
      </div>
    `;

    document.body.appendChild(root);

    refs = {
      root,
      fab: root.querySelector('.xhs-helper-fab'),
      fabBadge: root.querySelector('.xhs-helper-fab-badge'),
      drawer: root.querySelector('.xhs-helper-drawer'),
      closeBtn: root.querySelector('[data-action="close"]'),
      exportBtn: root.querySelector('[data-action="export"]'),
      regionInput: root.querySelector('[data-field="region"]'),
      keywordInput: root.querySelector('[data-field="keyword"]'),
      addRegionBtn: root.querySelector('[data-action="add-region"]'),
      toggleRegionsBtn: root.querySelector('[data-action="toggle-regions"]'),
      clearRegionsBtn: root.querySelector('[data-action="clear-regions"]'),
      refreshBtn: root.querySelector('[data-action="refresh"]'),
      toggleParamsBtn: root.querySelector('[data-action="toggle-params"]'),
      loadMoreBtn: root.querySelector('[data-action="load-more"]'),
      tagsWrap: root.querySelector('.xhs-helper-tags'),
      dropdown: root.querySelector('.xhs-helper-dropdown'),
      detectedSec: root.querySelector('[data-sec="detected"]'),
      detectedGrid: root.querySelector('[data-grid="detected"]'),
      presetGrid: root.querySelector('[data-grid="preset"]'),
      onlyMainCheck: root.querySelector('[data-check="onlyMain"]'),
      syncPageCheck: root.querySelector('[data-check="syncPage"]'),
      autoLoadCheck: root.querySelector('[data-check="autoLoad"]'),
      statsEl: root.querySelector('.xhs-helper-stats'),
      paramsPanel: root.querySelector('.xhs-helper-params'),
      paramRounds: root.querySelector('[data-param="rounds"]'),
      paramTarget: root.querySelector('[data-param="target"]'),
      paramInterval: root.querySelector('[data-param="interval"]'),
      listEl: root.querySelector('.xhs-helper-list')
    };

    makeFabDraggable(refs.fab);
    makeDrawerDraggable(refs.drawer, root.querySelector('.xhs-helper-header'));

    refs.closeBtn.addEventListener('click', () => toggleDrawer(false));

    const commitRegions = (nextRegions) => {
      const unique = Array.from(new Set(nextRegions.map(normalizeRegion).filter(Boolean)));
      saveSettings({ selectedRegions: unique });
    };

    const handleAddRegion = () => {
      const parsed = parseRegionInput(refs.regionInput.value);
      if (parsed.length === 0) return;
      refs.regionInput.value = '';
      commitRegions([...(settings.selectedRegions || []), ...parsed]);
    };

    refs.addRegionBtn.addEventListener('click', handleAddRegion);
    refs.regionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddRegion();
      }
    });
    stopKeyPropagation(refs.regionInput);
    stopKeyPropagation(refs.keywordInput);
    stopKeyPropagation(refs.paramRounds);
    stopKeyPropagation(refs.paramTarget);
    stopKeyPropagation(refs.paramInterval);

    refs.keywordInput.addEventListener('input', () => {
      searchKeyword = refs.keywordInput.value;
      renderList();
    });

    refs.toggleRegionsBtn.addEventListener('click', () => {
      const hidden = refs.dropdown.classList.toggle('xhs-helper-hidden');
      refs.toggleRegionsBtn.textContent = hidden ? '地区 ▾' : '地区 ▴';
    });

    refs.clearRegionsBtn.addEventListener('click', () => {
      refs.regionInput.value = '';
      collector.stopLoader(false);
      commitRegions([]);
    });

    refs.refreshBtn.addEventListener('click', () => {
      collector.refresh(false);
    });

    refs.onlyMainCheck.addEventListener('change', () => {
      saveSettings({ onlyMainComments: refs.onlyMainCheck.checked });
    });

    refs.syncPageCheck.addEventListener('change', () => {
      saveSettings({ syncHidePageComments: refs.syncPageCheck.checked });
    });

    refs.autoLoadCheck.addEventListener('change', () => {
      saveSettings({ autoLoadMore: refs.autoLoadCheck.checked });
    });

    refs.toggleParamsBtn.addEventListener('click', () => {
      refs.paramsPanel.classList.toggle('xhs-helper-hidden');
    });

    refs.paramRounds.addEventListener('change', () => {
      saveSettings({ autoLoadMaxRounds: refs.paramRounds.value });
    });

    refs.paramTarget.addEventListener('change', () => {
      saveSettings({ autoLoadTargetVisible: refs.paramTarget.value });
    });

    refs.paramInterval.addEventListener('change', () => {
      saveSettings({ autoLoadIntervalSec: refs.paramInterval.value });
    });

    refs.loadMoreBtn.addEventListener('click', () => {
      collector.triggerManualLoadMore();
    });

    refs.exportBtn.addEventListener('click', () => {
      const items = collector.getFilteredComments(searchKeyword);
      if (items.length === 0) return;
      exportCommentsCsv(items, '小红书评论采集');
    });
  }

  function toggleDrawer(open) {
    if (!refs) return;
    isDrawerOpen = typeof open === 'boolean' ? open : !isDrawerOpen;
    if (isDrawerOpen) {
      refs.drawer.classList.remove('xhs-helper-hidden');
      refs.fab.classList.add('xhs-helper-hidden');
      collector.refresh(false);
    } else {
      refs.drawer.classList.add('xhs-helper-hidden');
      if (settings.showFloatingButton !== false) {
        refs.fab.classList.remove('xhs-helper-hidden');
      }
    }
  }

  function renderControls() {
    if (!refs) return;

    const showFab = settings.showFloatingButton !== false;
    if (!isDrawerOpen) {
      refs.fab.classList.toggle('xhs-helper-hidden', !showFab);
    }

    refs.onlyMainCheck.checked = !!settings.onlyMainComments;
    refs.syncPageCheck.checked = !!settings.syncHidePageComments;
    refs.autoLoadCheck.checked = !!settings.autoLoadMore;

    if (document.activeElement !== refs.paramRounds) {
      refs.paramRounds.value = settings.autoLoadMaxRounds || 8;
    }
    if (document.activeElement !== refs.paramTarget) {
      refs.paramTarget.value = settings.autoLoadTargetVisible || 10;
    }
    if (document.activeElement !== refs.paramInterval) {
      refs.paramInterval.value = settings.autoLoadIntervalSec || 1.2;
    }

    const selected = settings.selectedRegions || [];

    const detectedMap = (latestSnapshot && latestSnapshot.detectedRegionCounts) || new Map();
    const detectedEntries = Array.from(detectedMap.entries()).sort((a, b) => b[1] - a[1]);

    // 控件区签名比对：选中地区和检测到的地区均未变化时，不重建标签和地区按钮 DOM
    const controlsSig = `${selected.join(',')}|${detectedEntries.map(([r, c]) => `${r}:${c}`).join(',')}`;
    if (controlsSig === lastControlsSig) {
      return;
    }
    lastControlsSig = controlsSig;

    refs.tagsWrap.innerHTML = '';
    selected.forEach((region) => {
      const tag = document.createElement('span');
      tag.className = 'xhs-helper-tag';
      tag.textContent = region;
      const rm = document.createElement('span');
      rm.className = 'xhs-helper-tag-rm';
      rm.textContent = '×';
      rm.addEventListener('click', () => {
        saveSettings({ selectedRegions: selected.filter((r) => r !== region) });
      });
      tag.appendChild(rm);
      refs.tagsWrap.appendChild(tag);
    });

    refs.detectedGrid.innerHTML = '';
    if (detectedEntries.length === 0) {
      refs.detectedSec.classList.add('xhs-helper-hidden');
    } else {
      refs.detectedSec.classList.remove('xhs-helper-hidden');
      detectedEntries.forEach(([region, count]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        const active = selected.includes(region);
        chip.className = 'xhs-helper-chip' + (active ? ' active' : '');
        chip.textContent = `${region} (${count})`;
        chip.addEventListener('click', () => {
          const next = active ? selected.filter((r) => r !== region) : [...selected, region];
          saveSettings({ selectedRegions: next });
        });
        refs.detectedGrid.appendChild(chip);
      });
    }

    refs.presetGrid.innerHTML = '';
    QUICK_PICK_REGIONS.forEach((region) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      const active = selected.includes(region);
      chip.className = 'xhs-helper-chip' + (active ? ' active' : '');
      chip.textContent = region;
      chip.addEventListener('click', () => {
        const next = active ? selected.filter((r) => r !== region) : [...selected, region];
        saveSettings({ selectedRegions: next });
      });
      refs.presetGrid.appendChild(chip);
    });
  }

  function createCommentCard(item) {
    const card = document.createElement('div');
    card.className = 'xhs-helper-card';

    const href = item.profileUrl || 'javascript:void(0)';
    const hasLink = !!item.profileUrl;

    const avatarLink = document.createElement('a');
    avatarLink.className = 'xhs-helper-avatar-link';
    avatarLink.href = href;
    if (hasLink) {
      avatarLink.target = '_blank';
      avatarLink.rel = 'noopener noreferrer';
      avatarLink.title = `前往 ${item.nickname} 的主页`;
    }

    if (item.avatar) {
      const img = document.createElement('img');
      img.className = 'xhs-helper-avatar';
      img.src = item.avatar;
      img.alt = item.nickname;
      img.loading = 'eager';
      img.decoding = 'async';
      img.addEventListener('error', () => {
        avatarLink.innerHTML = `<div class="xhs-helper-avatar-fallback">${(item.nickname || '红').slice(0, 1)}</div>`;
      });
      avatarLink.appendChild(img);
    } else {
      avatarLink.innerHTML = `<div class="xhs-helper-avatar-fallback">${(item.nickname || '红').slice(0, 1)}</div>`;
    }

    const body = document.createElement('div');
    body.className = 'xhs-helper-card-body';

    const top = document.createElement('div');
    top.className = 'xhs-helper-card-top';

    const userWrap = document.createElement('div');
    userWrap.className = 'xhs-helper-user-wrap';

    const nameLink = document.createElement('a');
    nameLink.className = 'xhs-helper-nickname';
    nameLink.textContent = item.nickname;
    nameLink.href = href;
    if (hasLink) {
      nameLink.target = '_blank';
      nameLink.rel = 'noopener noreferrer';
      nameLink.title = `点击跳转 ${item.nickname} 的主页`;
    }
    userWrap.appendChild(nameLink);

    const ipBadge = document.createElement('span');
    ipBadge.className = 'xhs-helper-ip-badge';
    ipBadge.textContent = item.region || '未知IP';
    userWrap.appendChild(ipBadge);

    if (item.isSub) {
      const subBadge = document.createElement('span');
      subBadge.className = 'xhs-helper-sub-badge';
      subBadge.textContent = '回复';
      userWrap.appendChild(subBadge);
    }

    top.appendChild(userWrap);

    if (hasLink) {
      const profileBtn = document.createElement('a');
      profileBtn.className = 'xhs-helper-profile-btn';
      profileBtn.href = href;
      profileBtn.target = '_blank';
      profileBtn.rel = 'noopener noreferrer';
      profileBtn.textContent = '主页 ↗';
      top.appendChild(profileBtn);
    }

    const contentEl = document.createElement('div');
    contentEl.className = 'xhs-helper-content';
    contentEl.textContent = item.content || '（无文字内容）';

    body.appendChild(top);
    body.appendChild(contentEl);

    if (item.timeText) {
      const metaEl = document.createElement('div');
      metaEl.className = 'xhs-helper-meta';
      metaEl.textContent = item.timeText;
      body.appendChild(metaEl);
    }

    card.appendChild(avatarLink);
    card.appendChild(body);
    return card;
  }

  function renderList() {
    if (!refs) return;

    const snap = latestSnapshot || collector.getSnapshot();
    const filtered = collector.getFilteredComments(searchKeyword);
    const total = snap.comments.length;

    refs.fabBadge.textContent = String(filtered.length);
    refs.exportBtn.disabled = filtered.length === 0;

    if (!snap.hasNoteOpen) {
      refs.statsEl.textContent = '未检测到已打开的帖子';
      refs.loadMoreBtn.disabled = true;
      refs.loadMoreBtn.textContent = '继续加载';
      refs.loadMoreBtn.classList.remove('xhs-helper-btn-loading');

      if (lastListSig !== '__NO_NOTE__') {
        lastListSig = '__NO_NOTE__';
        renderedCardsByKey.clear();
        refs.listEl.innerHTML = `
          <div class="xhs-helper-empty">
            请先在小红书页面点击进入任意一篇帖子。<br/>
            打开帖子后，这里会自动采集并按 IP 属地筛选评论。
          </div>
        `;
      }
      return;
    }

    const ld = snap.loader;
    if (ld.running) {
      refs.loadMoreBtn.textContent = '停止';
      refs.loadMoreBtn.disabled = false;
      refs.loadMoreBtn.classList.add('xhs-helper-btn-loading');
      refs.statsEl.innerHTML = `已采 ${total} · 命中 <strong>${filtered.length}</strong>（补页 ${ld.rounds}/${ld.maxRounds}…）`;
    } else if (ld.reachedEnd) {
      refs.loadMoreBtn.textContent = '已到底';
      refs.loadMoreBtn.disabled = true;
      refs.loadMoreBtn.classList.remove('xhs-helper-btn-loading');
      refs.statsEl.innerHTML = `已采 ${total} · 命中 <strong>${filtered.length}</strong> · 已到底`;
    } else {
      refs.loadMoreBtn.textContent = '继续加载';
      refs.loadMoreBtn.disabled = false;
      refs.loadMoreBtn.classList.remove('xhs-helper-btn-loading');
      refs.statsEl.innerHTML = `已采 ${total} · 命中 <strong>${filtered.length}</strong> 条`;
    }

    if (filtered.length === 0) {
      const emptySig = total === 0 ? '__EMPTY_0__' : '__EMPTY_FILTERED__';
      if (lastListSig !== emptySig) {
        lastListSig = emptySig;
        renderedCardsByKey.clear();
        const tip =
          total === 0
            ? '当前帖子暂无评论或评论正在加载中…'
            : '当前已加载的评论中没有符合筛选条件的记录。<br/>可点击上方「继续加载」或勾选「自动补页」查看更多评论。';
        refs.listEl.innerHTML = `<div class="xhs-helper-empty">${tip}</div>`;
      }
      return;
    }

    // 列表签名比对：结果未变时直接跳过，避免头像和名字频闪
    const nextListSig = filtered
      .map((item) => `${item.key}|${item.nickname}|${item.avatar}|${item.region}|${item.content}|${item.isSub ? 1 : 0}`)
      .join('\n');

    if (nextListSig === lastListSig) {
      return;
    }
    lastListSig = nextListSig;

    // 复用已渲染且内容未变的卡片 DOM（特别是 <img> 头像），彻底杜绝重载闪烁
    const nextKeys = new Set();
    const prevScrollTop = refs.listEl.scrollTop;
    const frag = document.createDocumentFragment();

    filtered.forEach((item) => {
      const itemSig = `${item.nickname}|${item.avatar}|${item.region}|${item.content}|${item.timeText}|${item.profileUrl}`;
      nextKeys.add(item.key);
      const cached = renderedCardsByKey.get(item.key);
      if (cached && cached.sig === itemSig) {
        frag.appendChild(cached.el);
      } else {
        const cardEl = createCommentCard(item);
        renderedCardsByKey.set(item.key, { sig: itemSig, el: cardEl });
        frag.appendChild(cardEl);
      }
    });

    // 清理已不在当前筛选结果中的缓存项
    for (const key of Array.from(renderedCardsByKey.keys())) {
      if (!nextKeys.has(key)) {
        renderedCardsByKey.delete(key);
      }
    }

    refs.listEl.innerHTML = '';
    refs.listEl.appendChild(frag);
    refs.listEl.scrollTop = prevScrollTop;
  }

  function updateSettings(nextSettings) {
    settings = nextSettings;
    mountUI();
    renderControls();
    renderList();
  }

  function updateSnapshot(snapshot) {
    latestSnapshot = snapshot;
    mountUI();
    renderControls();
    renderList();
  }

  window.XHSHelperUI = {
    mountUI,
    updateSettings,
    updateSnapshot,
    toggleDrawer
  };
})();
