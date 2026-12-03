import { getConfig, launchBrowser } from '../src/browser.mjs';
import { createReporter } from '../src/reporter.mjs';
import { getCreateFormControls, getSearchInput } from '../src/selectors.mjs';
import { auditViewportLayout } from '../src/viewport.mjs';

const SMOKE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Notes Smoke Check</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 16px;
        font-family: system-ui, sans-serif;
        background: #f8fafc;
        color: #0f172a;
      }
      main {
        max-width: 960px;
        margin: 0 auto;
        display: grid;
        gap: 16px;
      }
      form, .toolbar, article {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        padding: 16px;
        display: grid;
        gap: 12px;
      }
      label { display: grid; gap: 6px; font-weight: 600; }
      input, textarea {
        width: 100%;
        min-height: 40px;
        padding: 8px 12px;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      button {
        min-width: 72px;
        min-height: 40px;
        padding: 8px 14px;
        border-radius: 6px;
        border: 1px solid #0f172a;
        background: #0f172a;
        color: #ffffff;
        cursor: pointer;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Notes Manager</h1>
      <form aria-label="Create note">
        <label>
          Title
          <input type="text" placeholder="Note title" />
        </label>
        <label>
          Content
          <textarea placeholder="Write your note..."></textarea>
        </label>
        <div class="actions">
          <button type="submit">Create Note</button>
        </div>
      </form>
      <div class="toolbar">
        <label>
          Search notes
          <input type="search" placeholder="Search notes..." />
        </label>
      </div>
      <article>
        <h2>Sample Smoke Note</h2>
        <p>Responsive layout verification body text.</p>
        <div class="actions">
          <button type="button">Edit</button>
          <button type="button">Delete</button>
        </div>
      </article>
    </main>
  </body>
</html>`;

async function main() {
  const config = getConfig();
  const reporter = createReporter({
    suite: 'launch-smoke',
    headless: config.headless,
    requestedChannel: config.channel || 'auto(chrome->msedge)',
  });

  let browser = null;
  let context = null;
  let launcher = null;

  try {
    await reporter.runTest('SMOKE-1', 'Smoke', 'Launch local browser and render content', async () => {
      const launched = await launchBrowser();
      browser = launched.browser;
      launcher = launched.launcher;

      context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await page.setContent(SMOKE_HTML, { waitUntil: 'domcontentloaded' });

      const userAgent = await page.evaluate(() => navigator.userAgent);
      if (!userAgent || !/Chrome|Edg/i.test(userAgent)) {
        throw new Error(`Unexpected browser userAgent: ${userAgent}`);
      }
      return { launcher, userAgent };
    });

    if (context) {
      const page = context.pages()[0];

      await reporter.runTest('SMOKE-2', 'Smoke', 'Desktop 1280x800 layout and geometry audit', async () => {
        const createControls = await getCreateFormControls(page);
        const searchInput = getSearchInput(page);
        const editBtn = page.getByRole('button', { name: /edit/i }).first();
        const deleteBtn = page.getByRole('button', { name: /delete/i }).first();

        return auditViewportLayout(page, {
          viewportName: 'smoke-desktop-1280x800',
          width: 1280,
          height: 800,
          requiredLocators: [
            { name: 'create.titleInput', locator: createControls.titleInput },
            { name: 'create.contentInput', locator: createControls.contentInput },
            { name: 'create.submitButton', locator: createControls.submitButton },
            { name: 'searchInput', locator: searchInput },
            { name: 'card.editButton', locator: editBtn },
            { name: 'card.deleteButton', locator: deleteBtn },
          ],
        });
      });

      await reporter.runTest('SMOKE-3', 'Smoke', 'Mobile 375x812 layout and geometry audit', async () => {
        const createControls = await getCreateFormControls(page);
        const searchInput = getSearchInput(page);
        const editBtn = page.getByRole('button', { name: /edit/i }).first();
        const deleteBtn = page.getByRole('button', { name: /delete/i }).first();

        return auditViewportLayout(page, {
          viewportName: 'smoke-mobile-375x812',
          width: 375,
          height: 812,
          requiredLocators: [
            { name: 'create.titleInput', locator: createControls.titleInput },
            { name: 'create.contentInput', locator: createControls.contentInput },
            { name: 'create.submitButton', locator: createControls.submitButton },
            { name: 'searchInput', locator: searchInput },
            { name: 'card.editButton', locator: editBtn },
            { name: 'card.deleteButton', locator: deleteBtn },
          ],
        });
      });
    }
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  reporter.finalize({ launcher });
}

main().catch((error) => {
  console.error('[FATAL] launch-smoke failed:', error);
  process.exitCode = 1;
});
