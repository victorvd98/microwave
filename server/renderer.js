// Headless Chrome (via playwright-core + the Chrome already installed) that runs render.html.
// One page, calls serialised. The AI code runs in a sandboxed iframe inside it, same as on stream.
import { chromium } from 'playwright-core';

export class Renderer {
  constructor(baseUrl) { this.base = baseUrl; this.chain = Promise.resolve(); }
  async start() {
    const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'];
    if (process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0) args.push('--no-sandbox');   // needed when running as root (e.g. in a container)
    // Browser lookup: CHROME_PATH → Chrome channel (macOS/Windows/Linux google-chrome) → common Linux install paths (Chrome/Chromium).
    const candidates = [];
    if (process.env.CHROME_PATH) candidates.push({ executablePath: process.env.CHROME_PATH });
    else {
      candidates.push({ channel: process.env.CHROME_CHANNEL || 'chrome' });
      for (const p of ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/local/bin/chromium']) candidates.push({ executablePath: p });
    }
    let lastErr;
    for (const c of candidates) {
      try { this.browser = await chromium.launch({ headless: true, args, ...c }); break; } catch (e) { lastErr = e; }
    }
    if (!this.browser) throw new Error('Could not start Chrome/Chromium for item previews. Install Google Chrome or Chromium, or set CHROME_PATH=/path/to/chrome. Last error: ' + String(lastErr?.message).split('\n')[0]);
    await this.open();
  }
  async open() {
    this.page = await this.browser.newPage({ viewport: { width: 800, height: 800 } });
    this.page.on('pageerror', (e) => console.warn('[render page]', e.message));
    await this.page.goto(`${this.base}/render.html`);
    await this.page.waitForFunction('window.__ready === true', null, { timeout: 30000 });
  }
  /** @returns {Promise<{ok:boolean,error?:string,png?:string,stats?:object,warnings?:string[]}>} */
  render(code) {
    const job = this.chain.then(async () => {
      try { return await Promise.race([this.page.evaluate((c) => window.renderItem(c), code), new Promise((_, rej) => setTimeout(() => rej(new Error('render timed out')), 30000))]); }
      catch (e) { try { await this.page.close(); await this.open(); } catch {} return { ok: false, error: String(e.message || e).slice(0, 300) }; }
    });
    this.chain = job.catch(() => {});
    return job;
  }
  async stop() { await this.browser?.close(); }
}
