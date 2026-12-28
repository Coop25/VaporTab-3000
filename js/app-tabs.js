// Open tabs data, rendering, activation, closing, and placement helpers
function normalizeTabEntry(tab) {
  const url = String(tab?.url || tab?.pendingUrl || '');
  const title = String(tab?.title || tab?.pendingUrl || 'Untitled tab');
  const windowId = Number(tab?.windowId) || 0;
  const id = Number(tab?.id) || 0;
  const activityKey = `${windowId}:${id}`;
  // The browser's own record also covers time when no VaporTab page was open.
  const lastActiveAt = Number(tab?.lastAccessed || state.tabActivity[activityKey] || 0);
  return {
    id,
    windowId,
    index: Number.isFinite(tab?.index) ? tab.index : 0,
    active: Boolean(tab?.active),
    audible: Boolean(tab?.audible),
    muted: Boolean(tab?.mutedInfo?.muted),
    discarded: Boolean(tab?.discarded),
    pinned: Boolean(tab?.pinned),
    title,
    url,
    incognito: Boolean(tab?.incognito),
    container: String(tab?.cookieStoreId || ''),
    favIconUrl: String(tab?.favIconUrl || ''),
    host: shortHost(url || 'chrome://newtab'),
    lastActiveAt
  };
}

async function fetchBrowserTabs() {
  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
    const tabs = await new Promise((resolve, reject) => {
      chrome.tabs.query({}, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(result || []);
        }
      });
    });

    return tabs.map(normalizeTabEntry);
  }

  if (typeof browser !== 'undefined' && browser.tabs && browser.tabs.query) {
    const tabs = await browser.tabs.query({});
    return tabs.map(normalizeTabEntry);
  }

  throw new Error('No browser tabs API found in this context.');
}

async function focusBrowserTab(tabId, windowId) {
  if (!Number.isInteger(tabId)) {
    return;
  }

  const tabsApi = getTabsApi();
  const windowsApi = getWindowsApi();

  try {
    if (windowsApi && Number.isInteger(windowId)) {
      if (typeof chrome !== 'undefined' && windowsApi.update) {
        await new Promise((resolve, reject) => {
          windowsApi.update(windowId, { focused: true }, () => {
            if (chrome.runtime && chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve();
            }
          });
        });
      } else if (typeof browser !== 'undefined' && windowsApi.update) {
        await windowsApi.update(windowId, { focused: true });
      }
    }

    if (tabsApi && tabsApi.update) {
      if (typeof chrome !== 'undefined') {
        await new Promise((resolve, reject) => {
          tabsApi.update(tabId, { active: true }, () => {
            if (chrome.runtime && chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve();
            }
          });
        });
      } else if (typeof browser !== 'undefined') {
        await tabsApi.update(tabId, { active: true });
      }
    }
  } catch {
    // Keep the terminal usable even if the browser rejects a focus request.
  }
}

async function closeBrowserTab(tabId) {
  if (!Number.isInteger(tabId)) {
    return;
  }

  const tabsApi = getTabsApi();
  if (!tabsApi || !tabsApi.remove) {
    return;
  }

  try {
    if (typeof chrome !== 'undefined') {
      await new Promise((resolve, reject) => {
        tabsApi.remove(tabId, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve();
          }
        });
      });
    } else if (typeof browser !== 'undefined') {
      await tabsApi.remove(tabId);
    }
  } catch {
    // Ignore close failures and let the next refresh reconcile the UI.
  }
}

async function moveBrowserTab(tabId, index, windowId) {
  if (!Number.isInteger(tabId) || !Number.isInteger(index)) {
    return null;
  }

  const tabsApi = getTabsApi();
  if (!tabsApi || !tabsApi.move) {
    return null;
  }

  try {
    if (typeof chrome !== 'undefined') {
      return await new Promise((resolve, reject) => {
        const moveOptions = Number.isInteger(windowId) ? { windowId, index } : { index };
        logStackTabDebug('move-request', { tabId, moveOptions });
        tabsApi.move(tabId, moveOptions, (tab) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            // Firefox returns a list even when a single tab was moved.
            resolve((Array.isArray(tab) ? tab[0] : tab) || null);
          }
        });
      });
    }

    if (typeof browser !== 'undefined') {
      logStackTabDebug('move-request', { tabId, moveOptions: Number.isInteger(windowId) ? { windowId, index } : { index } });
      const moved = await tabsApi.move(tabId, Number.isInteger(windowId) ? { windowId, index } : { index });
      return (Array.isArray(moved) ? moved[0] : moved) || null;
    }
  } catch (error) {
    logStackTabDebug('move-error', {
      tabId,
      index,
      windowId,
      error: error && error.message ? error.message : 'move failed'
    });
    return null;
  }

  return null;
}

async function moveExistingTabToCurrentWindow(matchTab, options = {}) {
  if (!matchTab || !Number.isInteger(matchTab.id)) {
    return null;
  }

  const currentTab = await getCurrentBrowserTab().catch(() => null);
  const currentId = Number(currentTab?.id) || 0;
  const currentWindowId = Number(currentTab?.windowId) || 0;
  const currentIndex = Number.isInteger(currentTab?.index) ? currentTab.index : 0;
  const sourceWindowId = Number(matchTab?.windowId) || 0;
  const closeCurrent = options.closeCurrent === true;
  const activateMoved = options.activateMoved !== false;
  let targetIndex = Number.isInteger(options.targetIndex) ? options.targetIndex : currentIndex + 1;

  if (currentId && currentId === matchTab.id) {
    if (closeCurrent) {
      return true;
    }
    return matchTab;
  }

  if (sourceWindowId && currentWindowId && sourceWindowId !== currentWindowId) {
    const sourceTabs = await queryTabs({ windowId: sourceWindowId }).catch(() => []);
    const sourceList = Array.isArray(sourceTabs) ? sourceTabs : [];
    const sourceTab = sourceList.find((tab) => Number(tab?.id) === matchTab.id) || null;
    const sourceTabCount = sourceList.length;

    if (sourceTabCount > 1 && sourceTab?.active) {
      const nextSourceTab = sourceList.find((tab) => Number(tab?.id) !== matchTab.id) || null;
      if (nextSourceTab) {
        // No window id: pick its next tab without pulling that window forward.
        await focusBrowserTab(Number(nextSourceTab.id) || 0);
      }
    }
  } else if (sourceWindowId && sourceWindowId === currentWindowId) {
    const windowTabs = await queryTabs({ windowId: sourceWindowId }).catch(() => []);
    const sourceTab = (Array.isArray(windowTabs) ? windowTabs : []).find((tab) => Number(tab?.id) === matchTab.id);
    if (Number.isInteger(sourceTab?.index) && sourceTab.index < targetIndex) {
      // Taking a tab out from the left shifts everything after it by one.
      targetIndex -= 1;
    }
  }

  const movedTab = await moveBrowserTab(matchTab.id, targetIndex, currentWindowId || sourceWindowId);
  const resolvedTab = movedTab || matchTab;

  if (activateMoved) {
    await focusBrowserTab(resolvedTab.id, Number(resolvedTab.windowId) || currentWindowId);
  }

  if (closeCurrent && currentId) {
    await closeBrowserTab(currentId);
    return true;
  }

  return resolvedTab;
}

async function activateExistingTabAndCloseCurrent(matchTab) {
  const result = await moveExistingTabToCurrentWindow(matchTab, {
    closeCurrent: true,
    activateMoved: true
  });
  return Boolean(result);
}

// Tabs that can be closed because another tab shows the same address. Pinned,
// playing, and on-screen tabs always stay, and so does one copy of each page.
function findDuplicateTabs(tabs, ownTabId = 0) {
  const groups = new Map();
  for (const tab of tabs) {
    if (!tab.id || !tab.url || tab.url === 'about:blank') {
      continue;
    }
    const key = `${tab.incognito}|${tab.container}|${tab.url}`;
    groups.set(key, [...(groups.get(key) || []), tab]);
  }

  const mustStay = (tab) => tab.id === ownTabId || tab.active || tab.pinned || tab.audible;
  const duplicates = [];
  for (const group of groups.values()) {
    const closable = group
      .filter((tab) => !mustStay(tab))
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    duplicates.push(...(closable.length === group.length ? closable.slice(1) : closable));
  }
  return duplicates;
}

function resetDuplicateConfirm() {
  clearTimeout(state.duplicateConfirmTimer);
  state.duplicateConfirmTimer = null;
  state.duplicateConfirmTabs.clear();
}

function renderDuplicateButton() {
  if (!closeDuplicateTabsBtn) {
    return;
  }
  const count = state.duplicateConfirmTimer
    ? state.duplicateConfirmTabs.size
    : findDuplicateTabs(state.tabs).length;
  closeDuplicateTabsBtn.hidden = count === 0;
  closeDuplicateTabsBtn.textContent = state.duplicateConfirmTimer
    ? `Confirm: close ${count}`
    : `Close ${count} duplicate${count === 1 ? '' : 's'}`;
}

async function closeDuplicateTabs() {
  if (!state.duplicateConfirmTimer) {
    state.duplicateConfirmTabs = new Map(findDuplicateTabs(state.tabs).map((tab) => [tab.id, tab.url]));
    state.duplicateConfirmTimer = setTimeout(() => {
      resetDuplicateConfirm();
      renderDuplicateButton();
    }, 5000);
    renderDuplicateButton();
    return;
  }

  // Tabs may have changed since the first click: close only what was offered.
  const offered = new Map(state.duplicateConfirmTabs);
  resetDuplicateConfirm();
  const [tabs, ownTab] = await Promise.all([fetchBrowserTabs(), getCurrentBrowserTab()]);
  const duplicates = findDuplicateTabs(tabs, Number(ownTab?.id) || 0)
    .filter((tab) => offered.get(tab.id) === tab.url);
  await Promise.all(duplicates.map((tab) => closeBrowserTab(tab.id)));
  await loadTabs();
  const openIds = new Set((await fetchBrowserTabs()).map((tab) => tab.id));
  const closed = duplicates.filter((tab) => !openIds.has(tab.id)).length;
  const failed = duplicates.length - closed;
  tabsHelperText.textContent = `Closed ${closed} duplicate tab${closed === 1 ? '' : 's'}.` +
    (failed ? ` ${failed} could not be closed.` : '');
}

function filteredTabs() {
  const words = String(tabSearch?.value || '').toLowerCase().split(/\s+/).filter(Boolean);
  return state.tabs.filter((tab) => {
    const text = `${tab.title} ${tab.url}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function renderTabsSummary() {
  if (!tabsSummary) {
    return;
  }

  const tabCount = state.tabs.length;
  if (!tabCount) {
    tabsSummary.textContent = 'No visible tabs found';
    return;
  }

  const windowCount = new Set(state.tabs.map((tab) => tab.windowId)).size;
  const audibleCount = state.tabs.filter((tab) => tab.audible).length;
  tabsSummary.textContent = `${tabCount} tab${tabCount === 1 ? '' : 's'} across ${windowCount} window${windowCount === 1 ? '' : 's'} | ${audibleCount > 0 ? `${audibleCount} playing audio` : 'silent'}`;
}

function formatRelativeAge(timestamp, isActive) {
  if (isActive) {
    return 'Active now';
  }
  if (!timestamp) {
    return 'Last active unknown';
  }

  const diffMs = Math.max(0, Date.now() - timestamp);
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) {
    return `Seen ${seconds}s ago`;
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `Seen ${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `Seen ${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  return `Seen ${days}d ago`;
}

function renderTabsList() {
  if (!tabsList) {
    return;
  }

  tabsList.innerHTML = '';
  renderTabsSummary();
  renderDuplicateButton();

  if (!state.tabs.length) {
    if (tabsCount) {
      tabsCount.textContent = '0 shown';
    }
    if (tabsToggleBtn) {
      tabsToggleBtn.hidden = true;
    }
    const empty = document.createElement('p');
    empty.className = 'status-empty';
    empty.textContent = 'Tabs are unavailable in this context.';
    tabsList.appendChild(empty);
    return;
  }

  const isFiltering = Boolean(tabSearch?.value.trim());
  const items = filteredTabs()
    .sort((a, b) => {
      if (a.active !== b.active) {
        return a.active ? -1 : 1;
      }
      if (a.audible !== b.audible) {
        return a.audible ? -1 : 1;
      }
      if (a.windowId !== b.windowId) {
        return a.windowId - b.windowId;
      }
      return a.index - b.index;
    });
  const visibleItems = state.tabsExpanded || isFiltering ? items : items.slice(0, VISIBLE_TABS_COLLAPSED);

  if (tabsCount) {
    tabsCount.textContent = `${visibleItems.length}/${items.length} shown`;
  }
  if (tabsHelperText) {
    const audibleCount = items.filter((tab) => tab.audible).length;
    tabsHelperText.textContent = audibleCount > 0
      ? `${audibleCount} tab${audibleCount === 1 ? ' is' : 's are'} currently playing audio.`
      : 'Click any tab card to jump to it.';
  }

  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'status-empty';
    empty.textContent = 'No open tabs match this filter.';
    tabsList.appendChild(empty);
  }

  for (const tab of visibleItems) {
    const item = document.createElement('div');
    item.className = 'tab-item';
    if (tab.active) {
      item.classList.add('is-active');
    }
    if (tab.audible) {
      item.classList.add('is-audible');
    }

    const top = document.createElement('div');
    top.className = 'tab-item-top';

    const head = document.createElement('div');
    head.className = 'tab-head';

    const favicon = document.createElement('img');
    favicon.className = 'tab-favicon';

    const fallback = document.createElement('span');
    fallback.className = 'tab-fallback';
    fallback.textContent = getMonogram({ url: tab.url, name: tab.title });
    setupCachedIcon(favicon, fallback, [
      tab.favIconUrl,
      ...getFaviconUrls(tab.url, { allowRemote: false })
    ]);

    const name = document.createElement('p');
    name.className = 'tab-title';
    name.textContent = tab.title;

    head.appendChild(favicon);
    head.appendChild(fallback);
    head.appendChild(name);

    const badges = document.createElement('div');
    badges.className = 'tab-badges';

    if (tab.audible) {
      const audio = document.createElement('span');
      audio.className = 'tab-badge audible';
      audio.textContent = tab.muted ? 'AUDIO MUTED' : 'AUDIO LIVE';
      badges.appendChild(audio);
    }

    if (tab.pinned) {
      const pinned = document.createElement('span');
      pinned.className = 'tab-badge';
      pinned.textContent = 'PIN';
      badges.appendChild(pinned);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tab-close';
    closeBtn.textContent = 'X';
    closeBtn.setAttribute('aria-label', `Close ${tab.title}`);
    closeBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      event.preventDefault();
      closeBrowserTab(tab.id);
    });

    top.appendChild(head);
    if (badges.childElementCount > 0) {
      top.appendChild(badges);
    }
    top.appendChild(closeBtn);

    const line = document.createElement('p');
    line.className = 'tab-url';
    line.textContent = tab.url || 'Internal browser page';

    const meta = document.createElement('div');
    meta.className = 'tab-meta';

    const host = document.createElement('p');
    host.className = 'tab-host';
    host.textContent = tab.host;

    const activeAge = document.createElement('p');
    activeAge.className = 'tab-age';
    activeAge.textContent = formatRelativeAge(tab.lastActiveAt, tab.active);

    meta.appendChild(host);
    meta.appendChild(activeAge);

    // Covers the card so all of it is clickable without nesting the close button.
    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'tab-jump';
    jumpBtn.title = tab.url || 'Internal browser page';
    jumpBtn.setAttribute('aria-label', `Switch to ${tab.title}`);
    jumpBtn.addEventListener('click', () => {
      focusBrowserTab(tab.id, tab.windowId);
    });

    item.appendChild(jumpBtn);
    item.appendChild(top);
    item.appendChild(line);
    item.appendChild(meta);
    tabsList.appendChild(item);
  }

  if (tabsToggleBtn) {
    if (!isFiltering && items.length > VISIBLE_TABS_COLLAPSED) {
      tabsToggleBtn.hidden = false;
      tabsToggleBtn.textContent = state.tabsExpanded ? 'Show fewer' : `Show all (${items.length})`;
    } else {
      tabsToggleBtn.hidden = true;
    }
  }
}

async function loadTabs() {
  try {
    if (!(await hasTabsPermission())) {
      state.tabs = [];
      renderTabsList();
      if (tabsSummary) {
        tabsSummary.textContent = 'Tabs API unavailable in this context';
      }
      return;
    }

    state.tabs = await fetchBrowserTabs();
    let activityChanged = false;
    for (const tab of state.tabs) {
      if (tab.active && !tab.lastActiveAt) {
        noteTabActive(tab);
        tab.lastActiveAt = Number(state.tabActivity[getTabActivityKey(tab)] || Date.now());
        activityChanged = true;
      }
    }
    pruneTabActivity(state.tabs);
    if (activityChanged) {
      saveTabActivity();
    }
  } catch (error) {
    state.tabs = [];
    renderTabsList();
    if (tabsSummary) {
      const detail = String(error?.message || 'Permission unavailable');
      tabsSummary.textContent = `Tabs unavailable: ${detail}`;
    }
    return;
  }

  renderTabsList();
}

function scheduleTabsReload() {
  if (state.tabsReloadTimer) {
    clearTimeout(state.tabsReloadTimer);
  }

  state.tabsReloadTimer = setTimeout(() => {
    state.tabsReloadTimer = null;
    loadTabs();
  }, 200);
}

function setupTabListeners() {
  if (state.tabListenersAttached) {
    return;
  }

  const tabsApi = getTabsApi();
  if (!tabsApi) {
    return;
  }

  const events = [
    tabsApi.onActivated,
    tabsApi.onAttached,
    tabsApi.onCreated,
    tabsApi.onDetached,
    tabsApi.onMoved,
    tabsApi.onRemoved,
    tabsApi.onReplaced,
    tabsApi.onUpdated
  ].filter(Boolean);

  for (const eventSource of events) {
    if (typeof eventSource.addListener === 'function') {
      eventSource.addListener(scheduleTabsReload);
    }
  }

  if (tabsApi.onActivated && typeof tabsApi.onActivated.addListener === 'function') {
    tabsApi.onActivated.addListener((activeInfo) => {
      noteTabActive(activeInfo);
      saveTabActivity();
    });
  }

  state.tabListenersAttached = events.length > 0;
}

