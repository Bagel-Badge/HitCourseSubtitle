// ==UserScript==
// @name         哈工大威海课程回放字幕时间轴
// @namespace    https://course.hitwh.edu.cn/
// @version      0.2.3
// @description  搜索课程回放字幕、跳转播放位置，并导出 TXT/SRT/JSON
// @author       Codex
// @match        https://course.hitwh.edu.cn/kindlink/frontend/player*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const id = 'hit-course-subtitle-timeline';
  const tabId = id + '-tab';
  const prefix = 'hcst-';
  const find = (selector, parent = document) => parent.querySelector(selector);
  const all = (selector, parent = document) => Array.from(parent.querySelectorAll(selector));

  if (find('#' + id + '-style')) return;

  const state = {
    open: false,
    follow: true,
    session: null,
    staleTracks: [],
    track: null,
    preferredTrack: null,
    tracks: [],
    cues: [],
    rows: new Map(),
    active: null,
    matches: [],
    matchIndex: -1,
    emptySince: performance.now(),
    message: '',
  };

  const style = document.createElement('style');
  style.id = id + '-style';
  style.textContent = `
    .hcst-native-panel-hidden { display: none !important; }
    .hcst-open > .kdl-tabs-nav .kdl-tabs-ink-bar {
      left: var(--hcst-ink-left) !important;
      width: var(--hcst-ink-width) !important;
    }
    #${id} { color: inherit; font: inherit; min-width: 0; }
    #${id}.kdl-tabs-tabpane-hidden { display: none !important; }
    #${id} [hidden] { display: none !important; }
    #${id} .hcst-panel {
      height: var(--hcst-height, 45vh); display: flex; flex-direction: column;
      min-height: 0; font-size: 14px; line-height: 1.5;
    }
    #${id}.hcst-integrated > .hcst-launch { display: none; }
    #${id}.hcst-floating {
      position: fixed; inset: auto 16px 16px auto; z-index: 99999;
      width: min(380px, calc(100vw - 32px)); color: #333;
    }
    .hcst-floating .hcst-panel {
      height: min(65dvh, 580px) !important; background: #fff;
      border: 1px solid #e8e8e8; border-radius: 6px;
      box-shadow: 0 4px 16px #0002;
    }
    .hcst-floating .hcst-launch { float: right; margin-top: 6px; background: #fff !important; }
    .hcst-toolbar, .hcst-meta {
      display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
      padding: 10px 16px 4px; flex: 0 0 auto;
    }
    .hcst-meta { padding-block: 0 6px; color: #666; font-size: 12px; }
    .hcst-spacer { flex: 1; }
    #${id} button, #${id} input, #${id} select, #${id} summary {
      font: inherit; box-sizing: border-box;
    }
    #${id} button, #${id} summary { cursor: pointer; }
    #${id} button:disabled { cursor: default; opacity: .45; }
    #${id} :focus-visible {
      outline: 2px solid var(--hcst-accent, #1677ff); outline-offset: -2px;
    }
    #${id} .hcst-control, #${id} summary {
      padding: 3px 8px; border: 1px solid transparent; border-radius: 4px;
      background: transparent; color: inherit; white-space: nowrap;
    }
    #${id} .hcst-control:hover:enabled, #${id} summary:hover {
      color: var(--hcst-accent, #1677ff); background: #00000006;
    }
    #${id} .hcst-search {
      flex: 1 1 110px; min-width: 0; padding: 4px 9px;
      border: 1px solid #e8e8e8; border-radius: 4px;
      background: #f6f7f8; color: inherit;
    }
    .hcst-formats { position: relative; }
    .hcst-options {
      position: absolute; inset: 100% 0 auto auto; min-width: 76px;
      border: 1px solid #eee; border-radius: 4px; padding: 4px;
      background: #fff; box-shadow: 0 3px 10px #0002; z-index: 2;
    }
    .hcst-options button { display: block; width: 100%; text-align: left; }
    .hcst-status { margin: 12px 16px; color: #666; }
    .hcst-list { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
    #${id} .hcst-row {
      display: grid; grid-template-columns: var(--hcst-time-width, 2.25rem) minmax(0, 1fr);
      align-items: baseline; gap: 8px;
      width: 100%; border: 0; padding: 8px 16px; background: transparent;
      color: inherit; text-align: start;
    }
    #${id} .hcst-row:hover { background: #00000006; }
    #${id} .hcst-row[aria-current="true"], #${id} .hcst-row.hcst-match {
      background: var(--hcst-highlight, #eef5ff);
    }
    .hcst-time { color: #626b77; font-variant-numeric: tabular-nums; font-size: 12px; white-space: nowrap; }
    .hcst-text { overflow-wrap: anywhere; white-space: pre-line; }
    #${id} mark { color: inherit; background: #ffe7a3; }
    @media (max-height: 460px) { .hcst-toolbar { padding-top: 4px; } }
  `;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = id;
  root.innerHTML = `
    <section id="${id}-panel" class="hcst-panel" aria-label="字幕" hidden>
      <div class="hcst-toolbar">
        <input type="search" class="hcst-search" placeholder="搜索字幕" aria-label="搜索字幕">
        <button type="button" class="hcst-control" data-action="refresh">刷新</button>
        <details class="hcst-formats">
          <summary>导出</summary>
          <div class="hcst-options">
            <button type="button" class="hcst-control" data-action="txt">TXT</button>
            <button type="button" class="hcst-control" data-action="srt">SRT</button>
            <button type="button" class="hcst-control" data-action="json">JSON</button>
          </div>
        </details>
      </div>
      <div class="hcst-meta">
        <span class="hcst-count" aria-live="polite"></span>
        <button type="button" class="hcst-control" data-action="previous" aria-label="上一个匹配" title="上一个匹配" hidden>↑</button>
        <button type="button" class="hcst-control" data-action="next" aria-label="下一个匹配" title="下一个匹配" hidden>↓</button>
        <select class="hcst-track" aria-label="字幕轨道" hidden></select>
        <span class="hcst-spacer"></span>
        <button type="button" class="hcst-control" data-action="follow" hidden></button>
      </div>
      <p class="hcst-status" role="status"></p>
      <div class="hcst-list" tabindex="0" aria-label="字幕列表"></div>
    </section>
    <button type="button" class="hcst-control hcst-launch" data-action="toggle" aria-controls="${id}-panel">字幕</button>
  `;
  const panel = find('.hcst-panel', root);
  const search = find('.hcst-search', root);
  const list = find('.hcst-list', root);
  const formats = find('.hcst-formats', root);
  const trackSelect = find('.hcst-track', root);
  const status = find('.hcst-status', root);
  const action = (name) => find('[data-action="' + name + '"]', root);

  const tab = document.createElement('div');
  tab.className = 'kdl-tabs-tab';
  tab.dataset.nodeKey = 'hcst-Subtitles';
  tab.innerHTML = '<div class="kdl-tabs-tab-btn" role="tab" tabindex="-1"><div class="panel-tabs-btn-text">字幕</div></div>';
  const tabButton = tab.firstElementChild;
  tabButton.id = tabId;
  tabButton.setAttribute('aria-controls', id);
  tabButton.addEventListener('click', () => setOpen(true));
  tabButton.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpen(true);
    }
  });

  let host;
  let hiddenNativePanels = [];
  let previousNativeTab;
  let layoutFrame = 0;
  let mountFrame = 0;
  let unbindPlayer = () => {};
  const resize = new ResizeObserver(scheduleLayout);

  function measureLayout() {
    if (!host || !state.open) return;
    host.tabs.style.setProperty('--hcst-ink-left', tab.offsetLeft + 'px');
    host.tabs.style.setProperty('--hcst-ink-width', tab.offsetWidth + 'px');
    const top = panel.getBoundingClientRect().top;
    const viewportBottom = window.visualViewport
      ? window.visualViewport.height + window.visualViewport.offsetTop
      : window.innerHeight;
    // 测量右栏自身能提供的空间，避免把面板当前的高度误当成右栏的固定高度。
    panel.style.setProperty('--hcst-height', '0px');
    const sidebarBottom = host.sidebar?.getBoundingClientRect().bottom;
    const bottom = sidebarBottom > top + 8 ? Math.min(sidebarBottom, viewportBottom) : viewportBottom;
    panel.style.setProperty('--hcst-height', Math.max(0, Math.floor(bottom - top)) + 'px');
  }

  function scheduleLayout() {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      measureLayout();
    });
  }

  function findHost() {
    for (const tabs of all('.kdl-tabs')) {
      const nav = find('.kdl-tabs-nav-list', tabs) || find('.kdl-tabs-nav-wrap', tabs);
      const holder = find('.kdl-tabs-content-holder', tabs);
      if (!nav || !holder) continue;
      const content = find(':scope > .kdl-tabs-content', holder) || holder;
      const native = all('[role="tab"]', nav);
      if (!native.some((item) => item.textContent.trim() === '智能导读') ||
          !native.some((item) => item.textContent.trim() === '讨论列表')) continue;
      return { tabs, nav, content, sidebar: tabs.closest('.player-container-sider-children') || tabs.parentElement };
    }
    return null;
  }

  function handleTabEvent(event) {
    const target = event.target.closest('[role="tab"]') ||
      event.target.closest('.kdl-tabs-tab')?.querySelector('[role="tab"]');
    if (!target) return;
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (direction) {
      const tabs = all('[role="tab"]', host.nav);
      const next = tabs[(tabs.indexOf(target) + direction + tabs.length) % tabs.length];
      if (target !== tabButton && next !== tabButton) return;
      event.preventDefault();
      event.stopPropagation();
      next.focus();
      next.click();
    } else if (target !== tabButton && state.open &&
        (event.type === 'click' || event.key === 'Enter' || event.key === ' ')) {
      setOpen(false);
    }
  }

  function syncTabSelection(open) {
    if (open) {
      const selected = all('.kdl-tabs-tab-active', host.nav).find((item) => item !== tab);
      if (!selected) return;
      previousNativeTab = selected;
    }
    const selected = previousNativeTab && find('[role="tab"]', previousNativeTab);
    if (selected) {
      previousNativeTab.classList.toggle('kdl-tabs-tab-active', !open);
      selected.setAttribute('aria-selected', String(!open));
      selected.tabIndex = open ? -1 : 0;
    }
    if (!open) previousNativeTab = null;
  }

  function syncNativePanels(open) {
    // 按原生标签关联的面板隐藏内容，包括通用内容容器外的讨论输入区。
    const panels = open && host ? all('[role="tab"]', host.nav)
      .filter((nativeTab) => nativeTab !== tabButton)
      .map((nativeTab) => {
        const panelId = nativeTab.getAttribute('aria-controls') ||
          (nativeTab.id.includes('-tab-') ? nativeTab.id.replace('-tab-', '-panel-') : '');
        return panelId && document.getElementById(panelId);
      })
      .filter((nativePanel) => nativePanel && !root.contains(nativePanel) && !nativePanel.contains(root)) : [];
    for (const nativePanel of hiddenNativePanels) {
      if (!panels.includes(nativePanel)) nativePanel.classList.remove('hcst-native-panel-hidden');
    }
    for (const nativePanel of panels) nativePanel.classList.add('hcst-native-panel-hidden');
    hiddenNativePanels = panels;
  }

  function ensureMounted() {
    const next = findHost();
    if (next?.nav === host?.nav && next?.content === host?.content && root.isConnected &&
        (!next || tab.parentElement === next.nav)) {
      if (state.open && host) {
        syncTabSelection(true);
        syncNativePanels(true);
      }
      return;
    }
    resize.disconnect();
    if (host) {
      syncTabSelection(false);
      host.tabs.classList.remove('hcst-host', 'hcst-open');
      host.nav.removeEventListener('click', handleTabEvent, true);
      host.nav.removeEventListener('keydown', handleTabEvent, true);
    }
    host = next;
    if (host) {
      const ink = find('.kdl-tabs-ink-bar', host.nav);
      if (ink) {
        const inkStyle = getComputedStyle(ink);
        host.tabs.style.setProperty('--hcst-accent', inkStyle.backgroundColor);
        root.style.setProperty('--hcst-highlight', 'color-mix(in srgb, ' + inkStyle.backgroundColor + ' 9%, white)');
      }
      host.tabs.classList.add('hcst-host');
      host.nav.insertBefore(tab, ink);
      host.content.append(root);
      host.nav.addEventListener('click', handleTabEvent, true);
      host.nav.addEventListener('keydown', handleTabEvent, true);
      resize.observe(host.nav);
      resize.observe(tab);
      if (host.sidebar) resize.observe(host.sidebar);
    } else {
      tab.remove();
      document.body.append(root);
    }
    root.classList.toggle('hcst-integrated', Boolean(host));
    root.classList.toggle('hcst-floating', !host);
    syncOpen();
  }

  function syncOpen() {
    host?.tabs.classList.toggle('hcst-open', state.open);
    syncNativePanels(state.open);
    syncTabSelection(state.open && Boolean(host));
    tab.classList.toggle('kdl-tabs-tab-active', state.open && Boolean(host));
    tabButton.setAttribute('aria-selected', String(state.open));
    tabButton.tabIndex = state.open ? 0 : -1;
    if (host) {
      root.setAttribute('aria-labelledby', tabId);
      root.setAttribute('role', 'tabpanel');
    } else {
      root.removeAttribute('aria-labelledby');
      root.removeAttribute('role');
    }
    root.classList.toggle('kdl-tabs-tabpane', Boolean(host));
    root.classList.toggle('kdl-tabs-tabpane-active', Boolean(host) && state.open);
    root.classList.toggle('kdl-tabs-tabpane-hidden', Boolean(host) && !state.open);
    action('toggle').setAttribute('aria-expanded', String(state.open));
    panel.hidden = !state.open;
    if (!state.open) formats.open = false;
    scheduleLayout();
  }

  function setOpen(open) {
    state.open = open;
    syncOpen();
    if (open) {
      syncSubtitles();
      render();
    }
  }

  function getSession() {
    const playerRoot = find('.multi-player-root');
    const player = playerRoot?.player;
    const video = playerRoot && find('video', playerRoot);
    const playerSource = typeof player?.currentSrc === 'function' ? player.currentSrc() : player?.currentSrc;
    const source = playerSource || video?.currentSrc || video?.getAttribute('src') || '';
    return {
      key: location.pathname + location.search,
      title: document.title,
      player: typeof player?.textTracks === 'function' ? player : null,
      playerRoot, video, source,
    };
  }

  function getTrackCues(track) {
    const cues = track.cues;
    if (cues?.length) return cues;
    return Array.isArray(track.cues_) ? track.cues_ : cues || [];
  }

  function bindPlayer(session) {
    unbindPlayer();
    const subscriptions = [];
    const { player, playerRoot } = session;
    const handler = (event) => {
      // 媒体重新载入时，先隔离仍挂在播放器上的上一课字幕。
      if (event?.type === 'loadstart' || event?.type === 'emptied') {
        const current = getSession();
        if (state.session && current.player === state.session.player) {
          resetSession(current, true);
        }
      }
      syncSubtitles();
    };
    if (typeof player?.on === 'function' && typeof player.off === 'function') {
      for (const name of ['loadstart', 'loadedmetadata']) {
        player.on(name, handler);
        subscriptions.push(() => player.off(name, handler));
      }
    } else if (playerRoot) {
      for (const name of ['loadstart', 'emptied', 'loadedmetadata']) {
        playerRoot.addEventListener(name, handler, true);
        subscriptions.push(() => playerRoot.removeEventListener(name, handler, true));
      }
    }
    unbindPlayer = () => subscriptions.forEach((unsubscribe) => unsubscribe());
  }

  function resetSession(session, quarantine) {
    const previouslyLoaded = state.tracks.filter((track) => track.length);
    state.staleTracks = quarantine ? [...state.staleTracks, ...previouslyLoaded] : [];
    state.session = session;
    state.track = null;
    state.preferredTrack = null;
    state.tracks = [];
    state.cues = [];
    state.emptySince = performance.now();
    state.message = '';
    search.value = '';
    state.matchIndex = -1;
    state.follow = true;
    list.scrollTop = 0;
    if (state.open) render();
  }

  function syncSubtitles(force = false) {
    const session = getSession();
    const previous = state.session;
    if (!previous || ['key', 'player', 'playerRoot', 'source'].some((key) => session[key] !== previous[key])) {
      const samePlayer = Boolean(session.player && session.player === previous?.player);
      resetSession(session, samePlayer);
      if (!previous || session.player !== previous.player || session.playerRoot !== previous.playerRoot) bindPlayer(session);
    }
    state.session.title = session.title;
    if (!state.open) return;
    const raw = session.player?.textTracks();
    const tracks = Array.from({ length: raw?.length || 0 }, (_, index) => raw[index])
      .filter((track) => ['subtitles', 'captions'].includes(track?.kind))
      .map((track) => {
        const cues = getTrackCues(track);
        return { track, cues, length: cues.length, first: cues[0], last: cues[cues.length - 1] };
      });
    // 旧轨道与旧字幕对象同时存在时，继续等待播放器完成课节切换。
    const sameCues = (old, track) => old.track === track.track && old.first === track.first &&
      old.last === track.last && old.length === track.length;
    const available = tracks.filter((track) => !state.staleTracks.some((old) => sameCues(old, track)));
    state.staleTracks = state.staleTracks.filter((old) => tracks.some((track) => sameCues(old, track)));
    const sameTracks = available.length === state.tracks.length &&
      available.every((track, index) => sameCues(state.tracks[index], track));
    const chosen = available.find((track) => track.track === state.preferredTrack)
      || available.find((track) => track.length && track.track.mode === 'showing')
      || available.find((track) => track.length) || available[0];
    if (force || !sameTracks || chosen?.track !== (state.track || undefined)) {
      state.tracks = available;
      state.track = chosen?.track || null;
      state.cues = normalizeCues(chosen?.cues || []);
      state.matchIndex = -1;
      render();
    }
    updateStatus();
  }

  function normalizeCues(cues) {
    return Array.from(cues).flatMap((cue) => {
      if (!cue) return [];
      const start = Number(cue.startTime);
      const end = Number(cue.endTime);
      const text = String(cue.text || '').replace(/\r\n?/g, '\n').trim();
      if (!text || !Number.isFinite(start) || start < 0) return [];
      return [{ start, end: Number.isFinite(end) && end >= start ? end : start, text }];
    }).sort((a, b) => a.start - b.start || a.end - b.end)
      .map((cue, index) => ({ index: index + 1, ...cue }));
  }

  function updateStatus() {
    let message = '';
    if (!state.session?.player) message = '正在等待播放器…';
    else if (!state.cues.length) {
      if (performance.now() - state.emptySince < 8000) message = '正在读取本课节字幕…';
      else if (state.track?.mode === 'disabled') message = '请在播放器中开启字幕，时间轴会自动更新。';
      else if (state.tracks.length) message = '当前字幕轨暂无可用字幕，可点击刷新重试。';
      else message = '当前课节暂无可用字幕，可点击刷新重试。';
    } else if (search.value.trim() && !state.matches.length) message = '没有匹配的字幕。';
    if (message === state.message && status.textContent === message) return;
    state.message = message;
    status.hidden = !message;
    status.textContent = message;
  }

  function render() {
    state.rows.clear();
    state.active = null;
    state.matches = [];
    const lastStart = state.cues.at(-1)?.start ?? 0;
    list.style.setProperty('--hcst-time-width', (formatShortTime(lastStart).length * 0.45) + 'rem');
    const query = search.value.trim().toLocaleLowerCase();
    const fragment = document.createDocumentFragment();
    state.cues.forEach((cue) => {
      const offset = query ? cue.text.toLocaleLowerCase().indexOf(query) : -1;
      if (query && offset < 0) return;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = prefix + 'row';
      row.dataset.index = String(cue.index - 1);
      const time = document.createElement('span');
      time.className = prefix + 'time';
      time.textContent = formatShortTime(cue.start);
      time.title = time.textContent + ' – ' + formatShortTime(cue.end);
      const text = document.createElement('span');
      text.className = prefix + 'text';
      if (offset >= 0) {
        const mark = document.createElement('mark');
        mark.textContent = cue.text.slice(offset, offset + query.length);
        text.append(cue.text.slice(0, offset), mark, cue.text.slice(offset + query.length));
        state.matches.push(row);
      } else text.textContent = cue.text;
      row.append(time, text);
      state.rows.set(cue.index - 1, row);
      fragment.append(row);
    });
    list.replaceChildren(fragment);
    trackSelect.replaceChildren(...state.tracks.map(({ track }, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = track.label || track.language || '字幕轨 ' + (index + 1);
      option.selected = track === state.track;
      return option;
    }));
    trackSelect.hidden = state.tracks.length < 2;
    formats.hidden = !state.cues.length;
    if (formats.hidden) formats.open = false;
    action('follow').hidden = !state.cues.length;
    updateFollow();
    updateMatch();
    updateStatus();
    updateActive();
  }

  function showRow(row) {
    if (!row) return;
    // 只滚动字幕列表，避免把播放页或其他侧栏一起滚走。
    const bounds = list.getBoundingClientRect();
    const rowBounds = row.getBoundingClientRect();
    if (rowBounds.top < bounds.top) list.scrollTop -= bounds.top - rowBounds.top;
    else if (rowBounds.bottom > bounds.bottom) list.scrollTop += rowBounds.bottom - bounds.bottom;
  }

  function updateMatch() {
    const query = search.value.trim();
    const count = state.matches.length;
    const row = state.matches[state.matchIndex];
    find('.hcst-count', root).textContent = query
      ? (row ? (state.matchIndex + 1) + ' / ' + count : count + ' 条匹配')
      : (state.cues.length ? state.cues.length + ' 条字幕' : '');
    for (const name of ['previous', 'next']) {
      action(name).hidden = !query;
      action(name).disabled = !count;
    }
    return row;
  }

  function moveMatch(step) {
    const count = state.matches.length;
    if (!count) return;
    state.matches[state.matchIndex]?.classList.remove('hcst-match');
    const current = state.matchIndex < 0 && step < 0 ? 0 : state.matchIndex;
    state.matchIndex = (current + step + count) % count;
    const row = updateMatch();
    row.classList.add('hcst-match');
    showRow(row);
  }

  function updateFollow() {
    action('follow').textContent = state.follow ? '暂停跟随' : '回到播放位置';
  }

  function pauseFollow() {
    if (!state.follow) return;
    state.follow = false;
    updateFollow();
  }

  function updateActive() {
    if (!state.open || !state.cues.length) return;
    const { player, video } = state.session;
    const time = Number(player?.currentTime?.() ?? video?.currentTime);
    const index = state.cues.findIndex((cue) => time >= cue.start && time < cue.end);
    const row = state.rows.get(index) || null;
    if (row === state.active) return;
    state.active?.removeAttribute('aria-current');
    state.active = row;
    if (row) {
      row.setAttribute('aria-current', 'true');
      if (state.follow) showRow(row);
    }
  }

  function seek(index) {
    const previous = state.cues;
    syncSubtitles();
    if (previous !== state.cues) return;
    const cue = state.cues[index];
    const { player, playerRoot, video } = state.session;
    if (!cue || !player) return;
    const wasPaused = player.paused?.() ?? video?.paused ?? true;
    if (typeof player.currentTime === 'function') {
      player.currentTime(cue.start);
      if (!wasPaused && typeof player.play === 'function') Promise.resolve(player.play()).catch(() => {});
    } else {
      for (const view of all('video', playerRoot)) {
        view.currentTime = cue.start;
        if (!wasPaused) Promise.resolve(view.play()).catch(() => {});
      }
    }
    updateActive();
  }

  function formatShortTime(seconds) {
    const whole = Math.floor(seconds);
    const parts = [Math.floor(whole / 60) % 60, whole % 60];
    if (whole >= 3600) parts.unshift(Math.floor(whole / 3600));
    return parts.map((part) => String(part).padStart(2, '0')).join(':');
  }

  function formatSrtTime(seconds) {
    const milliseconds = Math.round(seconds * 1000);
    const whole = Math.floor(milliseconds / 1000);
    const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
    return parts.map((part) => String(part).padStart(2, '0')).join(':')
      + ',' + String(milliseconds % 1000).padStart(3, '0');
  }

  function exportSubtitles(type) {
    syncSubtitles();
    if (!state.cues.length) return;
    const { cues } = state;
    const title = state.session.title;
    const fileName = (title.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 80) || '课程') + '-字幕';
    const content = {
      txt: () => cues.map((cue) => '[' + formatShortTime(cue.start) + ' - ' + formatShortTime(cue.end) + '] ' + cue.text).join('\n'),
      srt: () => cues.map((cue) => cue.index + '\n' + formatSrtTime(cue.start) + ' --> ' + formatSrtTime(cue.end)
        + '\n' + cue.text.replace(/\n\s*\n/g, '\n')).join('\n\n'),
      json: () => JSON.stringify({ title, url: location.href, exportedAt: new Date().toISOString(), subtitles: cues }, null, 2),
    };
    const mime = { txt: 'text/plain', srt: 'application/x-subrip', json: 'application/json' };
    const objectUrl = URL.createObjectURL(new Blob([content[type]()], { type: mime[type] + ';charset=utf-8' }));
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName + '.' + type;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    formats.open = false;
  }

  search.addEventListener('input', () => {
    if (search.value.trim()) pauseFollow();
    state.matchIndex = -1;
    list.scrollTop = 0;
    render();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || !state.matches.length) return;
    event.preventDefault();
    moveMatch(event.shiftKey ? -1 : 1);
  });
  trackSelect.addEventListener('change', () => {
    const entry = state.tracks[Number(trackSelect.value)];
    if (!entry) return;
    state.preferredTrack = entry.track;
    syncSubtitles(true);
  });
  for (const name of ['wheel', 'touchmove']) list.addEventListener(name, pauseFollow, { passive: true });
  list.addEventListener('pointerdown', (event) => {
    if (event.target === list) pauseFollow();
  });
  list.addEventListener('keydown', (event) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) pauseFollow();
  });
  root.addEventListener('click', (event) => {
    const row = event.target.closest('.hcst-row');
    if (row) {
      seek(Number(row.dataset.index));
      return;
    }
    switch (event.target.closest('[data-action]')?.dataset.action) {
      case 'toggle': setOpen(!state.open); break;
      case 'refresh': syncSubtitles(true); break;
      case 'previous': moveMatch(-1); break;
      case 'next': moveMatch(1); break;
      case 'follow':
        if (state.follow) pauseFollow();
        else {
          state.follow = true;
          if (search.value) {
            search.value = '';
            state.matchIndex = -1;
            render();
          }
          updateFollow();
          const { player, video } = state.session;
          const time = player?.currentTime?.() ?? video?.currentTime ?? 0;
          const upcoming = state.cues.findIndex((cue) => cue.start >= time);
          showRow(state.active || state.rows.get(upcoming < 0 ? state.cues.length - 1 : upcoming));
        }
        break;
      case 'txt': exportSubtitles('txt'); break;
      case 'srt': exportSubtitles('srt'); break;
      case 'json': exportSubtitles('json'); break;
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (formats.open && !formats.contains(event.target)) formats.open = false;
  });
  formats.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && formats.open) {
      formats.open = false;
      find('summary', formats).focus();
    }
  });

  ensureMounted();
  syncSubtitles();
  new MutationObserver((records) => {
    if (mountFrame || records.every(({ target }) => root.contains(target))) return;
    mountFrame = requestAnimationFrame(() => {
      mountFrame = 0;
      ensureMounted();
      syncSubtitles();
    });
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', scheduleLayout);
  window.visualViewport?.addEventListener('resize', scheduleLayout);
  window.addEventListener('popstate', () => syncSubtitles());
  window.setInterval(() => {
    syncSubtitles();
    updateActive();
  }, 350);
})();

