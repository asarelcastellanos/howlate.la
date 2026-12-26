import { defineConfig } from '@playwright/test';
export default defineConfig({
  webServer: {command:'npx vite preview --port 4182', url:'http://localhost:4182'},
  use: {baseURL:'http://localhost:4182', channel:'chrome', launchOptions:{args:['--enable-unsafe-swiftshader']}}
});
