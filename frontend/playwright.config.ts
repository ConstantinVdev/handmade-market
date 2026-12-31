import {defineConfig, devices} from '@playwright/test';

const FRONTEND_ORIGIN = 'http://localhost:3000';
const BACKEND_ORIGIN = 'http://127.0.0.1:8000';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: {
    // The backend CORS allow-list only contains http://localhost:3000, so the browser must use that origin.
    baseURL: FRONTEND_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'chromium',
      use: {...devices['Desktop Chrome']}
    }
  ],
  webServer: [
    {
      command: '..\\backend\\.venv\\Scripts\\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000',
      cwd: '../backend',
      url: `${BACKEND_ORIGIN}/api/health`,
      reuseExistingServer: true,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe'
    },
    {
      command: 'npm run dev -- --port 3000',
      url: 'http://127.0.0.1:3000/en',
      reuseExistingServer: true,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe'
    }
  ]
});
