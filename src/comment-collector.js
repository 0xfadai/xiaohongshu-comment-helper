/**
 * 小红书评论区IP筛选与采集助手 - 评论 DOM 采集、IP 提取与可控补页模块
 */
(() => {
  const { normalizeRegion, matchRegions } = window.XHSHelperCommon;

  const NON_REGION_WORDS = new Set([
    '回复', '赞', '点赞', '作者', '置顶', '展开', '收起', '翻译',
    '举报', '删除', '编辑', '刚刚', '昨天', '前天', '热评', '首评',
    '作者赞过', '查看更多', '加载更多', '评论', '分享', '收藏'
  ]);

  const TIME_AND_REGION_RE =
    /^((?:\d+\s*(?:秒|分钟|小时|天|周|个月|月|年)前|刚刚|昨天(?:\s*\d{1,2}:\d{2})?|前天(?:\s*\d{1,2}:\d{2})?|\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}))(?:\s*[·•・|｜\-]?\s+)([\u4e00-\u9fa5A-Za-z·]{2,14})$/;

  const END_TEXT_RE = /(?:到底了|没有更多|THE\s*END|暂无更多评论|已展示全部)/i;

  const MAX_NO_GROWTH_ROUNDS = 2;

  let settings = {
    selectedRegions: [],
    onlyMainComments: false,
    syncHidePageComments: false,
    autoLoadMore: false,
    autoLoadMaxRounds: 8,
    autoLoadTargetVisible: 10,
    autoLoadIntervalSec: 1.2
  };

  let observer = null;
  let scanTimer = null;
  let onUpdateCallback = null;

  // 当前帖子状态
  let activeContainer = null;
  let activeNoteKey = '';
  let collectedComments = [];
  let detectedRegionCounts = new Map();
  let lastNotifiedSignature = '';

  // 自动补页状态
  const loader = {
    running: false,
    timer: null,
    rounds: 0,
    targetVisible: 10,
    noGrowthRounds: 0,
    lastTotal: 0,
    reachedEnd: false,
    batchFinished: false,
    userStopped: false,
    lastRegionKey: ''
  };

  function cleanText(str) {
    return (str || '').replace(/\s+/g, ' ').trim();
  }

  function isValidRegion(raw) {
    if (!raw) return false;
    const t = raw.trim();
    if (t.length < 2 || t.length > 12) return false;
    if (NON_REGION_WORDS.has(t)) return false;
    if (/^\d+$/.test(t)) return false;
    if (/回复|点赞|展开|收起|小时|分钟|秒前|天前|周前|年前|编辑于/.test(t)) return false;
    return true;
  }

  function getMaxRounds() {
    return Math.max(1, Math.min(50, Math.round(Number(settings.autoLoadMaxRounds) || 8)));
  }

  function getTargetVisible() {
    return Math.max(1, Math.min(200, Math.round(Number(settings.autoLoadTargetVisible) || 10)));
  }

  function getIntervalMs() {
    const sec = Number(settings.autoLoadIntervalSec);
    const clamped = Number.isFinite(sec) ? Math.max(0.5, Math.min(15, sec)) : 1.2;
    return Math.round(clamped * 1000);
  }

  /**
   * 定位当前打开帖子（弹窗或详情页）的评论区容器
   */
  function findActiveCommentsContainer() {
    const selectors = [
      '.note-detail-mask .comments-container',
      '#noteContainer .comments-container',
      '.comments-container',
      '.list-container'
    ];
    for (const sel of selectors) {
      const list = Array.from(document.querySelectorAll(sel)).filter((el) => {
        if (!el.isConnected) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 120 && rect.height > 40;
      });
      if (list.length > 0) {
        return list[list.length - 1];
      }
    }
    return null;
  }

  function getNoteKey(container) {
    if (!container) return '';
    const detailRoot =
      container.closest('#noteContainer') ||
      container.closest('.note-detail-mask') ||
      container.closest('.note-container') ||
      document.body;
    const titleEl = detailRoot.querySelector('#detail-title, .title');
    const title = titleEl ? cleanText(titleEl.textContent).slice(0, 30) : '';
    return `${location.pathname}${location.search}#${title}`;
  }

  /**
   * 解析单条评论 DOM 节点（头像、昵称、主页链接、时间、IP属地、内容）
   */
  function parseCommentNode(itemEl, isSub, index) {
    // 1. 用户主页链接
    const profileLink =
      itemEl.querySelector('a.name[href*="/user/profile/"]') ||
      itemEl.querySelector('.author a[href*="/user/profile/"]') ||
      itemEl.querySelector('a[href*="/user/profile/"]');

    let profileUrl = '';
    let userId = '';
    if (profileLink) {
      const href = profileLink.getAttribute('href') || '';
      if (href) {
        try {
          profileUrl = new URL(href, location.origin).href;
        } catch (_) {
          profileUrl = href;
        }
        const m = href.match(/\/user\/profile\/([a-zA-Z0-9]+)/);
        if (m) userId = m[1];
      }
    }

    // 2. 头像（过滤 data:image 占位图，兼容 data-src / srcset / background-image）
    const isUsableImgUrl = (url) => {
      if (!url || typeof url !== 'string') return false;
      const u = url.trim();
      if (!u || u.startsWith('data:image/')) return false;
      return /^https?:\/\/|^\/\//.test(u);
    };
    const pickImgUrl = (img) => {
      if (!img) return '';
      const candidates = [
        img.currentSrc,
        img.getAttribute('src'),
        img.src,
        img.getAttribute('data-src'),
        img.getAttribute('data-original'),
        img.getAttribute('data-lazy-src')
      ];
      const srcset = img.getAttribute('srcset');
      if (srcset) {
        const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
        if (first) candidates.push(first);
      }
      for (const c of candidates) {
        if (isUsableImgUrl(c)) return c.startsWith('//') ? `${location.protocol}${c}` : c;
      }
      return '';
    };

    const avatarImg =
      itemEl.querySelector('.avatar img') ||
      itemEl.querySelector('img.avatar-item') ||
      itemEl.querySelector('a[href*="/user/profile/"] img') ||
      itemEl.querySelector('img');
    let avatar = pickImgUrl(avatarImg);
    if (!avatar) {
      const avatarBox = itemEl.querySelector('.avatar, a[href*="/user/profile/"]');
      if (avatarBox) {
        const bg = window.getComputedStyle(avatarBox).backgroundImage || '';
        const m = bg.match(/url\(["']?([^"')]+)["']?\)/);
        if (m && isUsableImgUrl(m[1])) avatar = m[1];
      }
    }

    // 3. 昵称
    const nameEl =
      itemEl.querySelector('.author .name') ||
      itemEl.querySelector('a.name') ||
      itemEl.querySelector('.author-wrapper .name') ||
      profileLink;
    let nickname = nameEl ? cleanText(nameEl.textContent) : '';
    nickname = nickname.replace(/\s*作者\s*$/, '').trim() || '小红书用户';

    // 4. 评论正文
    const contentEl =
      itemEl.querySelector('.content .note-text') ||
      itemEl.querySelector('.content') ||
      itemEl.querySelector('.note-text');
    let content = '';
    if (contentEl) {
      content = cleanText(contentEl.textContent);
    }

    // 5. 时间 & IP 属地
    let timeText = '';
    let region = '';

    const locEl = itemEl.querySelector('.location, [class*="location"]');
    if (locEl) {
      const candidate = cleanText(locEl.textContent);
      if (isValidRegion(candidate)) {
        region = normalizeRegion(candidate);
      }
    }

    const dateEl = itemEl.querySelector('.info .date, .date');
    if (dateEl) {
      const spans = Array.from(dateEl.querySelectorAll('span'))
        .map((s) => cleanText(s.textContent))
        .filter(Boolean);

      if (spans.length >= 2) {
        timeText = spans[0];
        if (!region && isValidRegion(spans[spans.length - 1])) {
          region = normalizeRegion(spans[spans.length - 1]);
        }
      } else {
        const rawDate = cleanText(dateEl.textContent);
        const m = rawDate.match(TIME_AND_REGION_RE);
        if (m) {
          timeText = m[1];
          if (!region && isValidRegion(m[2])) {
            region = normalizeRegion(m[2]);
          }
        } else {
          timeText = rawDate;
        }
      }
    }

    const domId = itemEl.getAttribute('id') || itemEl.getAttribute('data-id') || '';
    const key = domId || `${userId || nickname}|${timeText}|${content.slice(0, 24)}|${index}`;

    return {
      key,
      el: itemEl,
      isSub,
      userId,
      nickname,
      avatar,
      profileUrl,
      region,
      timeText,
      content
    };
  }

  /**
   * 扫描评论区所有一级与二级评论
   */
  function collectFromContainer(container) {
    if (!container || !container.isConnected) return [];

    const results = [];
    const seenEls = new Set();

    // 优先按小红书经典结构 .parent-comment 遍历（精准区分一级主评论与二级回复）
    const parentBlocks = Array.from(container.querySelectorAll('.parent-comment'));
    if (parentBlocks.length > 0) {
      parentBlocks.forEach((parentBlock) => {
        const allItems = Array.from(parentBlock.querySelectorAll('.comment-item'));
        allItems.forEach((itemEl, idx) => {
          if (seenEls.has(itemEl)) return;
          seenEls.add(itemEl);
          const isSub =
            idx > 0 ||
            itemEl.classList.contains('comment-item-sub') ||
            !!itemEl.closest('.reply-container');
          const parsed = parseCommentNode(itemEl, isSub, results.length);
          if (parsed.content || parsed.nickname !== '小红书用户') {
            results.push(parsed);
          }
        });
      });
      return results;
    }

    // 兜底：直接扫描 .comment-item
    const flatItems = Array.from(container.querySelectorAll('.comment-item, [class*="comment-item"]'));
    flatItems.forEach((itemEl) => {
      if (seenEls.has(itemEl)) return;
      // 跳过包含其他 comment-item 的外层包装
      if (itemEl.querySelector('.comment-item')) return;
      seenEls.add(itemEl);
      const isSub =
        itemEl.classList.contains('comment-item-sub') ||
        !!itemEl.closest('.reply-container');
      const parsed = parseCommentNode(itemEl, isSub, results.length);
      if (parsed.content || parsed.nickname !== '小红书用户') {
        results.push(parsed);
      }
    });

    return results;
  }

  function hasReachedEnd(container) {
    if (!container || !container.isConnected) return false;
    const endEl =
      container.querySelector('.end-container, .no-more, [class*="end-container"]') ||
      container.lastElementChild;
    if (endEl && !endEl.classList.contains('parent-comment') && !endEl.classList.contains('comment-item')) {
      const text = cleanText(endEl.textContent);
      if (text && text.length <= 30 && END_TEXT_RE.test(text)) {
        return true;
      }
    }
    return false;
  }

  function findScrollContainer(container) {
    let cur = container;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const style = window.getComputedStyle(cur);
      const oy = style.overflowY;
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.clientHeight > 120) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function triggerOneLoadStep(container) {
    if (!container || !container.isConnected) return;
    const scrollEl = findScrollContainer(container);
    const isPageScroll =
      scrollEl === document.documentElement ||
      scrollEl === document.body ||
      scrollEl === document.scrollingElement;

    if (!isPageScroll) {
      const maxTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      if (maxTop > 0) {
        scrollEl.scrollTop = Math.max(0, maxTop - 40);
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
      scrollEl.dispatchEvent(new Event('scroll', { bubbles: true }));
      scrollEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 360, bubbles: true, cancelable: true }));
    } else {
      const tail = container.lastElementChild;
      if (tail) {
        tail.scrollIntoView({ block: 'end', behavior: 'auto' });
      }
      window.dispatchEvent(new Event('scroll'));
    }
  }

  function stopLoader(byUser = false) {
    if (loader.timer) {
      clearTimeout(loader.timer);
      loader.timer = null;
    }
    loader.running = false;
    if (byUser) {
      loader.userStopped = true;
    }
    notifyUI();
  }

  function resetLoaderForNewNote() {
    stopLoader(false);
    loader.rounds = 0;
    loader.noGrowthRounds = 0;
    loader.lastTotal = 0;
    loader.reachedEnd = false;
    loader.batchFinished = false;
    loader.userStopped = false;
  }

  function getFilteredComments(searchKeyword = '') {
    const selected = settings.selectedRegions || [];
    const kw = (searchKeyword || '').trim().toLowerCase();

    return collectedComments.filter((item) => {
      if (settings.onlyMainComments && item.isSub) return false;
      if (selected.length > 0 && !matchRegions(item.region, selected)) return false;
      if (kw) {
        const hay = `${item.nickname} ${item.content} ${item.region}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  /**
   * 可选：同步在原网页评论区隐藏不匹配的评论
   */
  function applyPageCommentVisibility() {
    if (!activeContainer || !activeContainer.isConnected) return;

    const selected = settings.selectedRegions || [];
    const shouldFilterPage = !!settings.syncHidePageComments && (selected.length > 0 || !!settings.onlyMainComments);

    if (!shouldFilterPage) {
      activeContainer.querySelectorAll('.xhs-helper-page-hidden').forEach((el) => {
        el.classList.remove('xhs-helper-page-hidden');
      });
      return;
    }

    collectedComments.forEach((item) => {
      if (!item.el || !item.el.isConnected) return;
      const keep =
        (!settings.onlyMainComments || !item.isSub) &&
        (selected.length === 0 || matchRegions(item.region, selected));

      const targetEl = !item.isSub && item.el.closest('.parent-comment')
        ? item.el.closest('.parent-comment')
        : item.el;

      if (keep) {
        targetEl.classList.remove('xhs-helper-page-hidden');
        item.el.classList.remove('xhs-helper-page-hidden');
      } else {
        if (item.isSub) {
          item.el.classList.add('xhs-helper-page-hidden');
        } else {
          targetEl.classList.add('xhs-helper-page-hidden');
        }
      }
    });
  }

  function startBatchLoad(targetVisible) {
    if (!activeContainer || !activeContainer.isConnected || loader.running) return;

    loader.running = true;
    loader.rounds = 0;
    loader.noGrowthRounds = 0;
    loader.lastTotal = collectedComments.length;
    loader.targetVisible = targetVisible;
    loader.batchFinished = false;
    loader.userStopped = false;

    const step = () => {
      if (!activeContainer || !activeContainer.isConnected || !loader.running) {
        stopLoader(false);
        return;
      }

      refresh(true);

      if (loader.rounds > 0) {
        if (collectedComments.length > loader.lastTotal) {
          loader.noGrowthRounds = 0;
          loader.lastTotal = collectedComments.length;
        } else {
          loader.noGrowthRounds += 1;
        }
      }

      if (hasReachedEnd(activeContainer)) {
        loader.reachedEnd = true;
        loader.batchFinished = true;
        stopLoader(false);
        return;
      }

      const filteredCount = getFilteredComments().length;
      const hasRegionFilter = (settings.selectedRegions || []).length > 0;
      const reachedTarget = hasRegionFilter && filteredCount >= loader.targetVisible;
      const reachedLimit = loader.rounds >= getMaxRounds();
      const stalled = loader.noGrowthRounds >= MAX_NO_GROWTH_ROUNDS;

      if (reachedTarget || reachedLimit || stalled) {
        loader.batchFinished = true;
        stopLoader(false);
        return;
      }

      loader.rounds += 1;
      triggerOneLoadStep(activeContainer);
      notifyUI();

      loader.timer = setTimeout(step, getIntervalMs());
    };

    step();
  }

  function getSnapshot() {
    return {
      hasNoteOpen: !!(activeContainer && activeContainer.isConnected),
      comments: collectedComments,
      detectedRegionCounts,
      loader: {
        running: loader.running,
        rounds: loader.rounds,
        maxRounds: getMaxRounds(),
        reachedEnd: loader.reachedEnd
      }
    };
  }

  function buildSnapshotSignature(snap) {
    const ld = snap.loader;
    const head = `${snap.hasNoteOpen ? 1 : 0}|${ld.running ? 1 : 0}|${ld.rounds}|${ld.maxRounds}|${ld.reachedEnd ? 1 : 0}|${snap.comments.length}`;
    const body = snap.comments
      .map((c) => `${c.key}\u0001${c.nickname}\u0001${c.avatar}\u0001${c.region}\u0001${c.content}\u0001${c.isSub ? 1 : 0}`)
      .join('\u0002');
    return `${head}\u0003${body}`;
  }

  function notifyUI(force = false) {
    if (typeof onUpdateCallback !== 'function') return;
    const snap = getSnapshot();
    const sig = buildSnapshotSignature(snap);
    if (!force && sig === lastNotifiedSignature) {
      return;
    }
    lastNotifiedSignature = sig;
    onUpdateCallback(snap);
  }

  function refresh(skipAutoTrigger = false) {
    const container = findActiveCommentsContainer();
    const noteKey = getNoteKey(container);

    if (container !== activeContainer || noteKey !== activeNoteKey) {
      activeContainer = container;
      activeNoteKey = noteKey;
      resetLoaderForNewNote();
    }

    if (!activeContainer) {
      collectedComments = [];
      detectedRegionCounts = new Map();
      notifyUI();
      return;
    }

    const selected = settings.selectedRegions || [];
    const regionKey = selected.slice().sort().join('|');
    if (loader.lastRegionKey !== regionKey) {
      stopLoader(false);
      loader.lastRegionKey = regionKey;
      loader.rounds = 0;
      loader.noGrowthRounds = 0;
      loader.batchFinished = false;
      loader.userStopped = false;
      loader.reachedEnd = hasReachedEnd(activeContainer);
    }

    collectedComments = collectFromContainer(activeContainer);

    const counts = new Map();
    collectedComments.forEach((c) => {
      if (settings.onlyMainComments && c.isSub) return;
      if (c.region) {
        counts.set(c.region, (counts.get(c.region) || 0) + 1);
      }
    });
    detectedRegionCounts = counts;

    if (hasReachedEnd(activeContainer)) {
      loader.reachedEnd = true;
    }

    applyPageCommentVisibility();
    notifyUI(false);

    // 仅当用户主动开启了“自动补页”且选定了地区、命中不足目标条数时触发
    const targetVisible = getTargetVisible();
    const visibleCount = getFilteredComments().length;
    if (
      !skipAutoTrigger &&
      !!settings.autoLoadMore &&
      selected.length > 0 &&
      collectedComments.length > 0 &&
      visibleCount < targetVisible &&
      !loader.running &&
      !loader.batchFinished &&
      !loader.userStopped &&
      !loader.reachedEnd
    ) {
      startBatchLoad(targetVisible);
    }
  }

  function scheduleRefresh(delay = 220) {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => refresh(false), delay);
  }

  function triggerManualLoadMore() {
    if (!activeContainer) return;
    if (loader.running) {
      stopLoader(true);
    } else {
      const currentVisible = getFilteredComments().length;
      loader.reachedEnd = false;
      loader.batchFinished = false;
      loader.userStopped = false;
      startBatchLoad(currentVisible + getTargetVisible());
    }
  }

  function setConfig(nextSettings) {
    const prevAuto = !!settings.autoLoadMore;
    settings = { ...settings, ...nextSettings };
    if (!settings.autoLoadMore && prevAuto) {
      stopLoader(true);
    } else if (settings.autoLoadMore && !prevAuto) {
      loader.userStopped = false;
      loader.batchFinished = false;
    }
    refresh(false);
    notifyUI(true);
  }

  function start(callback) {
    onUpdateCallback = callback;
    if (observer) return;

    observer = new MutationObserver((mutations) => {
      const onlyInternal = mutations.every(
        (m) => m.target instanceof Element && m.target.closest('#xhs-helper-root')
      );
      if (onlyInternal) return;
      scheduleRefresh(200);
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'data-src']
    });

    // 原评论区懒加载头像加载完成后自动补齐
    document.addEventListener(
      'load',
      (e) => {
        const target = e.target;
        if (
          target instanceof HTMLImageElement &&
          target.closest('.comments-container, .list-container') &&
          !target.closest('#xhs-helper-root')
        ) {
          scheduleRefresh(150);
        }
      },
      true
    );

    scheduleRefresh(400);
  }

  window.XHSHelperCollector = {
    start,
    setConfig,
    refresh,
    getSnapshot,
    getFilteredComments,
    triggerManualLoadMore,
    stopLoader
  };
})();
