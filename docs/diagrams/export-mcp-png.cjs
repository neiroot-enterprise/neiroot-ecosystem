const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const webRequire = createRequire(path.resolve(__dirname, '../../apps/web/package.json'));

// Both URLs are fulfilled in memory by Playwright. The viewer runs on its own origin.
const hostUrl = 'http://host.drawio.test/';
const viewerUrl = 'http://viewer.drawio.test/';
const htmlType = 'text/html; charset=utf-8';

async function exportPng(result, viewerHtml) {
  const { chromium } = webRequire('@playwright/test');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route(hostUrl, route => route.fulfill({
      contentType: htmlType, body: '<!doctype html><meta charset="utf-8"><body></body>',
    }));
    await page.route(viewerUrl, route => route.fulfill({ contentType: htmlType, body: viewerHtml }));
    await page.goto(hostUrl);
    // Pass the MCP result as structured data. Labels never go through an HTML string.
    await page.evaluate(({ result, viewerUrl }) => {
      const frame = document.createElement('iframe');
      frame.width = '1000';
      frame.height = '650';
      const origin = new URL(viewerUrl).origin;
      window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow || event.origin !== origin) return;
        const { method, id, params } = event.data;
        const send = message => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, origin);
        switch (method) {
          case 'ui/initialize':
            send({ id, result: {
              protocolVersion: params.protocolVersion,
              hostInfo: { name: 'neiroot-png-export', version: '1' },
              hostCapabilities: { downloadFile: {} }, hostContext: { theme: 'light', displayMode: 'inline' },
            } });
            break;
          case 'ui/notifications/initialized':
            send({ method: 'ui/notifications/tool-result', params: result });
            break;
          case 'ui/download-file': {
            const resource = params.contents.find(item => item.resource?.mimeType === 'image/png')?.resource;
            if (resource?.blob) window.exportedPng = resource.blob;
            send({ id, result: {} });
            break;
          }
        }
      });
      frame.src = viewerUrl;
      document.body.appendChild(frame);
    }, { result, viewerUrl });
    const viewer = page.frameLocator('iframe');
    await viewer.getByRole('button', { name: /More ways to (download|export)/ }).click();
    await viewer.getByText(/^(Download|Export as) PNG$/).click();
    await page.waitForFunction(() => Boolean(window.exportedPng), null, { timeout: 45000 });
    return Buffer.from(await page.evaluate(() => window.exportedPng), 'base64');
  } finally {
    await browser.close();
  }
}

async function main() {
  const [resultFile, viewerFile, destination] = process.argv.slice(2);
  if (!resultFile || !viewerFile || path.extname(destination || '').toLowerCase() !== '.png') {
    throw new Error('Usage: node docs/diagrams/export-mcp-png.cjs result.json viewer.html diagram.png');
  }
  const response = JSON.parse((await fs.readFile(resultFile, 'utf8')).replace(/^\uFEFF/, ''));
  const result = response.result ?? response;
  if (result.isError || !Array.isArray(result.content)) throw new Error('Expected a successful MCP tools/call result');
  const bytes = await exportPng(result, await fs.readFile(viewerFile, 'utf8'));
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    throw new Error('The draw.io viewer returned an invalid PNG');
  }
  const tmp = destination + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, bytes);
    await fs.rename(tmp, destination);
  } finally {
    await fs.rm(tmp, { force: true });
  }
  console.log(destination);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
