// Firefox background script. Extensions cannot read Firefox's icon store, but an
// open tab does expose its icon, so keep a copy for sites that are bookmarked.
const SITE_ICON_MAX_LENGTH = 200000;
// Some sites redraw their icon constantly (unread badges), so limit rewrites.
const SITE_ICON_REFRESH_MS = 86400000;

function isSaveableTab(tab) {
  const icon = String(tab?.favIconUrl || '');
  return !tab?.incognito && /^data:image\//i.test(icon) && icon.length <= SITE_ICON_MAX_LENGTH;
}

function collectBookmarkIconKeys(nodes, keys = new Set()) {
  for (const node of nodes || []) {
    for (const key of getSiteIconKeys(node.url)) {
      keys.add(key);
    }
    collectBookmarkIconKeys(node.children, keys);
  }
  return keys;
}

async function getBookmarkedIconKeys() {
  return collectBookmarkIconKeys(await browser.bookmarks.getTree());
}

async function saveTabIcon(tab, bookmarkedKeys = null) {
  if (!isSaveableTab(tab)) {
    return;
  }

  const tabKeys = getSiteIconKeys(tab.url);
  const stored = await browser.storage.local.get(tabKeys);
  const now = Date.now();
  const dueKeys = tabKeys.filter((key) => !(now - stored[key]?.savedAt < SITE_ICON_REFRESH_MS));
  if (!dueKeys.length) {
    return;
  }

  const allowedKeys = bookmarkedKeys || await getBookmarkedIconKeys();
  const updates = {};
  for (const key of dueKeys) {
    if (allowedKeys.has(key)) {
      updates[key] = { icon: tab.favIconUrl, savedAt: now };
    }
  }
  if (Object.keys(updates).length) {
    await browser.storage.local.set(updates);
  }
}

async function saveOpenTabIcons() {
  const [tabs, bookmarkedKeys] = await Promise.all([browser.tabs.query({}), getBookmarkedIconKeys()]);
  for (const tab of tabs) {
    await saveTabIcon(tab, bookmarkedKeys);
  }
}

async function removeUnusedIcons() {
  const [stored, bookmarkedKeys] = await Promise.all([browser.storage.local.get(null), getBookmarkedIconKeys()]);
  const unusedKeys = Object.keys(stored)
    .filter((key) => key.startsWith(SITE_ICON_PREFIX) && !bookmarkedKeys.has(key));
  if (unusedKeys.length) {
    await browser.storage.local.remove(unusedKeys);
  }
}

function runIconTask(task) {
  return task.catch((error) => console.error('Unable to update saved site icons', error));
}

browser.tabs.onUpdated.addListener(
  (tabId, changeInfo, tab) => runIconTask(saveTabIcon(tab)),
  { properties: ['favIconUrl'] }
);
browser.runtime.onInstalled.addListener(() => runIconTask(saveOpenTabIcons()));
browser.runtime.onStartup.addListener(() => runIconTask(removeUnusedIcons().then(saveOpenTabIcons)));
browser.bookmarks.onCreated.addListener(() => runIconTask(saveOpenTabIcons()));
browser.bookmarks.onChanged.addListener(() => runIconTask(removeUnusedIcons().then(saveOpenTabIcons)));
browser.bookmarks.onRemoved.addListener(() => runIconTask(removeUnusedIcons()));
