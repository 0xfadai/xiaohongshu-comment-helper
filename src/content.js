/**
 * 小红书评论区IP筛选与采集助手 - 内容脚本主入口
 */
(() => {
  const { loadSettings, onSettingsChanged } = window.XHSHelperCommon;
  const collector = window.XHSHelperCollector;
  const ui = window.XHSHelperUI;

  function applySettings(next) {
    collector.setConfig(next);
    ui.updateSettings(next);
  }

  loadSettings().then((initial) => {
    ui.mountUI();
    applySettings(initial);
    collector.start((snapshot) => {
      ui.updateSnapshot(snapshot);
    });
  });

  onSettingsChanged((next) => {
    applySettings(next);
  });

  // 监听 SPA 路由切换，快速刷新当前帖子评论采集
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      setTimeout(() => collector.refresh(false), 400);
    }
  }, 700);
})();
