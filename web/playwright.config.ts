import { defineConfig } from '@playwright/test';
export default defineConfig({
  // The two builds serve different homepages. Both run the site and credits tests.
  ...process.env.VITE_HIDE_MAP === '1' ? {testMatch:/(home|site|credits)\.spec\.ts/} : {testIgnore:/home\.spec\.ts/},
  webServer: {command:'npx vite preview --port 4182', url:'http://localhost:4182'},
  use: {baseURL:'http://localhost:4182', channel:'chrome', launchOptions:{args:['--enable-unsafe-swiftshader']}}
});
