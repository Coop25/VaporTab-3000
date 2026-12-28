// UI event listeners and application bootstrap
const sidebarDrawer = document.getElementById('sidebarDrawer');
const sidebarDrawerToggle = document.getElementById('sidebarDrawerToggle');
const sidebarDrawerClose = document.getElementById('sidebarDrawerClose');
const sidebarDrawerBackdrop = document.getElementById('sidebarDrawerBackdrop');
const sidebarDrawerMedia = window.matchMedia('(max-width: 1030px)');

function setSidebarDrawerOpen(
  open,
  { restoreFocus = true, focusClose = true } = {}
) {
  if (!sidebarDrawer || !sidebarDrawerToggle || !sidebarDrawerBackdrop) {
    return;
  }

  const nextOpen = sidebarDrawerMedia.matches && Boolean(open);
  if (!nextOpen && restoreFocus && sidebarDrawer.contains(document.activeElement)) {
    sidebarDrawerToggle.focus();
  }

  document.body.classList.toggle('sidebar-drawer-open', nextOpen);
  sidebarDrawerToggle.setAttribute('aria-expanded', String(nextOpen));
  sidebarDrawerBackdrop.hidden = !nextOpen;
  sidebarDrawer.setAttribute('aria-hidden', sidebarDrawerMedia.matches ? String(!nextOpen) : 'false');
  sidebarDrawer.inert = sidebarDrawerMedia.matches && !nextOpen;

  if (nextOpen) {
    if (typeof closeCommandPalette === 'function') {
      closeCommandPalette({ restoreFocus: false });
    }
    if (focusClose) {
      requestAnimationFrame(() => sidebarDrawerClose?.focus());
    }
  }
}

function syncSidebarDrawerMode() {
  if (!sidebarDrawerMedia.matches) {
    document.body.classList.remove('sidebar-drawer-open');
    sidebarDrawerToggle?.setAttribute('aria-expanded', 'false');
    if (sidebarDrawerBackdrop) {
      sidebarDrawerBackdrop.hidden = true;
    }
    if (sidebarDrawer) {
      sidebarDrawer.setAttribute('aria-hidden', 'false');
      sidebarDrawer.inert = false;
    }
    return;
  }

  setSidebarDrawerOpen(false, { restoreFocus: false, focusClose: false });
}

sidebarDrawerToggle?.addEventListener('click', () => {
  setSidebarDrawerOpen(!document.body.classList.contains('sidebar-drawer-open'));
});
sidebarDrawerClose?.addEventListener('click', () => setSidebarDrawerOpen(false));
sidebarDrawerBackdrop?.addEventListener('click', () => setSidebarDrawerOpen(false));
sidebarDrawerMedia.addEventListener('change', syncSidebarDrawerMode);
syncSidebarDrawerMode();

searchInput.addEventListener('input', renderBookmarks);
searchInput.addEventListener('keydown', handleSearchSubmit);

refreshBtn.addEventListener('click', () => {
  helperText.textContent = '';
  loadBookmarks();
});
if (refreshTabsBtn) {
  refreshTabsBtn.addEventListener('click', () => {
    loadTabs();
  });
}
if (tabsToggleBtn) {
  tabSearch.addEventListener('input', renderTabsList);
  closeDuplicateTabsBtn.addEventListener('click', closeDuplicateTabs);
  tabsToggleBtn.addEventListener('click', () => {
    state.tabsExpanded = !state.tabsExpanded;
    writePersistentStorage(STORAGE_KEYS.tabsExpanded, state.tabsExpanded ? '1' : '0');
    renderTabsList();
  });
}

toggleBtn.addEventListener('click', () => {
  state.expanded = !state.expanded;
  writePersistentStorage(STORAGE_KEYS.expanded, state.expanded ? '1' : '0');
  renderBookmarks();
});
if (bookmarkOrderLock) {
  bookmarkOrderLock.checked = state.bookmarkOrderLocked;
  bookmarkOrderLock.addEventListener('change', () => {
    state.bookmarkOrderLocked = bookmarkOrderLock.checked;
    writePersistentStorage(STORAGE_KEYS.bookmarkOrderLocked, state.bookmarkOrderLocked ? '1' : '0');
    state.draggedBookmarkKey = '';
    clearBookmarkDropMarkers();
    renderBookmarks();
  });
}
if (openStackModalBtn) {
  openStackModalBtn.addEventListener('click', () => openStackModal());
}
if (openStackEditMenuBtn) {
  openStackEditMenuBtn.addEventListener('click', toggleStackEditMenu);
}
if (closeStackModalBtn) {
  closeStackModalBtn.addEventListener('click', closeStackModal);
}
if (cancelStackBtn) {
  cancelStackBtn.addEventListener('click', closeStackModal);
}
if (createStackBtn) {
  createStackBtn.addEventListener('click', createStackFromDraft);
}
if (stackNameInput) {
  stackNameInput.addEventListener('input', renderStackModal);
  stackNameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && !createStackBtn.disabled) {
      createStackFromDraft();
    }
  });
}
if (stackBookmarkSearch) {
  stackBookmarkSearch.addEventListener('input', renderStackModal);
}
if (stackModal) {
  stackModal.addEventListener('click', (event) => {
    if (event.target === stackModal) {
      closeStackModal();
    }
  });
}
document.addEventListener('click', (event) => {
  if (
    stackEditControl &&
    event.target instanceof Node &&
    !stackEditControl.contains(event.target)
  ) {
    closeStackEditMenu();
  }
});

addStatusBtn.addEventListener('click', addStatusSourceFromInputs);
statusTypeInput.addEventListener('change', updateStatusTypeHint);
statusUrlInput.addEventListener('input', () => statusUrlInput.setCustomValidity(''));
statusUrlInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    addStatusSourceFromInputs();
  }
});
refreshStatusBtn.addEventListener('click', refreshOperationsSidebar);
if (openStatusModalBtn) {
  openStatusModalBtn.addEventListener('click', () => openStatusModal());
}
if (editStatusBtn) {
  editStatusBtn.addEventListener('click', toggleStatusEditMode);
}
if (closeStatusModalBtn) {
  closeStatusModalBtn.addEventListener('click', closeStatusModal);
}
if (cancelStatusModalBtn) {
  cancelStatusModalBtn.addEventListener('click', closeStatusModal);
}
if (statusModal) {
  statusModal.addEventListener('click', (event) => {
    if (event.target === statusModal) {
      closeStatusModal();
    }
  });
}
if (bookmarkMatchNewBtn) {
  bookmarkMatchNewBtn.addEventListener('click', () => {
    resolveBookmarkMatchChoice({ type: 'new' });
  });
}
if (bookmarkMatchCancelBtn) {
  bookmarkMatchCancelBtn.addEventListener('click', closeBookmarkMatchModal);
}
if (closeBookmarkMatchModalBtn) {
  closeBookmarkMatchModalBtn.addEventListener('click', closeBookmarkMatchModal);
}
if (bookmarkMatchModal) {
  bookmarkMatchModal.addEventListener('click', (event) => {
    if (event.target === bookmarkMatchModal) {
      closeBookmarkMatchModal();
    }
  });
}
if (themeSwitcher) {
  themeSwitcher.addEventListener('change', () => {
    applyTheme(themeSwitcher.value || 'lcars');
  });
}
if (calcModeBar) {
  calcModeBar.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    if (!target.classList.contains('calc-mode-btn')) {
      return;
    }
    const nextMode = target.dataset.mode || 'base64';
    state.calcMode = nextMode;
    updateCalcUi();
    runCalculator();
  });
}
if (calcDirectionBtn) {
  calcDirectionBtn.addEventListener('click', () => {
    if (!(state.calcMode === 'base64' || state.calcMode === 'url')) {
      return;
    }
    state.calcDirection = state.calcDirection === 'encode' ? 'decode' : 'encode';
    updateCalcUi();
    runCalculator();
  });
}
if (calcRunBtn) {
  calcRunBtn.addEventListener('click', runCalculator);
}
if (calcQuickBar && calcInput) {
  calcQuickBar.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    if (!target.classList.contains('calc-quick-btn')) {
      return;
    }
    const preset = target.dataset.preset || '';
    if (preset === 'json') {
      calcInput.value = '{\n  "env": "prod",\n  "service": "api-gateway",\n  "ok": true\n}';
    } else if (preset === 'jwt') {
      calcInput.value = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkRldiBVc2VyIiwiaWF0IjoxNTE2MjM5MDIyfQ.signature';
    } else if (preset === 'query') {
      calcInput.value = 'service=auth api&env=prod&redirect=https://example.com/callback?source=tab';
    } else if (preset === 'iso') {
      calcInput.value = new Date().toISOString();
    }
    runCalculator();
  });
}
if (calcSwapBtn && calcInput && calcOutput) {
  calcSwapBtn.addEventListener('click', () => {
    const nextInput = calcOutput.value;
    calcInput.value = nextInput;
    runCalculator();
  });
}
if (calcCopyBtn && calcOutput) {
  calcCopyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(calcOutput.value || '');
      calcCopyBtn.textContent = 'Copied';
      setTimeout(() => {
        calcCopyBtn.textContent = 'Copy';
      }, 900);
    } catch {
      calcOutput.focus();
      calcOutput.select();
      document.execCommand('copy');
      calcCopyBtn.textContent = 'Copied';
      setTimeout(() => {
        calcCopyBtn.textContent = 'Copy';
      }, 900);
    }
  });
}
if (calcInput) {
  calcInput.addEventListener('input', () => {
    runCalculator();
  });
}
function keepTabKeyInDialog(event, dialog) {
  const focusable = Array.from(dialog.querySelectorAll('button, input, select, [tabindex="0"]'))
    .filter((element) => !element.disabled && element.getClientRects().length > 0);
  if (!focusable.length) {
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const outside = !dialog.contains(document.activeElement);
  if (event.shiftKey && (outside || document.activeElement === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (outside || document.activeElement === last)) {
    event.preventDefault();
    first.focus();
  }
}

document.addEventListener('keydown', (event) => {
  // The command palette has already dealt with this key.
  if (event.defaultPrevented) {
    return;
  }
  if (event.key === 'Tab') {
    const dialog = getOpenDialog();
    if (dialog) {
      keepTabKeyInDialog(event, dialog);
    }
    return;
  }
  if (event.key === 'Escape' && document.body.classList.contains('sidebar-drawer-open')) {
    setSidebarDrawerOpen(false);
    return;
  }
  if (event.key === 'Escape' && stackEditMenu && !stackEditMenu.hidden) {
    closeStackEditMenu();
    openStackEditMenuBtn.focus();
    return;
  }
  if (event.key === 'Escape' && stackModal && !stackModal.hidden) {
    closeStackModal();
    return;
  }
  if (event.key === 'Escape' && statusModal && !statusModal.hidden) {
    closeStatusModal();
    return;
  }
  if (event.key === 'Escape' && bookmarkMatchModal && !bookmarkMatchModal.hidden) {
    closeBookmarkMatchModal();
  }
});

function applyExternalStorageChanges(changedKeys) {
  if (changedKeys.has(STORAGE_KEYS.clicks)) {
    state.clicks = loadClicks();
  }
  if (changedKeys.has(STORAGE_KEYS.bookmarkOrder)) {
    state.bookmarkOrder = loadBookmarkOrder();
  }
  if (changedKeys.has(STORAGE_KEYS.bookmarkOrderLocked)) {
    state.bookmarkOrderLocked = readPersistentStorage(STORAGE_KEYS.bookmarkOrderLocked) !== '0';
  }
  if (changedKeys.has(STORAGE_KEYS.tabActivity)) {
    state.tabActivity = loadTabActivity();
  }
  if (changedKeys.has(STORAGE_KEYS.collapsedShells)) {
    state.collapsedShells = loadCollapsedShells();
  }
  if (changedKeys.has(STORAGE_KEYS.theme)) {
    applyTheme(readPersistentStorage(STORAGE_KEYS.theme) || 'lcars');
  }

  const bookmarkKeys = [STORAGE_KEYS.clicks, STORAGE_KEYS.bookmarkOrder, STORAGE_KEYS.bookmarkOrderLocked];
  if (!state.draggedBookmarkKey && bookmarkKeys.some((key) => changedKeys.has(key))) {
    renderBookmarks();
  }

  if (changedKeys.has(STORAGE_KEYS.statusSources) || changedKeys.has(STORAGE_KEYS.watchSource)) {
    const previousWatchId = state.watchSourceId;
    const previousWatchUrl = getWatchSource()?.url;
    state.statusSources = readStatusSources();
    state.watchSourceId = readPersistentStorage(STORAGE_KEYS.watchSource) || '';
    // The id leaves out the port and path, so compare the address as well.
    if (state.watchSourceId !== previousWatchId || getWatchSource()?.url !== previousWatchUrl) {
      // Drop any request still running for the previous source.
      state.githubIncident = null;
      state.githubIncidentRefreshToken += 1;
      state.githubIncidentIsRefreshing = false;
    }
    renderStatusList();
    renderGitHubIncidentCard();
    refreshOperationsSidebar();
  }
}

async function initializeApplication() {
  await initializePersistentStorage();
  hydrateStateFromPersistentStorage();
  setupPersistentStorageSync(applyExternalStorageChanges);

  updateClock();
  setInterval(updateClock, 1000);
  applyTheme(state.theme);
  updateOrbitalActivityOrb();
  setInterval(updateOrbitalActivityOrb, 760);
  setupMonitorShells();
  setupBookmarkListeners();
  setupSiteIconListener();
  updateCalcUi();
  runCalculator();
  state.statusSources = readStatusSources();
  ensureWatchSourceSelection();
  updateStatusRefreshMeta();
  updateGitHubIncidentMeta();
  setInterval(updateStatusRefreshMeta, 1000);
  setInterval(updateGitHubIncidentMeta, 1000);
  renderGitHubIncidentCard();
  renderStatusList();
  refreshOperationsSidebar();
  setInterval(refreshOperationsIfDue, 1000);
  document.addEventListener('visibilitychange', refreshOperationsIfDue);
  setupTabListeners();
  loadTabs();
  setInterval(() => {
    if (state.tabs.length) {
      renderTabsList();
    }
  }, 30000);
  loadBookmarks();
  initializePageTour();
}

initializeApplication();
