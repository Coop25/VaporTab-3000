const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { FIREFOX_ID, launch, sleep, startSite, waitFor } = require('./harness');

const browserName = process.env.TEST_BROWSER || 'chrome';
const isFirefox = browserName === 'firefox';
const firefoxOnly = { skip: isFirefox ? false : 'Firefox only' };
let app;
let site;
let control; // A VaporTab page that stays open and is used to inspect the browser.

const run = (callback, ...args) => control.evaluate(callback, ...args);
const listTabs = () => run(async () => (await chrome.tabs.query({}))
  .map((tab) => ({ id: tab.id, index: tab.index, active: tab.active, url: tab.url })));
const createTab = async (path, options = {}) => {
  const id = await run(
    async (url, extra) => (await chrome.tabs.create({ url, active: false, ...extra })).id,
    site.origin + path,
    options
  );
  await waitFor(async () => (await listTabs()).some((tab) => tab.id === id && tab.url === site.origin + path), 'tab did not load');
  return id;
};
const clickCard = async (page, selector, text) => {
  const find = () => page.evaluateHandle((css, wanted) => Array.from(document.querySelectorAll(css))
    .find((element) => element.closest('.bookmark, .tab-item').textContent.includes(wanted)) || null, selector, text);
  // The card can be redrawn while we aim at it; if so, look it up again.
  for (let attempt = 1; ; attempt += 1) {
    await waitFor(async () => (await find()).asElement(), `no card for ${text}`);
    try {
      await app.clickElement(page, (await find()).asElement());
      return;
    } catch (error) {
      if (attempt === 3) {
        throw error;
      }
    }
  }
};
const click = async (page, selector) => app.clickElement(page, await page.$(selector));
const readSetting = (key) => run(async (name) => (await chrome.storage.local.get(name))[name], key);

before(async () => {
  site = await startSite();
  app = await launch(browserName);
  control = await (async () => {
    const page = await app.openPage();
    await page.evaluate(async (origin) => {
      await chrome.storage.local.set({ 'new-tab-tour-completed': '1' });
      const folder = await chrome.bookmarks.create({ title: 'Test folder' });
      for (const name of ['a', 'b', 'c', 'd']) {
        await chrome.bookmarks.create({ parentId: folder.id, title: `bm-${name}`, url: `${origin}/${name}` });
      }
    }, site.origin);
    await app.reloadPage(page);
    return page;
  })();
}, { timeout: 60000 });

afterEach(async () => {
  await run(async () => {
    const own = await chrome.tabs.getCurrent();
    const others = (await chrome.tabs.query({})).filter((tab) => tab.id !== own.id);
    await chrome.tabs.remove(others.map((tab) => tab.id));
  });
});

after(async () => {
  await app?.close();
  site?.close();
});

const options = { timeout: 25000 };

test('a collapsed panel stays collapsed after a reload', options, async () => {
  const page = await app.openPage();
  await click(page, '.devtools-terminal .monitor-header');
  await sleep(200);
  await app.reloadPage(page);
  assert.ok(await page.evaluate(() => document.querySelector('.devtools-terminal').classList.contains('is-collapsed')));
  await run(() => chrome.storage.local.remove('new-tab-collapsed-shells'));
});

test('tab cards jump to and close tabs', options, async () => {
  const id = await createTab('/card');
  const page = await app.openPage();
  await clickCard(page, '.tab-jump', '/card');
  await waitFor(async () => (await listTabs()).find((tab) => tab.id === id).active, 'tab was not activated');
  const second = await app.openPage();
  await clickCard(second, '.tab-close', '/card');
  await waitFor(async () => !(await listTabs()).some((tab) => tab.id === id), 'tab was not closed');
  assert.equal(await second.evaluate(() => document.querySelectorAll('button button, a button').length), 0);
});

test('a reused tab from another window is moved here and activated', options, async () => {
  const id = await run(async (url) => {
    const created = await chrome.windows.create({ url });
    await chrome.tabs.create({ windowId: created.id, url: `${url}-other`, active: false });
    return created.tabs[0].id;
  }, `${site.origin}/a`);
  await waitFor(async () => (await listTabs()).some((tab) => tab.id === id && tab.url.endsWith('/a')), 'window did not load');
  await control.bringToFront().catch(() => {}); // Chrome opens new pages in the front window.
  await run(async () => chrome.windows.update((await chrome.tabs.getCurrent()).windowId, { focused: true }));
  const page = await app.openPage();
  const windowId = await page.evaluate(async () => (await chrome.tabs.getCurrent()).windowId);
  await page.evaluate(() => {
    openBookmarkMatchModal = async (url, matches) => ({ type: 'existing', tab: matches.find((tab) => tab.url === url) });
    setTimeout(() => openBookmarkTarget(state.allBookmarks.find((bookmark) => bookmark.name === 'bm-a').url), 0);
  });
  await waitFor(() => run(async (tabId, target) => {
    const tab = await chrome.tabs.get(tabId);
    return tab.active && tab.windowId === target;
  }, id, windowId), 'tab was not moved and activated');
});

test('a stack launches in order and reuses open tabs', options, async () => {
  await createTab('/s1', { index: 0 });
  await createTab('/tail');
  const page = await app.openPage();
  await page.evaluate((origin) => {
    openBookmarkMatchModal = async (url, matches) => ({ type: 'existing', tab: matches[0] });
    launchStackBookmark({ name: 'x', launchItems: ['s0', 's1', 's2', 's3'].map((name) => ({ name, url: `${origin}/${name}` })) });
  }, site.origin);
  const order = async () => (await listTabs()).filter((tab) => tab.url.startsWith(site.origin))
    .sort((a, b) => a.index - b.index).map((tab) => new URL(tab.url).pathname).join(' ');
  await waitFor(async () => (await order()).includes('/s3'), 'stack did not finish');
  assert.equal(await order(), '/tail /s3 /s0 /s1 /s2');
});

test('ctrl+click opens a bookmark in a new tab', options, async () => {
  const page = await app.openPage();
  const count = (await listTabs()).length;
  await app.withControl(page, () => clickCard(page, '.bookmark-title', 'bm-c'));
  await waitFor(async () => (await listTabs()).length === count + 1, 'no new tab');
  assert.match(await page.evaluate(() => location.href), /new-tab\.html$/);
});

test('typed text is recognised as an address or a search', options, async () => {
  const inputs = ['localhost:3000', 'example.com:8080/x', 'note: buy milk', 'define:word', 'https://a.com/', 'about:blank', 'two words'];
  assert.deepEqual(await run((values) => values.map(resolveAddressInput), inputs),
    ['http://localhost:3000/', 'https://example.com:8080/x', '', '', 'https://a.com/', 'about:blank', '']);
});

test('a web search uses the browser search engine', options, async () => {
  const page = await app.openPage();
  const calls = await page.evaluate(() => {
    const seen = [];
    const query = (details) => { seen.push(details); return Promise.resolve(); };
    Object.defineProperty(chrome, 'search', { value: { query }, configurable: true });
    searchInput.value = 'two words';
    handleSearchSubmit({ key: 'Enter' });
    handleSearchSubmit({ key: 'Enter', isComposing: true });
    return seen;
  });
  assert.deepEqual(calls, [{ text: 'two words', disposition: 'CURRENT_TAB' }]);
});

test('a failed search is not sent to another engine', options, async () => {
  const page = await app.openPage();
  assert.deepEqual(await page.evaluate(async () => {
    const opened = [];
    navigateCurrentTab = (url) => opened.push(url);
    const query = () => Promise.reject(new Error('no engine'));
    Object.defineProperty(chrome, 'search', { value: { query }, configurable: true });
    await searchWeb('private words');
    return [opened, /could not run that search/.test(helperText.textContent)];
  }), [[], true]);
});

test('the saved order survives a bookmark API failure', options, async () => {
  const page = await app.openPage();
  const [before, afterFailure] = await page.evaluate(async () => {
    const saved = readPersistentStorage(STORAGE_KEYS.bookmarkOrder);
    fetchBrowserBookmarks = async () => { throw new Error('unavailable'); };
    await loadBookmarks();
    return [saved, readPersistentStorage(STORAGE_KEYS.bookmarkOrder)];
  });
  assert.ok(JSON.parse(before).length >= 4);
  assert.equal(afterFailure, before);
});

test('stacks: message stays, equal names both show, renaming keeps clicks', options, async () => {
  const page = await app.openPage();
  const create = (names) => page.evaluate(async (wanted) => {
    openStackModal();
    state.stackDraft = new Set(state.allBookmarks.filter((item) => wanted.includes(item.name)).map(getBookmarkMetricKey));
    stackNameInput.value = 'Twin';
    await createStackFromDraft();
  }, names);
  await create(['bm-b', 'bm-c']);
  await sleep(700);
  assert.match(await page.evaluate(() => helperText.textContent), /Twin/);
  await create(['bm-a', 'bm-d']);
  await sleep(500);
  assert.equal(await page.evaluate(() => state.allBookmarks.filter((item) => item.type === 'stack').length), 2);
  assert.deepEqual(await page.evaluate(async () => {
    const stack = state.allBookmarks.filter((item) => item.type === 'stack')[1];
    state.clicks[stack.metricKey] = 5;
    openStackModal(stack);
    await createStackFromDraft();
    return [getBookmarkClicks(stack.metricKey), state.bookmarkOrder.includes(stack.metricKey)];
  }), [5, true]);
  await sleep(500);
  assert.equal(await page.evaluate(async () => {
    const stack = state.allBookmarks.find((item) => item.type === 'stack');
    state.clicks[stack.metricKey] = 7;
    openStackModal(stack);
    stackNameInput.value = 'Renamed';
    await createStackFromDraft();
    return getBookmarkClicks(state.allBookmarks.find((item) => item.name === 'Renamed').metricKey);
  }), 7);
});

test('stacks with equal names keep their own keys when folders move', options, async () => {
  assert.deepEqual(await run(() => {
    const savedOrder = state.bookmarkOrder;
    const older = { type: 'stack', metricKey: 'stack::x::twin', folderId: '1', dateAdded: 1 };
    const newer = { ...older, folderId: '2', dateAdded: 2 };
    const keys = (items) => dedupeBookmarks(items).map((item) => `${item.folderId}=${item.metricKey}`).sort();
    state.bookmarkOrder = ['stack::x::twin'];
    const results = [keys([older, newer]), keys([newer, older])];
    state.bookmarkOrder = ['stack::x::twin', 'stack::x::twin::2'];
    results.push(keys([newer, older]), keys([newer]));
    state.bookmarkOrder = savedOrder;
    return results;
  }), [
    ['1=stack::x::twin', '2=stack::x::twin::2'],
    ['1=stack::x::twin', '2=stack::x::twin::2'],
    ['1=stack::x::twin', '2=stack::x::twin::2'],
    ['2=stack::x::twin::2']
  ]);
});

test('editing the last of two equal stacks does not take over old clicks', options, async () => {
  const page = await app.openPage();
  assert.deepEqual(await page.evaluate(() => {
    const key = 'stack::x::twin::2';
    const stack = { type: 'stack', name: 'Twin', folderId: '2', metricPrefix: 'stack::x::', metricKey: key };
    saveClicks = () => {};
    saveBookmarkOrder = () => {};
    state.allBookmarks = [stack];
    state.clicks = { 'stack::x::twin': 12 };
    state.bookmarkOrder = [key];
    transferStackMetrics(stack, 'twin');
    return [state.bookmarkOrder, getBookmarkClicks(key)];
  }), [['stack::x::twin::2'], 0]);
});

test('icon lookups never expose private addresses', options, async () => {
  const lookups = await run(() => ['http://localhost:8/x', 'http://192.168.1.4/', 'about:config', 'file:///C:/a', 'http://payroll.office.localdomain/', 'https://ex.com/p?token=1']
    .map((url) => getFaviconUrls(url).filter((item) => item.includes('gstatic')).map(decodeURIComponent).join('')));
  assert.deepEqual(lookups.slice(0, 5), ['', '', '', '', '']);
  assert.match(lookups[5], /url=https:\/\/ex\.com&/);
});

test('dialogs and the palette handle the keyboard correctly', options, async () => {
  const page = await app.openPage();
  await page.evaluate(() => openCommandPalette());
  await app.pressKey(page, 'Tab');
  await app.pressKey(page, 'Enter');
  assert.equal(await page.evaluate(() => commandPaletteIsOpen), false);
  await page.evaluate(() => openStatusModal());
  for (let index = 0; index < 8; index += 1) {
    await app.pressKey(page, 'Tab');
    assert.ok(await page.evaluate(() => statusModal.contains(document.activeElement)), 'focus left the dialog');
  }
  await app.withControl(page, () => app.pressKey(page, 'k'));
  assert.equal(await page.evaluate(() => commandPaletteIsOpen), false);
  await app.pressKey(page, 'Escape');
  assert.equal(await page.evaluate(() => statusModal.hidden), true);
});

test('Net Ops reports outages and keeps an emptied list empty', options, async () => {
  const page = await app.openPage();
  const pulse = await page.evaluate(() => {
    for (const source of state.statusSources) {
      state.statusById.set(source.id, { ok: true, tone: 'down', description: 'Major outage' });
    }
    updateStatusPulse();
    return statusPulse.className;
  });
  assert.match(pulse, /\bdown\b/);
  await page.evaluate(() => { state.statusSources = []; saveStatusSources(); });
  await sleep(200);
  await app.reloadPage(page);
  assert.equal(await page.evaluate(() => state.statusSources.length), 0);
  await run(() => chrome.storage.local.remove('new-tab-status-sources'));
});

test('an up/down check follows a service on a local address', options, async (t) => {
  const target = await startSite();
  t.after(() => target.close());
  const page = await app.openPage();
  await page.evaluate(() => openStatusModal());
  const source = await page.evaluate((url) => {
    statusTypeInput.value = 'ping';
    statusNameInput.value = 'My server';
    statusUrlInput.value = url;
    addStatusSourceFromInputs();
    return state.statusSources.find((item) => item.type === 'ping');
  }, target.origin);
  assert.ok(source);
  const status = () => page.evaluate((id) => state.statusById.get(id) || null, source.id);
  assert.match((await waitFor(status, 'check did not run', 20000)).description, /^Responding/);
  target.close();
  assert.equal((await page.evaluate((item) => fetchStatus(item), source)).ok, false);
  await page.evaluate((id) => setWatchSource(id), source.id);
  assert.notEqual(await page.evaluate(() => state.watchSourceId), source.id);
  await app.reloadPage(page);
  assert.equal(await page.evaluate((id) => state.statusSources.find((item) => item.id === id)?.type, source.id), 'ping');
  await run(() => chrome.storage.local.remove('new-tab-status-sources'));
});

test('one host can have several checks, and repeats are reported', options, async () => {
  const page = await app.openPage();
  const result = await page.evaluate((origin) => {
    refreshStatuses = async () => {};
    const add = (path) => {
      openStatusModal();
      statusTypeInput.value = 'ping';
      statusNameInput.value = '';
      statusUrlInput.value = origin + path;
      addStatusSourceFromInputs();
      return [state.statusSources.filter(isPingSource).length, statusModal.hidden];
    };
    return [add('/a'), add('/b'), add('/b')];
  }, site.origin);
  assert.deepEqual(result, [[1, true], [2, true], [2, false]]);
  const dragged = await page.evaluate(() => {
    closeStatusModal();
    state.statusEditMode = true;
    renderStatusList();
    const row = Array.from(document.querySelectorAll('.status-item')).at(-1);
    const event = new DragEvent('dragstart', { dataTransfer: new DataTransfer(), bubbles: true });
    row.dispatchEvent(event);
    return [event.dataTransfer.getData('text/plain'), state.draggedStatusId];
  });
  assert.equal(dragged[0], 'VaporTab service');
  assert.match(dragged[1], /^ping::/);
  await run(() => chrome.storage.local.remove('new-tab-status-sources'));
});

test('a Watch change in another page interrupts a slow check', options, async () => {
  const page = await app.openPage();
  const target = await page.evaluate(() => {
    window.requested = [];
    window.fetch = (url) => { window.requested.push(String(url)); return new Promise(() => {}); };
    state.githubIncidentIsRefreshing = false;
    refreshGitHubIncidentCard();
    window.requested = [];
    const next = state.statusSources.find((source) => source.id !== state.watchSourceId);
    return { id: next.id, incidents: getStatusSiblingUrl(next.url, 'incidents.json') };
  });
  await run((id) => chrome.storage.local.set({ 'new-tab-watch-source': id }), target.id);
  await waitFor(() => page.evaluate((url) => window.requested.some((item) => item.startsWith(url)), target.incidents),
    'the new Watch source was not requested');

  const movedUrl = await page.evaluate(() => {
    window.requested = [];
    const moved = new URL(getWatchSource().url);
    moved.port = '9000';
    return moved.toString();
  });
  await run((id, url) => {
    const sources = readStatusSources().map((source) => (source.id === id ? { ...source, url } : source));
    return chrome.storage.local.set({ 'new-tab-status-sources': JSON.stringify(sources) });
  }, target.id, movedUrl);
  await waitFor(() => page.evaluate(() => window.requested.some((item) => item.includes(':9000/api/v2/incidents.json'))),
    'the new address was not requested');
  await run(() => chrome.storage.local.remove(['new-tab-watch-source', 'new-tab-status-sources']));
});

test('two open pages do not lose clicks', options, async () => {
  const pages = [await app.openPage(), await app.openPage()];
  for (const [index, page] of pages.entries()) {
    await page.evaluate((key) => { state.clicks[key] = getBookmarkClicks(key) + 1; saveClicks(); }, `key-${index}`);
    await sleep(300);
  }
  const clicks = JSON.parse(await readSetting('new-tab-clicks'));
  assert.deepEqual([clicks['key-0'], clicks['key-1']], [1, 1]);
});

test('a setting that failed to save can be saved again', options, async () => {
  const page = await app.openPage();
  await page.evaluate(async () => {
    const realSet = extensionStorageSet;
    extensionStorageSet = async () => { throw new Error('quota'); };
    writePersistentStorage(STORAGE_KEYS.tag, 'retry-me');
    await new Promise((resolve) => setTimeout(resolve, 50));
    extensionStorageSet = realSet;
    writePersistentStorage(STORAGE_KEYS.tag, 'retry-me');
  });
  await waitFor(async () => await readSetting('new-tab-active-tag') === 'retry-me', 'setting was not saved again');
  await run(() => chrome.storage.local.remove('new-tab-active-tag'));
});

test('a blocked address gives feedback', options, async () => {
  const page = await app.openPage();
  await page.evaluate((url) => { navigateCurrentTab(url); }, isFirefox ? 'about:config' : 'javascript:void(0)');
  await waitFor(() => page.evaluate(() => helperText.textContent), 'no message');
});

test('the tab filter narrows the list', options, async () => {
  await createTab('/needle');
  await createTab('/hay');
  const page = await app.openPage();
  const filter = (text) => page.evaluate((value) => {
    tabSearch.value = value;
    tabSearch.dispatchEvent(new Event('input'));
    return Array.from(document.querySelectorAll('.tab-url'), (element) => new URL(element.textContent).pathname);
  }, text);
  assert.deepEqual(await filter('needle LOCALHOST'), ['/needle']);
  assert.deepEqual(await filter('no such tab'), []);
});

test('closing duplicates keeps one copy and asks first', options, async () => {
  for (const path of ['/dup', '/dup', '/dup', '/dup?x=1', '/pin']) {
    await createTab(path);
  }
  await createTab('/pin', { pinned: true });
  const page = await app.openPage();
  const paths = async () => (await listTabs()).filter((tab) => tab.url.startsWith(site.origin))
    .map((tab) => tab.url.slice(site.origin.length)).sort();
  // The inspection page is an active-elsewhere VaporTab copy, so it is a duplicate too: pin it.
  await run(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { pinned: true }));
  await waitFor(() => page.evaluate(() => closeDuplicateTabsBtn.textContent === 'Close 3 duplicates'), 'wrong duplicate count');
  await click(page, '#closeDuplicateTabsBtn');
  assert.match(await page.evaluate(() => closeDuplicateTabsBtn.textContent), /^Confirm/);
  assert.equal((await paths()).length, 6);
  await click(page, '#closeDuplicateTabsBtn');
  await waitFor(async () => (await paths()).length === 3, 'duplicates were not closed');
  assert.deepEqual(await paths(), ['/dup', '/dup?x=1', '/pin']);
  await run(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { pinned: false }));
});

test('a duplicate opened after asking is not closed', options, async () => {
  // Pinned so that this second VaporTab page is not itself closed as a duplicate.
  await run(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { pinned: true }));
  const ids = [await createTab('/late'), await createTab('/late')];
  const page = await app.openPage();
  await waitFor(() => page.evaluate(() => state.tabs.filter((tab) => tab.url.endsWith('/late')).length === 2), 'tabs not listed');
  await page.evaluate(() => closeDuplicateTabs());
  ids.push(await createTab('/late'));
  await page.evaluate(() => closeDuplicateTabs());
  const left = (await listTabs()).filter((tab) => ids.includes(tab.id));
  assert.equal(left.length, 2);
  assert.ok(left.some((tab) => tab.id === ids[2]), 'closed a tab that was not offered');
  await run(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { pinned: false }));
});

test('tabs that refuse to close are not counted as closed', options, async () => {
  await createTab('/stuck');
  await createTab('/stuck');
  const page = await app.openPage();
  await waitFor(() => page.evaluate(() => state.tabs.filter((tab) => tab.url.endsWith('/stuck')).length === 2), 'tabs not listed');
  assert.match(await page.evaluate(async () => {
    closeBrowserTab = async () => {};
    await closeDuplicateTabs();
    await closeDuplicateTabs();
    return tabsHelperText.textContent;
  }), /^Closed 0 duplicate tabs\. \d+ could not be closed\.$/);
});

test('settings can be exported, imported, and are validated', options, async () => {
  const page = await app.openPage();
  const backup = await page.evaluate(() => {
    applyTheme('orbital');
    state.clicks = { 'https://kept.example/': 4 };
    saveClicks();
    const text = JSON.stringify(createSettingsBackup());
    applyTheme('dark');
    state.clicks = {};
    saveClicks();
    return text;
  });
  await sleep(200);
  const importText = (text) => page.evaluate((value) => {
    window.confirm = () => true;
    window.beforeReload = true;
    importSettings(new File([value], 'backup.json'));
  }, text);

  const damaged = JSON.parse(backup);
  damaged.settings.clicks = '[1';
  const badCount = JSON.parse(backup);
  badCount.settings.clicks = '{"https://kept.example/":{"toString":0}}';
  const wrongType = JSON.parse(backup);
  wrongType.settings.clicks = { 'https://kept.example/': 4 };
  const noSettings = { ...JSON.parse(backup), settings: [] };
  const readAll = () => run(() => chrome.storage.local.get(BACKUP_SETTINGS.map((name) => STORAGE_KEYS[name])));
  const untouched = await readAll();
  for (const bad of ['not json', '{"app":"Other"}', ...[damaged, badCount, wrongType, noSettings].map((item) => JSON.stringify(item))]) {
    await page.evaluate(() => { settingsMessage.textContent = ''; });
    await importText(bad);
    await waitFor(() => page.evaluate(() => settingsMessage.textContent), 'no error message');
    assert.deepEqual(await readAll(), untouched);
  }

  // Not in the backup, so the import has to put it back to its default.
  assert.equal(JSON.parse(backup).settings.statusSources, undefined);
  await page.evaluate(() => { state.statusSources = []; saveStatusSources(); });
  await sleep(200);
  await page.evaluate(() => {
    settingsMessage.textContent = '';
    window.realSet = extensionStorageSet;
    extensionStorageSet = async () => { throw new Error('quota'); };
  });
  const beforeFailure = await readAll();
  await importText(backup);
  await waitFor(() => page.evaluate(() => settingsMessage.textContent === 'quota'), 'failed import was not reported');
  assert.deepEqual(await readAll(), beforeFailure);
  await page.evaluate(() => { extensionStorageSet = window.realSet; });

  const fallback = await page.evaluate(async (text) => {
    const area = persistentStorageArea;
    localStorage.setItem(STORAGE_KEYS.tag, 'Work');
    persistentStorageArea = null;
    await importSettings(new File([text], 'backup.json'));
    persistentStorageArea = area;
    const result = [localStorage.getItem(STORAGE_KEYS.tag), settingsMessage.textContent];
    localStorage.removeItem(STORAGE_KEYS.tag);
    return result;
  }, backup);
  assert.equal(fallback[0], 'Work');
  assert.match(fallback[1], /nothing was imported/);
  await importText(backup + ' '.repeat(6000000));
  await app.waitForReload(page);
  assert.ok(await page.evaluate(() => state.statusSources.length) > 0);
  // A backup made after an import has to be importable too.
  assert.ok(await page.evaluate(() => parseSettingsBackup(JSON.stringify(createSettingsBackup())).clicks));
  assert.deepEqual(await page.evaluate(() => [state.theme, state.clicks['https://kept.example/']]), ['orbital', 4]);
});

test('imported stack data matches stacks in differently named folders', options, async () => {
  assert.deepEqual(await run(() => {
    const saved = state.allBookmarks;
    state.allBookmarks = [{ type: 'stack', name: 'Morning', metricKey: 'stack::bookmarks toolbar::morning' }];
    const result = adaptStackKeysToThisBrowser({ clicks: '{"stack::bookmarks bar::morning":3,"https://a.com/":1}' });
    state.allBookmarks = saved;
    return JSON.parse(result.clicks);
  }), { 'stack::bookmarks toolbar::morning': 3, 'https://a.com/': 1 });
});

test('separators are not shown as bookmarks', { ...options, ...firefoxOnly }, async () => {
  assert.deepEqual(await run(async () => {
    await chrome.bookmarks.create({ type: 'separator' });
    return (await fetchBrowserBookmarks()).items.filter((item) => item.url === 'data:');
  }), []);
});

test('the background script saves icons after the page is gone', { ...options, ...firefoxOnly }, async (t) => {
  const [bookmarked, other] = [await startSite(), await startSite()];
  t.after(() => { bookmarked.close(); other.close(); });
  const savedIcons = () => run(async () => Object.keys(await chrome.storage.local.get(null))
    .filter((key) => key.startsWith(SITE_ICON_PREFIX)).map((key) => key.slice(SITE_ICON_PREFIX.length)));
  const id = await run(async (url) => (await chrome.bookmarks.create({ title: 'icon-site', url })).id, `${bookmarked.origin}/`);
  const page = await app.openPage();
  await waitFor(async () => await app.firefoxWindow(
    `WebExtensionPolicy.getByID('${FIREFOX_ID}').extension.backgroundState`
  ) === 'stopped', 'background script did not go idle', 8000);

  await clickCard(page, '.bookmark-title', 'icon-site');
  await waitFor(async () => (await savedIcons()).includes(bookmarked.host), 'icon was not saved');
  const next = await app.openPage();
  await waitFor(() => next.evaluate(() => Array.from(document.querySelectorAll('.bookmark'))
    .find((card) => card.textContent.includes('icon-site'))
    ?.querySelector('img.show')?.src.startsWith('data:image/')), 'saved icon was not shown');

  await run((url) => chrome.tabs.create({ url, active: false }), other.origin);
  await sleep(1200);
  assert.ok(!(await savedIcons()).includes(other.host), 'saved an icon for a site that is not bookmarked');
  await run((bookmarkId) => chrome.bookmarks.remove(bookmarkId), id);
  await waitFor(async () => !(await savedIcons()).includes(bookmarked.host), 'icon was not removed');
});
