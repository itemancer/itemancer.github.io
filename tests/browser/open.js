// Opens a browser for the checks. ENGINE=webkit (the engine of Safari and of iPhones) or ENGINE=firefox, else Chrome.
// The visitor counters are never loaded: a robot is not a visitor.
const playwright = require('playwright');
const engine = process.env.ENGINE || 'chromium';
const COUNTERS = ['*.cloudflareinsights.com', 'cloudflareinsights.com', '*.goatcounter.com'];
async function start() {
  if (engine === 'chromium') {
    return playwright.chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--host-resolver-rules=' + COUNTERS.map((h) => `MAP ${h} ~NOTFOUND`).join(', ')] });
  }
  const browser = await playwright[engine].launch(), make = browser.newContext.bind(browser);
  browser.newContext = async ({ permissions, ...options } = {}) => {      // these two know no clipboard permission: a stand-in keeps what was copied
    const context = await make(options);
    await context.route(/cloudflareinsights\.com|goatcounter\.com/, (r) => r.abort());
    if (permissions) await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { sessionStorage.setItem('copied', t); }, readText: async () => sessionStorage.getItem('copied') } }));
    return context;
  };
  return browser;
}
// The checks see the full page of the event, as after a click on "Full page". Only event-screen.js asks for the event screen
async function launch() {
  const browser = await start(), make = browser.newContext.bind(browser);
  browser.newContext = async ({ eventScreen, ...options } = {}) => {
    const context = await make(options);
    if (!eventScreen) await context.addInitScript(() => { try { sessionStorage.setItem('eventFull', '1'); } catch (e) { /* a page without storage */ } });
    return context;
  };
  return browser;
}
module.exports = { launch, engine };
