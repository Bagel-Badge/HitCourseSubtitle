// ==UserScript==
// @name         哈工大威海课程回放字幕时间轴
// @namespace    https://course.hitwh.edu.cn/
// @version      0.1.2
// @description  读取哈工大（威海）课程回放播放器字幕，生成可跳转时间轴并支持 TXT/SRT/JSON 导出
// @author       Codex
// @match        https://course.hitwh.edu.cn/kindlink/frontend/player*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const APP_ID = 'hit-course-subtitle-timeline';
  const TAB_ID = `${APP_ID}-tab`;
  const STYLE_ID = `${APP_ID}-style`;
  const ACTIVE_CLASS = `${APP_ID}__cue--active`;

  const state = {
    player: null,
    cues: [],
    isOpen: false,
    activeIndex: -1,
    mountedInSidebar: false,
    refreshTimer: 0,
    activeTimer: 0,
    observer: null,
    tabsContainer: null,
  };

  function $(selector, root = document) {
    return root.querySelector(selector);
  }

  function $all(selector, root = document) {
    return Array.from(root.querySelectorAll(selector));
  }

  function createElement(tagName, options = {}) {
    const element = document.createElement(tagName);
    const { className, textContent, attributes, dataset } = options;

    if (className) element.className = className;
    if (textContent !== undefined) element.textContent = textContent;
    if (attributes) {
      Object.entries(attributes).forEach(([key, value]) => {
        if (value !== undefined && value !== null) element.setAttribute(key, String(value));
      });
    }
    if (dataset) {
      Object.entries(dataset).forEach(([key, value]) => {
        if (value !== undefined && value !== null) element.dataset[key] = String(value);
      });
    }

    return element;
  }

  function injectStyles() {
    if ($(`#${STYLE_ID}`)) return;

    const style = createElement('style', { attributes: { id: STYLE_ID } });
    style.textContent = `
      #${APP_ID} {
        box-sizing: border-box;
        margin: 0;
        color: #1f2329;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
      }

      #${APP_ID}.${APP_ID}--floating {
        position: fixed;
        right: 18px;
        top: 96px;
        z-index: 99999;
        width: 380px;
        max-width: calc(100vw - 36px);
        margin: 0;
      }

      #${APP_ID}.${APP_ID}--integrated {
        display: none;
        height: calc(100vh - 112px);
        min-height: 420px;
        overflow: hidden;
      }

      #${APP_ID}.${APP_ID}--integrated.${APP_ID}--open {
        display: flex;
        flex-direction: column;
      }

      #${APP_ID}.${APP_ID}--integrated > .${APP_ID}__button {
        display: none;
      }

      #${TAB_ID} {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        height: 56px;
        margin: 0 16px 0 0;
        padding: 0;
        color: #1f2329;
        cursor: pointer;
        font-size: 16px;
        line-height: 24px;
        white-space: nowrap;
      }

      #${TAB_ID} .kdl-tabs-tab-btn {
        outline: none;
      }

      #${TAB_ID}::after {
        position: absolute;
        right: 0;
        bottom: 0;
        left: 0;
        height: 2px;
        border-radius: 2px 2px 0 0;
        background: transparent;
        content: "";
      }

      #${TAB_ID}:hover,
      #${TAB_ID}.${APP_ID}__tab--active {
        color: #1d70f2;
      }

      #${TAB_ID}.${APP_ID}__tab--active {
        font-weight: 600;
      }

      #${TAB_ID}.${APP_ID}__tab--active::after {
        background: #1d70f2;
      }

      .${APP_ID}--native-hidden > .kdl-tabs-content-holder {
        display: none !important;
      }

      .${APP_ID}--native-hidden .kdl-tabs-ink-bar {
        display: none !important;
      }

      .${APP_ID}--native-hidden .kdl-tabs-tab-active:not(#${TAB_ID}) .kdl-tabs-tab-btn {
        color: #1f2329 !important;
        font-weight: 400 !important;
      }

      .${APP_ID}__button {
        width: 100%;
        height: 36px;
        border: 1px solid #1d70f2;
        border-radius: 4px;
        background: #1d70f2;
        color: #fff;
        cursor: pointer;
        font-size: 14px;
        font-weight: 500;
        line-height: 34px;
        text-align: center;
      }

      .${APP_ID}__button:hover {
        background: #4784ff;
        border-color: #4784ff;
      }

      .${APP_ID}__panel {
        display: none;
        flex: 1;
        min-height: 0;
        border: 0;
        border-top: 1px solid #e5e6eb;
        border-radius: 0;
        background: #fff;
        box-shadow: none;
        overflow: hidden;
      }

      #${APP_ID}.${APP_ID}--floating .${APP_ID}__panel {
        margin-top: 8px;
        border: 1px solid #e5e6eb;
        border-radius: 6px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
      }

      #${APP_ID}.${APP_ID}--floating .${APP_ID}__list {
        max-height: min(58vh, 620px);
      }

      #${APP_ID}.${APP_ID}--open .${APP_ID}__panel {
        display: flex;
        flex-direction: column;
      }

      .${APP_ID}__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 12px;
        border-bottom: 1px solid #edf0f5;
        flex-shrink: 0;
      }

      .${APP_ID}__title {
        min-width: 0;
        font-size: 14px;
        font-weight: 600;
        line-height: 20px;
        color: #1f2329;
      }

      .${APP_ID}__count {
        margin-left: 6px;
        color: #7f848a;
        font-size: 12px;
        font-weight: 400;
      }

      .${APP_ID}__actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      .${APP_ID}__action {
        height: 28px;
        padding: 0 8px;
        border: 1px solid #d9dce1;
        border-radius: 4px;
        background: #fff;
        color: #1f2329;
        cursor: pointer;
        font-size: 12px;
        line-height: 26px;
      }

      .${APP_ID}__action:hover {
        border-color: #1d70f2;
        color: #1d70f2;
      }

      .${APP_ID}__action--close {
        width: 28px;
        padding: 0;
        font-size: 18px;
        line-height: 24px;
      }

      .${APP_ID}__status {
        padding: 14px 12px;
        color: #7f848a;
        font-size: 13px;
        line-height: 20px;
      }

      .${APP_ID}__list {
        flex: 1;
        min-height: 0;
        max-height: none;
        overflow-y: auto;
        padding: 6px 0 12px;
      }

      .${APP_ID}__cue {
        display: grid;
        grid-template-columns: 92px minmax(0, 1fr);
        gap: 8px;
        width: 100%;
        padding: 8px 12px;
        border: 0;
        background: transparent;
        color: #1f2329;
        cursor: pointer;
        font: inherit;
        text-align: left;
      }

      .${APP_ID}__cue:hover {
        background: #f5f8ff;
      }

      .${APP_ID}__cue.${ACTIVE_CLASS} {
        background: #e8f1ff;
      }

      .${APP_ID}__time {
        color: #1d70f2;
        font-size: 12px;
        line-height: 20px;
        white-space: nowrap;
      }

      .${APP_ID}__text {
        color: #1f2329;
        font-size: 13px;
        line-height: 20px;
        word-break: break-word;
      }
    `;
    document.head.appendChild(style);
  }

  function getPlayerRoot() {
    return $('.multi-player-root');
  }

  function getPlayer() {
    const root = getPlayerRoot();
    const player = root && root.player;
    if (player && typeof player.textTracks === 'function') {
      state.player = player;
      return player;
    }

    return state.player;
  }

  function getTrackCues(track) {
    if (!track) return [];
    if (Array.isArray(track.cues_)) return track.cues_;
    if (track.cues && typeof track.cues.length === 'number') return Array.from(track.cues);
    return [];
  }

  function readSubtitleCues() {
    const player = getPlayer();
    if (!player) return [];

    const tracks = player.textTracks();
    const result = [];

    Array.from({ length: tracks.length }, (_, index) => tracks[index])
      .filter((track) => ['subtitles', 'captions'].includes(track && track.kind))
      .forEach((track) => {
        getTrackCues(track).forEach((cue) => {
          const text = normalizeText(cue && cue.text);
          const start = Number(cue && cue.startTime);
          const end = Number(cue && cue.endTime);

          if (!text || !Number.isFinite(start)) return;

          result.push({
            index: result.length + 1,
            start,
            end: Number.isFinite(end) ? end : start,
            text,
          });
        });
      });

    return result.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  function normalizeText(text) {
    return String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function formatShortTime(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const totalSeconds = Math.floor(value);
    const minutes = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatSrtTime(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    const secs = Math.floor(value % 60);
    const millis = Math.floor((value - Math.floor(value)) * 1000);

    return [
      String(hours).padStart(2, '0'),
      String(minutes).padStart(2, '0'),
      String(secs).padStart(2, '0'),
    ].join(':') + `,${String(millis).padStart(3, '0')}`;
  }

  function getBaseFileName() {
    const title = document.title || '课程字幕';
    const cleanTitle = title
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);

    return `${cleanTitle || '课程字幕'}-字幕`;
  }

  function buildTxt(cues) {
    return cues
      .map((cue) => `[${formatShortTime(cue.start)} - ${formatShortTime(cue.end)}] ${cue.text}`)
      .join('\n');
  }

  function buildSrt(cues) {
    return cues
      .map((cue, index) => [
        String(index + 1),
        `${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}`,
        cue.text,
      ].join('\n'))
      .join('\n\n');
  }

  function buildJson(cues) {
    return JSON.stringify({
      title: document.title || '',
      url: location.href,
      exportedAt: new Date().toISOString(),
      subtitles: cues,
    }, null, 2);
  }

  function downloadFile(extension, content, mimeType) {
    const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = createElement('a', {
      attributes: {
        href: url,
        download: `${getBaseFileName()}.${extension}`,
      },
    });

    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportSubtitles(type) {
    const cues = state.cues.length ? state.cues : refreshCues();
    if (!cues.length) {
      setStatus('未找到字幕，无法导出。可以先打开播放器的字幕按钮后再刷新。');
      return;
    }

    if (type === 'txt') downloadFile('txt', buildTxt(cues), 'text/plain');
    if (type === 'srt') downloadFile('srt', buildSrt(cues), 'application/x-subrip');
    if (type === 'json') downloadFile('json', buildJson(cues), 'application/json');
  }

  function findNativeTabsHost() {
    const tabs = $all('.kdl-tabs').find((item) => {
      const text = item.innerText || '';
      return text.includes('智能导读') && text.includes('讨论列表');
    });

    if (!tabs) return null;

    const navList = $('.kdl-tabs-nav-list', tabs) || $('.kdl-tabs-nav-wrap', tabs);
    const contentHolder = $('.kdl-tabs-content-holder', tabs);
    return navList && contentHolder ? { tabs, navList, contentHolder } : null;
  }

  function createNativeTab() {
    const tab = createElement('div', {
      className: `kdl-tabs-tab ${APP_ID}__tab`,
      attributes: {
        id: TAB_ID,
        role: 'tab',
        tabindex: '0',
        title: '字幕时间轴',
      },
    });

    tab.innerHTML = '<div class="kdl-tabs-tab-btn">字幕时间轴</div>';
    tab.addEventListener('click', openSubtitleTab);
    tab.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openSubtitleTab();
      }
    });

    return tab;
  }

  function createAppRoot() {
    const root = createElement('div', { attributes: { id: APP_ID } });
    root.innerHTML = `
      <button class="${APP_ID}__button" type="button">字幕时间轴</button>
      <section class="${APP_ID}__panel" aria-label="字幕时间轴">
        <header class="${APP_ID}__header">
          <div class="${APP_ID}__title">字幕时间轴<span class="${APP_ID}__count"></span></div>
          <div class="${APP_ID}__actions">
            <button class="${APP_ID}__action" type="button" data-action="refresh">刷新</button>
            <button class="${APP_ID}__action" type="button" data-action="txt">TXT</button>
            <button class="${APP_ID}__action" type="button" data-action="srt">SRT</button>
            <button class="${APP_ID}__action" type="button" data-action="json">JSON</button>
            <button class="${APP_ID}__action ${APP_ID}__action--close" type="button" data-action="close" aria-label="关闭">×</button>
          </div>
        </header>
        <div class="${APP_ID}__status">正在读取字幕...</div>
        <div class="${APP_ID}__list"></div>
      </section>
    `;

    root.addEventListener('click', handleRootClick);
    return root;
  }

  function setOpen(open) {
    const root = $(`#${APP_ID}`);
    const tab = $(`#${TAB_ID}`);

    state.isOpen = open;
    if (root) root.classList.toggle(`${APP_ID}--open`, state.isOpen);
    if (tab) {
      tab.classList.toggle(`${APP_ID}__tab--active`, state.isOpen);
      tab.classList.toggle('kdl-tabs-tab-active', state.isOpen);
    }
    if (state.tabsContainer) {
      state.tabsContainer.classList.toggle(`${APP_ID}--native-hidden`, state.isOpen);
    }
  }

  function openSubtitleTab() {
    setOpen(true);
    refreshCues();
  }

  function closeSubtitleTab() {
    setOpen(false);
  }

  function bindNativeTabClose(host) {
    if (!host || host.tabs.dataset.hitCourseSubtitleBound === '1') return;
    host.tabs.dataset.hitCourseSubtitleBound = '1';

    host.navList.addEventListener('click', (event) => {
      const tab = event.target.closest('.kdl-tabs-tab, [role="tab"]');
      if (tab && tab.id !== TAB_ID) closeSubtitleTab();
    });
  }

  function ensureMounted() {
    injectStyles();

    const existing = $(`#${APP_ID}`);
    const host = findNativeTabsHost();
    const nativeTab = $(`#${TAB_ID}`) || createNativeTab();

    if (existing) {
      if (host) {
        if (state.tabsContainer && state.tabsContainer !== host.tabs) {
          state.tabsContainer.classList.remove(`${APP_ID}--native-hidden`);
        }

        if (nativeTab.parentElement !== host.navList) host.navList.appendChild(nativeTab);
        if (existing.parentElement !== host.contentHolder.parentElement) {
          host.contentHolder.insertAdjacentElement('afterend', existing);
        }
        bindNativeTabClose(host);

        existing.classList.remove(`${APP_ID}--floating`);
        existing.classList.add(`${APP_ID}--integrated`);
        state.tabsContainer = host.tabs;
        state.mountedInSidebar = true;
      } else {
        if (nativeTab.parentElement) nativeTab.remove();
        if (!existing.parentElement || existing.parentElement !== document.body) {
          document.body.appendChild(existing);
        }
        if (state.tabsContainer) state.tabsContainer.classList.remove(`${APP_ID}--native-hidden`);
        existing.classList.remove(`${APP_ID}--integrated`);
        existing.classList.add(`${APP_ID}--floating`);
        state.tabsContainer = null;
        state.mountedInSidebar = false;
      }
      setOpen(state.isOpen);
      return existing.isConnected;
    }

    const root = createAppRoot();

    if (host) {
      host.navList.appendChild(nativeTab);
      host.contentHolder.insertAdjacentElement('afterend', root);
      bindNativeTabClose(host);
      root.classList.add(`${APP_ID}--integrated`);
      state.tabsContainer = host.tabs;
      state.mountedInSidebar = true;
    } else {
      root.classList.add(`${APP_ID}--floating`);
      document.body.appendChild(root);
      if (nativeTab.parentElement) nativeTab.remove();
      state.tabsContainer = null;
      state.mountedInSidebar = false;
    }

    setOpen(state.isOpen);
    refreshCues();
    return true;
  }

  function handleRootClick(event) {
    const root = $(`#${APP_ID}`);
    const button = event.target.closest(`.${APP_ID}__button`);
    const action = event.target.closest('[data-action]');
    const cueItem = event.target.closest(`.${APP_ID}__cue`);

    if (button) {
      setOpen(!state.isOpen);
      if (state.isOpen) refreshCues();
      return;
    }

    if (action) {
      const type = action.dataset.action;
      if (type === 'refresh') refreshCues();
      if (type === 'close') {
        closeSubtitleTab();
      }
      if (['txt', 'srt', 'json'].includes(type)) exportSubtitles(type);
      return;
    }

    if (cueItem) {
      const index = Number(cueItem.dataset.index);
      const cue = state.cues[index];
      if (cue) seekToCue(cue);
    }
  }

  function refreshCues() {
    state.cues = readSubtitleCues().map((cue, index) => ({ ...cue, index: index + 1 }));
    renderCues();
    return state.cues;
  }

  function setStatus(message) {
    const status = $(`#${APP_ID} .${APP_ID}__status`);
    if (status) status.textContent = message;
  }

  function renderCues() {
    const root = $(`#${APP_ID}`);
    if (!root) return;

    const list = $(`.${APP_ID}__list`, root);
    const status = $(`.${APP_ID}__status`, root);
    const count = $(`.${APP_ID}__count`, root);

    count.textContent = state.cues.length ? `(${state.cues.length})` : '';
    list.innerHTML = '';

    if (!state.cues.length) {
      status.style.display = '';
      status.textContent = '未找到字幕。请确认当前课程已加载字幕，或先点击播放器的“显示字幕”后再刷新。';
      return;
    }

    status.style.display = 'none';

    const fragment = document.createDocumentFragment();
    state.cues.forEach((cue, index) => {
      const item = createElement('button', {
        className: `${APP_ID}__cue`,
        attributes: { type: 'button' },
        dataset: { index },
      });
      item.innerHTML = `
        <span class="${APP_ID}__time">${formatShortTime(cue.start)} - ${formatShortTime(cue.end)}</span>
        <span class="${APP_ID}__text"></span>
      `;
      $(`.${APP_ID}__text`, item).textContent = cue.text;
      fragment.appendChild(item);
    });

    list.appendChild(fragment);
    updateActiveCue();
  }

  function getCurrentTime() {
    const player = getPlayer();
    if (player && typeof player.currentTime === 'function') {
      const value = Number(player.currentTime());
      if (Number.isFinite(value)) return value;
    }

    const video = $('video');
    return video ? Number(video.currentTime) || 0 : 0;
  }

  function isPaused() {
    const player = getPlayer();
    if (player && typeof player.paused === 'function') return player.paused();

    const video = $('video');
    return video ? video.paused : true;
  }

  function seekToCue(cue) {
    const player = getPlayer();
    const wasPaused = isPaused();

    if (player && typeof player.currentTime === 'function') {
      player.currentTime(Math.max(0, cue.start));
      if (!wasPaused && typeof player.play === 'function') {
        Promise.resolve(player.play()).catch(() => {});
      }
      return;
    }

    $all('video').forEach((video) => {
      video.currentTime = Math.max(0, cue.start);
      if (!wasPaused) Promise.resolve(video.play()).catch(() => {});
    });
  }

  function updateActiveCue() {
    if (!state.cues.length) return;

    const currentTime = getCurrentTime();
    const activeIndex = state.cues.findIndex((cue) => currentTime >= cue.start && currentTime <= cue.end);
    if (activeIndex === state.activeIndex) return;

    const root = $(`#${APP_ID}`);
    if (!root) return;

    const previous = $(`.${ACTIVE_CLASS}`, root);
    if (previous) previous.classList.remove(ACTIVE_CLASS);

    state.activeIndex = activeIndex;

    if (activeIndex >= 0) {
      const next = $(`.${APP_ID}__cue[data-index="${activeIndex}"]`, root);
      if (next) {
        next.classList.add(ACTIVE_CLASS);
        if (state.isOpen) {
          next.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  }

  function startLoops() {
    clearInterval(state.refreshTimer);
    clearInterval(state.activeTimer);

    state.refreshTimer = window.setInterval(() => {
      ensureMounted();
      if (state.isOpen && !state.cues.length) refreshCues();
    }, 2000);

    state.activeTimer = window.setInterval(updateActiveCue, 500);

    if (state.observer) state.observer.disconnect();
    state.observer = new MutationObserver(() => ensureMounted());
    state.observer.observe(document.body, { childList: true, subtree: true });
  }

  function init() {
    ensureMounted();
    startLoops();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
