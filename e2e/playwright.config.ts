// Browser scenarios: the browser build (apps/web/dist) served on 127.0.0.1, driven headless and silent in Chromium and
// in WebKit, the engine of the Mac app's web view and of Safari. Each test starts from a fresh browser profile, so
// projects (IndexedDB) and settings (localStorage) start empty.
// Run with `just e2e` (builds the page first).
import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, ROOT, SERVER_COMMAND } from './server.ts';

/** Chromium, headless and silent: no window, no sound, and audio may start without a click. */
export const LAUNCH = {
  headless: true,
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
};

const SCREEN = { viewport: { width: 1280, height: 800 } };

/** the checks that drive the desktop app instead of a browser */
const DESKTOP = /desktop.*\.spec\.ts/;

export default defineConfig({
  testDir: '.',
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  outputDir: '../.e2e-results',
  use: {
    baseURL: BASE_URL,
    headless: true,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: DESKTOP,
      use: { ...devices['Desktop Chrome'], ...SCREEN, launchOptions: LAUNCH },
    },
    // WebKit has no switch for silence: fixtures.ts puts e2e/quiet.js in the page instead
    { name: 'webkit', testIgnore: DESKTOP, use: { ...devices['Desktop Safari'], ...SCREEN } },
    // the desktop app itself, headless (`just e2e-desktop`)
    { name: 'desktop', testMatch: DESKTOP },
  ],
  webServer: {
    command: `node ${SERVER_COMMAND.join(' ')}`,
    cwd: ROOT,
    url: BASE_URL,
    reuseExistingServer: false,
  },
});
