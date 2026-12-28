// Runs the packaged extension in a real browser with a temporary profile.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const FIREFOX_ID = 'vaportab-3000@local';
const FIREFOX_UUID = '11111111-2222-4333-8444-555555555555';
// A build machine can need many seconds for the first page after a cold start.
const PAGE_OPEN_TIMEOUT_MS = 25000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, message, timeout = 6000) {
  const end = Date.now() + timeout;
  let last;
  do {
    last = await check();
    if (last) {
      return last;
    }
    await sleep(60);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${message}`);
}

function unpackExtension(browserName) {
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const archive = path.join(ROOT, 'web-ext-artifacts', `vaportab-3000-${version}-${browserName}.zip`);
  if (!fs.existsSync(archive)) {
    throw new Error(`${archive} is missing. Run "task package:force" first.`);
  }
  const target = fs.mkdtempSync(path.join(os.tmpdir(), `vaportab-${browserName}-`));
  if (process.platform === 'win32') {
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', target]);
  } else {
    execFileSync('unzip', ['-q', archive, '-d', target]);
  }
  return target;
}

// Local site that has its own icon.
async function startSite() {
  const icon = fs.readFileSync(path.join(ROOT, 'icons', 'icon-32.png'));
  const server = http.createServer((request, response) => {
    if (request.url === '/site-icon.png') {
      response.setHeader('content-type', 'image/png');
      response.end(icon);
      return;
    }
    response.setHeader('content-type', 'text/html');
    response.end(`<link rel="icon" href="/site-icon.png"><title>${request.url}</title>${request.url}`);
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const host = `localhost:${server.address().port}`;
  return { host, origin: `http://${host}`, close: () => { server.closeAllConnections(); server.close(); } };
}

async function launch(browserName) {
  const puppeteer = require('puppeteer');
  const isFirefox = browserName === 'firefox';
  const extensionDir = unpackExtension(browserName);
  const browser = await puppeteer.launch(isFirefox
    ? {
        browser: 'firefox',
        headless: true,
        executablePath: process.env.FIREFOX_PATH || undefined,
        args: ['--width=1500', '--height=1100'],
        extraPrefsFirefox: {
          'extensions.webextensions.uuids': JSON.stringify({ [FIREFOX_ID]: FIREFOX_UUID }),
          // Suspend the background script quickly so tests prove it wakes up.
          'extensions.background.idle.timeout': 600
        }
      }
    : { headless: true, enableExtensions: true, executablePath: process.env.CHROME_PATH || undefined });

  const installed = await browser.installExtension(extensionDir);
  const baseUrl = isFirefox
    ? `moz-extension://${FIREFOX_UUID}`
    : `chrome-extension://${installed.id || installed}`;

  // Firefox does not let automation open or click extension pages directly, so
  // tabs and input go through the browser window itself.
  const firefoxWindow = async (expression) => {
    const send = async (method, params) => (await browser.connection.send(method, params)).result;
    const tree = await send('browsingContext.getTree', { 'moz:scope': 'chrome' });
    const context = tree.contexts.find((entry) => entry.url.includes('browser.xhtml')).context;
    const reply = await send('script.evaluate', { target: { context }, awaitPromise: true, expression });
    if (reply.type !== 'success') {
      throw new Error(reply.exceptionDetails.text);
    }
    return reply.result.value;
  };

  let controlHeld = false;
  // Firefox can drop a click sent while it is still scrolling, so check that the
  // page received it and send it again if not. A page that is gone received it.
  const clickElement = async (page, handle) => {
    if (!isFirefox) {
      await sendClick(page, handle);
      return;
    }
    await page.evaluate(() => {
      window.clickReceived = false;
      window.addEventListener('click', () => { window.clickReceived = true; }, { capture: true, once: true });
    });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await sendClick(page, handle);
      await sleep(250);
      if (await page.evaluate(() => window.clickReceived !== false).catch(() => true)) {
        return;
      }
    }
    throw new Error('Firefox did not deliver the click');
  };
  const sendClick = async (page, handle) => {
    await handle.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    // Wait for a real position that has stopped changing before aiming at it.
    let previous = '';
    const [x, y] = await waitFor(async () => {
      const box = await handle.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return [rect.x, rect.y, rect.width, rect.height];
      });
      const isStable = box[2] > 0 && box[3] > 0 && String(box) === previous;
      previous = String(box);
      return isStable && [box[0] + box[2] / 2, box[1] + Math.min(box[3] / 2, 20)];
    }, 'element never settled', 2500);
    if (!isFirefox) {
      await page.mouse.click(x, y);
      return;
    }
    await firefoxWindow(`(() => {
      const box = gBrowser.selectedBrowser.getBoundingClientRect();
      const x = box.x + ${x}, y = box.y + ${y}, modifiers = ${controlHeld ? 2 : 0};
      for (const type of ['mousemove', 'mousedown', 'mouseup']) {
        const clickCount = type === 'mousemove' ? 0 : 1;
        if (window.synthesizeMouseEvent) {
          window.synthesizeMouseEvent(type, x, y, { button: 0, clickCount, modifiers }, {});
        } else {
          window.windowUtils.sendMouseEvent(type, x, y, 0, clickCount, modifiers);
        }
      }
      return 1;
    })()`);
  };

  const pressKey = async (page, key) => {
    if (!isFirefox) {
      await page.keyboard.press(key);
      return;
    }
    const keyCode = { Tab: 9, Enter: 13, Escape: 27, k: 75 }[key];
    await firefoxWindow(`(() => {
      gBrowser.selectedBrowser.focus();
      const input = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
      input.beginInputTransactionForTests(window);
      const control = new KeyboardEvent('', { key: 'Control', code: 'ControlLeft', keyCode: 17 });
      const key = new KeyboardEvent('', { key: ${JSON.stringify(key)}, keyCode: ${keyCode} });
      if (${controlHeld}) input.keydown(control);
      input.keydown(key);
      input.keyup(key);
      if (${controlHeld}) input.keyup(control);
      return 1;
    })()`);
    await sleep(60);
  };

  const withControl = async (page, action) => {
    controlHeld = true;
    if (!isFirefox) {
      await page.keyboard.down('Control');
    }
    try {
      await action();
    } finally {
      controlHeld = false;
      if (!isFirefox) {
        await page.keyboard.up('Control');
      }
    }
  };

  const isReady = () => typeof state === 'object' && state.bookmarkNoticeMode === 'ok' && state.tabs.length > 0;
  const openPage = async () => {
    let page;
    if (isFirefox) {
      const before = new Set(await browser.pages());
      await firefoxWindow(`(() => {
        gBrowser.selectedTab = gBrowser.addTab('${baseUrl}/new-tab.html', {
          triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()
        });
        return 1;
      })()`);
      page = await waitFor(async () => {
        for (const candidate of await browser.pages()) {
          if (!before.has(candidate) && await candidate.evaluate(isReady).catch(() => false)) {
            return candidate;
          }
        }
        return null;
      }, 'VaporTab page did not open', PAGE_OPEN_TIMEOUT_MS);
    } else {
      page = await browser.newPage();
      await page.setViewport({ width: 1500, height: 1000 });
      await page.goto(`${baseUrl}/new-tab.html`);
      await waitFor(() => page.evaluate(isReady), 'VaporTab page did not load', PAGE_OPEN_TIMEOUT_MS);
    }
    // Firefox lays a new tab out at a tiny size until its window catches up.
    await waitFor(() => page.evaluate(() => window.innerWidth > 1000 && window.innerHeight > 500), 'tab was never sized', 15000);
    // Opening a tab redraws the tab list shortly afterwards; let that finish.
    await sleep(400);
    return page;
  };

  const reloadPage = async (page) => {
    await page.evaluate(() => {
      window.beforeReload = true;
      setTimeout(() => location.reload(), 0);
    });
    await waitForReload(page);
  };
  const waitForReload = (page) => waitFor(
    () => page.evaluate(() => !window.beforeReload && typeof state === 'object' && state.bookmarkNoticeMode === 'ok')
      .catch(() => false),
    'page did not reload'
  );

  return {
    browser, isFirefox, firefoxWindow, openPage, reloadPage, waitForReload, clickElement, pressKey, withControl,
    close: async () => {
      await browser.close();
      fs.rmSync(extensionDir, { recursive: true, force: true });
    }
  };
}

module.exports = { FIREFOX_ID, launch, sleep, startSite, unpackExtension, waitFor };
