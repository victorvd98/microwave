// Headless Chrome (via playwright-core + the Chrome already installed) that runs render.html.
// One page, calls serialised. The AI code runs in a sandboxed iframe inside it, same as on stream.
import { chromium } from 'playwright-core';

export class Renderer {
  constructor(baseUrl) { this.base = baseUrl; this.chain = Promise.resolve(); }
  async start() {
    this.browser = await chromium.launch({
      channel: process.env.CHROME_CHANNEL || 'chrome', headless: true,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'],
    });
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
