// Saved site icons, shared by the page and the Firefox background script.
// Chrome reads the browser's own icon cache instead, so nothing is saved there.
const SITE_ICON_PREFIX = 'new-tab-site-icon::';

// Most specific first: this exact page, then its site. Scheme, "www.", query,
// and hash are ignored so common redirects still match the bookmark.
function getSiteIconKeys(url) {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) {
      return [];
    }
    const site = parsed.host.replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    const siteKey = `${SITE_ICON_PREFIX}${site}`;
    return path ? [`${siteKey}${path}`, siteKey] : [siteKey];
  } catch {
    return [];
  }
}
