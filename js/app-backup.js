// Settings export and import as a JSON file
const BACKUP_FORMAT = 1;
// Well above the browser's storage limit, so an export always fits.
const BACKUP_MAX_BYTES = 50000000;
// Tab activity describes tabs open right now, so it means nothing elsewhere.
const BACKUP_SETTINGS = Object.keys(STORAGE_KEYS).filter((name) => name !== 'tabActivity');
const BACKUP_JSON_SHAPES = {
  statusSources: Array.isArray,
  bookmarkOrder: Array.isArray,
  clicks: (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every((count) => Number.isSafeInteger(count) && count >= 0),
  collapsedShells: (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
};

function createSettingsBackup() {
  const settings = {};
  for (const name of BACKUP_SETTINGS) {
    const value = readPersistentStorage(STORAGE_KEYS[name]);
    if (value !== null && value !== undefined) {
      settings[name] = value;
    }
  }
  return { app: 'VaporTab-3000', format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), settings };
}

function parseSettingsBackup(text) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error('That file is not a VaporTab backup.');
  }
  if (
    backup?.app !== 'VaporTab-3000' ||
    !backup.settings ||
    typeof backup.settings !== 'object' ||
    Array.isArray(backup.settings)
  ) {
    throw new Error('That file is not a VaporTab backup.');
  }
  if (backup.format !== BACKUP_FORMAT) {
    throw new Error('That backup was made by a newer version of VaporTab.');
  }

  const settings = {};
  for (const name of BACKUP_SETTINGS) {
    // Only a setting that is really absent may be put back to its default.
    if (!Object.hasOwn(backup.settings, name)) {
      continue;
    }
    const value = backup.settings[name];
    if (typeof value !== 'string') {
      throw new Error('That backup is damaged. Nothing was changed.');
    }
    if (BACKUP_JSON_SHAPES[name]) {
      let parsed = null;
      try {
        parsed = JSON.parse(value);
      } catch {
        // Reported below along with values of the wrong shape.
      }
      if (!BACKUP_JSON_SHAPES[name](parsed)) {
        throw new Error('That backup is damaged. Nothing was changed.');
      }
    }
    settings[name] = value;
  }
  return settings;
}

// Browsers name their bookmark folders differently, and stack keys include the
// folder. Match a stack by name when its folder is not found here.
function adaptStackKeysToThisBrowser(settings) {
  const stacks = state.allBookmarks.filter((bookmark) => bookmark.type === 'stack');
  const knownKeys = new Set(stacks.map((stack) => stack.metricKey));
  const adapt = (key) => {
    if (!key.startsWith('stack::') || knownKeys.has(key)) {
      return key;
    }
    const matches = stacks.filter((stack) => key.endsWith(`::${stack.name.toLowerCase()}`));
    return matches.length === 1 ? matches[0].metricKey : key;
  };

  const adapted = { ...settings };
  if (settings.clicks) {
    adapted.clicks = JSON.stringify(Object.fromEntries(
      Object.entries(JSON.parse(settings.clicks)).map(([key, count]) => [adapt(key), count])
    ));
  }
  if (settings.bookmarkOrder) {
    adapted.bookmarkOrder = JSON.stringify(
      JSON.parse(settings.bookmarkOrder).filter((key) => typeof key === 'string').map(adapt)
    );
  }
  return adapted;
}

function exportSettings() {
  const blob = new Blob([JSON.stringify(createSettingsBackup(), null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `vaportab-settings-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  settingsMessage.textContent = 'Backup saved to your downloads.';
}

async function importSettings(file) {
  try {
    if (file.size > BACKUP_MAX_BYTES) {
      throw new Error('That file is too large to be a VaporTab backup.');
    }
    const settings = adaptStackKeysToThisBrowser(parseSettingsBackup(await file.text()));
    if (!window.confirm('Replace your current VaporTab settings with this backup?')) {
      settingsMessage.textContent = 'Import cancelled.';
      return;
    }

    const values = {};
    for (const [name, value] of Object.entries(settings)) {
      values[STORAGE_KEYS[name]] = value;
    }
    // A setting missing from the backup was at its default when it was made.
    const defaultKeys = BACKUP_SETTINGS.filter((name) => !(name in settings)).map((name) => STORAGE_KEYS[name]);
    if (persistentStorageArea) {
      await extensionStorageSet(persistentStorageArea, values);
      await extensionStorageRemove(persistentStorageArea, defaultKeys);
    } else {
      for (const [key, value] of Object.entries(values)) {
        localStorage.setItem(key, value);
      }
      defaultKeys.forEach((key) => localStorage.removeItem(key));
    }
    location.reload();
  } catch (error) {
    settingsMessage.textContent = String(error?.message || 'The backup could not be imported.');
  }
}

exportSettingsBtn?.addEventListener('click', exportSettings);
importSettingsBtn?.addEventListener('click', () => importSettingsFile.click());
importSettingsFile?.addEventListener('change', () => {
  const [file] = importSettingsFile.files;
  if (file) {
    importSettings(file);
  }
  importSettingsFile.value = '';
});
