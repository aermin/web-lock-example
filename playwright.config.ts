import { defineConfig } from '@playwright/test';

const port = 4178;
const remoteURL = process.env.DEMO_BASE_URL;
const baseURL = new URL(remoteURL || `http://127.0.0.1:${port}/`);
if (!['http:', 'https:'].includes(baseURL.protocol)) {
  throw new Error('DEMO_BASE_URL must be an HTTP or HTTPS directory URL.');
}
// Resolve relative demo links inside the deployment directory, including GitHub Pages project paths.
// 将相对链接解析在部署目录下，以兼容 GitHub Pages 的项目子路径。
if (!baseURL.pathname.endsWith('/')) baseURL.pathname += '/';

export default defineConfig({
  testDir: './e2e',
  use: {
    browserName: 'chromium',
    baseURL: baseURL.href,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
  webServer: remoteURL ? undefined : {
    command: `python3 -m http.server ${port} --bind 127.0.0.1 --directory build`,
    url: new URL('index.html', baseURL).href,
    reuseExistingServer: false,
  },
});
