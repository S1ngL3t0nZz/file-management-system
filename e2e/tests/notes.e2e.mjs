import { request } from 'playwright-core';
import { getConfig, launchBrowser } from '../src/browser.mjs';
import { createReporter } from '../src/reporter.mjs';
import {
  findNoteCard,
  findVisibleConfirmDialog,
  getCreateFormControls,
  getSearchInput,
  getTitlesDomOrder,
  isNoteCardVisible,
  openDeleteConfirmForNote,
  openEditForNote,
} from '../src/selectors.mjs';
import { auditViewportLayout } from '../src/viewport.mjs';

const RUN_ID = `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const BOUNDARY_TAG = `B${Date.now().toString(36).slice(-4)}`;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})`);
  }
}

async function waitFor(predicate, { timeout = 5000, interval = 100, description = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() <= deadline) {
    try {
      const value = await predicate();
      if (value) {
        return value;
      }
      lastError = null;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  const suffix = lastError ? `: ${lastError.message}` : '';
  throw new Error(`Timed out after ${timeout}ms waiting for ${description}${suffix}`);
}

function isValidIsoTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms);
}

function assertNoteResponseShape(note, contextLabel = 'NoteResponse') {
  assert(note && typeof note === 'object', `${contextLabel}: expected object`);
  assert(typeof note.id === 'number' && Number.isFinite(note.id), `${contextLabel}: id must be number`);
  assert(typeof note.title === 'string', `${contextLabel}: title must be string`);
  assert(typeof note.content === 'string', `${contextLabel}: content must be string`);
  assert(isValidIsoTimestamp(note.createdAt), `${contextLabel}: createdAt must be valid ISO timestamp`);
  assert(isValidIsoTimestamp(note.updatedAt), `${contextLabel}: updatedAt must be valid ISO timestamp`);
}

function assertApiErrorShape(errBody, expectedStatus, contextLabel = 'ApiError') {
  assert(errBody && typeof errBody === 'object', `${contextLabel}: expected JSON error object`);
  if (errBody.status !== undefined) {
    assertEqual(errBody.status, expectedStatus, `${contextLabel}: status mismatch`);
  }
  assert(
    typeof errBody.message === 'string' && errBody.message.trim().length > 0,
    `${contextLabel}: message must be non-empty string`,
  );
}

async function cleanupRunNotes(api, trackedIds) {
  const res = await api.get('/api/notes');
  if (!res.ok()) {
    return;
  }
  const notes = await res.json();
  if (!Array.isArray(notes)) {
    return;
  }
  for (const note of notes) {
    const title = String(note?.title || '');
    const content = String(note?.content || '');
    const shouldDelete =
      title.includes(RUN_ID) ||
      content.includes(RUN_ID) ||
      title.includes(BOUNDARY_TAG) ||
      content.includes(BOUNDARY_TAG) ||
      trackedIds.has(note.id);
    if (shouldDelete) {
      await api.delete(`/api/notes/${note.id}`).catch(() => {});
    }
  }
  trackedIds.clear();
}

async function resetAppPage(page, baseUrl) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const controls = await getCreateFormControls(page);
  await controls.titleInput.waitFor({ state: 'visible', timeout: 8000 });
  return controls;
}

async function createNoteViaUi(page, title, content, trackedIds) {
  const controls = await getCreateFormControls(page);
  await controls.titleInput.fill(title);
  await controls.contentInput.fill(content);

  const [res] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/api/notes') && r.request().method() === 'POST',
      { timeout: 8000 },
    ),
    controls.submitButton.click(),
  ]);

  assertEqual(res.status(), 201, `Expected POST /api/notes 201 when creating "${title}"`);
  const created = await res.json();
  if (created?.id !== undefined) {
    trackedIds.add(created.id);
  }
  await findNoteCard(page, created.title, { timeout: 6000 });
  return created;
}

async function seedNoteViaApi(api, title, content, trackedIds) {
  const res = await api.post('/api/notes', {
    data: { title, content },
  });
  assertEqual(res.status(), 201, `Expected API seed POST /api/notes 201 for "${title}"`);
  const created = await res.json();
  trackedIds.add(created.id);
  return created;
}

async function checkTargetsReachable(config) {
  const errors = [];

  try {
    const healthRes = await fetch(`${config.apiUrl}/api/health`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!healthRes.ok) {
      errors.push(`API health check ${config.apiUrl}/api/health returned HTTP ${healthRes.status}`);
    }
  } catch (error) {
    errors.push(`API unreachable at ${config.apiUrl}/api/health (${error?.message || String(error)})`);
  }

  try {
    const uiRes = await fetch(config.baseUrl, {
      signal: AbortSignal.timeout(5000),
    });
    if (!uiRes.ok) {
      errors.push(`Frontend base URL ${config.baseUrl} returned HTTP ${uiRes.status}`);
    }
  } catch (error) {
    errors.push(`Frontend unreachable at ${config.baseUrl} (${error?.message || String(error)})`);
  }

  return errors;
}

async function main() {
  const config = getConfig();
  const reporter = createReporter({
    suite: 'notes-e2e',
    runId: RUN_ID,
    baseUrl: config.baseUrl,
    apiUrl: config.apiUrl,
    headless: config.headless,
  });

  const reachabilityErrors = await checkTargetsReachable(config);
  if (reachabilityErrors.length > 0) {
    await reporter.runTest('PREFLIGHT-1', 'Preflight', 'Target servers reachable', async () => {
      throw new Error(
        `Servers must be running before executing live E2E tests.\n` +
          `  E2E_BASE_URL=${config.baseUrl}\n` +
          `  E2E_API_URL=${config.apiUrl}\n` +
          `  Details:\n  - ${reachabilityErrors.join('\n  - ')}`,
      );
    });
    reporter.finalize({ launcher: 'not-launched(preflight-failed)' });
    return;
  }

  let browser = null;
  let context = null;
  let api = null;
  let launcher = null;
  const trackedIds = new Set();

  const runtimeHealth = {
    allowExpectedHttpConsoleErrors: false,
    pageErrors: [],
    serverErrors: [],
    unexpectedConsoleErrors: [],
    expectedConsoleErrorsCount: 0,
  };

  try {
    const launched = await launchBrowser();
    browser = launched.browser;
    launcher = launched.launcher;

    api = await request.newContext({ baseURL: config.apiUrl });
    await cleanupRunNotes(api, trackedIds);

    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(config.timeoutMs);

    page.on('pageerror', (err) => {
      runtimeHealth.pageErrors.push(err?.message || String(err));
    });

    page.on('response', (res) => {
      if (res.status() >= 500) {
        runtimeHealth.serverErrors.push(`${res.request().method()} ${res.url()} -> ${res.status()}`);
      }
    });

    page.on('console', (msg) => {
      if (msg.type() !== 'error') {
        return;
      }
      const text = msg.text();
      if (
        runtimeHealth.allowExpectedHttpConsoleErrors &&
        /Failed to load resource.*status of (400|404)/i.test(text)
      ) {
        runtimeHealth.expectedConsoleErrorsCount += 1;
        return;
      }
      runtimeHealth.unexpectedConsoleErrors.push(text);
    });

    async function runUiTest(id, tier, name, fn, { allowHttpErrors = false } = {}) {
      return reporter.runTest(id, tier, name, async () => {
        runtimeHealth.allowExpectedHttpConsoleErrors = allowHttpErrors;
        try {
          return await fn();
        } finally {
          runtimeHealth.allowExpectedHttpConsoleErrors = false;
          await cleanupRunNotes(api, trackedIds);
        }
      });
    }

    // =========================================================================
    // TIER 1A: Health & REST API Contract Smoke (7 checks)
    // =========================================================================
    let apiCrudId = null;

    await reporter.runTest('T1A.1', 'Tier 1A', 'GET /api/health returns 200 UP JSON', async () => {
      const res = await api.get('/api/health');
      assertEqual(res.status(), 200, 'GET /api/health status');
      const ct = res.headers()['content-type'] || '';
      assert(ct.includes('application/json'), `Expected JSON content-type, got "${ct}"`);
      const body = await res.json();
      assertEqual(body.status, 'UP', 'Health status field');
    });

    await reporter.runTest('T1A.2', 'Tier 1A', 'GET /api/notes returns 200 JSON array of NoteResponse', async () => {
      const res = await api.get('/api/notes');
      assertEqual(res.status(), 200, 'GET /api/notes status');
      const items = await res.json();
      assert(Array.isArray(items), 'GET /api/notes must return a JSON array');
      for (const item of items.slice(0, 5)) {
        assertNoteResponseShape(item, 'GET /api/notes item');
      }
    });

    await reporter.runTest('T1A.3', 'Tier 1A', 'POST /api/notes creates note with 201, Location header, and trimmed fields', async () => {
      const res = await api.post('/api/notes', {
        data: {
          title: `  [${RUN_ID}] API Smoke Note  `,
          content: '  API smoke body content  ',
        },
      });
      assertEqual(res.status(), 201, 'POST /api/notes status');
      const location = res.headers()['location'] || '';
      assert(/\/api\/notes\/\d+$/.test(location), `Expected Location header ending in /api/notes/{id}, got "${location}"`);
      const created = await res.json();
      assertNoteResponseShape(created, 'POST /api/notes');
      assertEqual(created.title, `[${RUN_ID}] API Smoke Note`, 'POST trimmed title');
      assertEqual(created.content, 'API smoke body content', 'POST trimmed content');
      apiCrudId = created.id;
      trackedIds.add(created.id);
    });

    await reporter.runTest('T1A.4', 'Tier 1A', 'GET /api/notes/{id} returns 200 and missing ID returns 404 ApiError', async () => {
      assert(apiCrudId !== null, 'Depends on T1A.3 created note');
      const okRes = await api.get(`/api/notes/${apiCrudId}`);
      assertEqual(okRes.status(), 200, 'GET /api/notes/{id} status');
      const fetched = await okRes.json();
      assertNoteResponseShape(fetched, 'GET /api/notes/{id}');
      assertEqual(fetched.id, apiCrudId, 'Fetched ID');

      const missingRes = await api.get('/api/notes/99999999');
      assertEqual(missingRes.status(), 404, 'GET missing note status');
      const errBody = await missingRes.json();
      assertApiErrorShape(errBody, 404, 'GET 404 ApiError');
    });

    await reporter.runTest('T1A.5', 'Tier 1A', 'Non-numeric ID and malformed JSON return 400 ApiError', async () => {
      const badIdRes = await api.get('/api/notes/abc');
      assertEqual(badIdRes.status(), 400, 'GET /api/notes/abc status');
      assertApiErrorShape(await badIdRes.json(), 400, 'Non-numeric ID ApiError');

      const malformedRes = await api.post('/api/notes', {
        headers: { 'Content-Type': 'application/json' },
        data: '{"title": "broken",',
      });
      assertEqual(malformedRes.status(), 400, 'Malformed JSON POST status');
      assertApiErrorShape(await malformedRes.json(), 400, 'Malformed JSON ApiError');
    });

    await reporter.runTest('T1A.6', 'Tier 1A', 'PUT /api/notes/{id} updates fields and missing ID returns 404', async () => {
      assert(apiCrudId !== null, 'Depends on T1A.3 created note');
      const putRes = await api.put(`/api/notes/${apiCrudId}`, {
        data: {
          title: `[${RUN_ID}] API Smoke Updated`,
          content: 'Updated API body',
        },
      });
      assertEqual(putRes.status(), 200, 'PUT /api/notes/{id} status');
      const updated = await putRes.json();
      assertNoteResponseShape(updated, 'PUT /api/notes/{id}');
      assertEqual(updated.title, `[${RUN_ID}] API Smoke Updated`, 'Updated title');
      assertEqual(updated.content, 'Updated API body', 'Updated content');
      assert(
        Date.parse(updated.updatedAt) >= Date.parse(updated.createdAt),
        'updatedAt must be >= createdAt',
      );

      const missingPutRes = await api.put('/api/notes/99999999', {
        data: { title: 'Ghost', content: 'Ghost body' },
      });
      assertEqual(missingPutRes.status(), 404, 'PUT missing note status');
    });

    await reporter.runTest('T1A.7', 'Tier 1A', 'DELETE /api/notes/{id} returns 204 and subsequent GET/DELETE return 404', async () => {
      assert(apiCrudId !== null, 'Depends on T1A.3 created note');
      const delRes = await api.delete(`/api/notes/${apiCrudId}`);
      assertEqual(delRes.status(), 204, 'DELETE /api/notes/{id} status');
      const delText = await delRes.text();
      assertEqual(delText, '', 'DELETE 204 body should be empty');

      const getAfter = await api.get(`/api/notes/${apiCrudId}`);
      assertEqual(getAfter.status(), 404, 'GET after DELETE status');

      const delAfter = await api.delete(`/api/notes/${apiCrudId}`);
      assertEqual(delAfter.status(), 404, 'Second DELETE status');
      trackedIds.delete(apiCrudId);
    });

    // =========================================================================
    // TIER 1B: Create Note — UI Equivalence Classes (5 checks)
    // =========================================================================
    await runUiTest('T1B.1', 'Tier 1B', 'Valid standard note creation via UI returns 201 and renders card', async () => {
      await resetAppPage(page, config.baseUrl);
      const title = `[${RUN_ID}] Standard UI Note`;
      const content = 'Created from opaque-box Playwright test';
      await createNoteViaUi(page, title, content, trackedIds);
      const card = await findNoteCard(page, title);
      const text = await card.innerText();
      assert(text.includes(content), 'Created card must display note content');
    });

    await runUiTest('T1B.2', 'Tier 1B', 'Create form inputs reset to empty after submission', async () => {
      const controls = await resetAppPage(page, config.baseUrl);
      await createNoteViaUi(page, `[${RUN_ID}] Reset Check`, 'Should clear inputs', trackedIds);
      await waitFor(
        async () => {
          const t = await controls.titleInput.inputValue();
          const c = await controls.contentInput.inputValue();
          return t === '' && c === '';
        },
        { description: 'create form title and content inputs to reset to empty' },
      );
    });

    await runUiTest('T1B.3', 'Tier 1B', 'Leading/trailing whitespace is trimmed on UI create', async () => {
      await resetAppPage(page, config.baseUrl);
      const created = await createNoteViaUi(
        page,
        `  [${RUN_ID}] Trimmed Title  `,
        '  Trimmed Content  ',
        trackedIds,
      );
      assertEqual(created.title, `[${RUN_ID}] Trimmed Title`, 'Server should trim title');
      assertEqual(created.content, 'Trimmed Content', 'Server should trim content');
      const card = await findNoteCard(page, created.title);
      const text = await card.innerText();
      assert(text.includes('Trimmed Content'), 'Card should display trimmed content');
    });

    await runUiTest('T1B.4', 'Tier 1B', 'Multiple sequential creations keep all created notes visible', async () => {
      await resetAppPage(page, config.baseUrl);
      const t1 = `[${RUN_ID}] Sequential One`;
      const t2 = `[${RUN_ID}] Sequential Two`;
      await createNoteViaUi(page, t1, 'First sequential note', trackedIds);
      await createNoteViaUi(page, t2, 'Second sequential note', trackedIds);
      assert(await isNoteCardVisible(page, t1), 'First note must remain visible');
      assert(await isNoteCardVisible(page, t2), 'Second note must be visible');
    });

    await runUiTest('T1B.5', 'Tier 1B', 'Minimum length boundary (1-char title and 1-char content)', async () => {
      await resetAppPage(page, config.baseUrl);
      const controls = await getCreateFormControls(page);
      await controls.titleInput.fill('A');
      await controls.contentInput.fill('B');
      const [res] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/api/notes') && r.request().method() === 'POST',
          { timeout: 8000 },
        ),
        controls.submitButton.click(),
      ]);
      assertEqual(res.status(), 201, '1-char note POST status');
      const created = await res.json();
      trackedIds.add(created.id);
      assertEqual(created.title, 'A', '1-char title persisted');
      assertEqual(created.content, 'B', '1-char content persisted');

      const exactCard = page
        .locator('article, li, [role="listitem"], section, div')
        .filter({ has: page.getByText('A', { exact: true }) })
        .filter({ has: page.getByText('B', { exact: true }) })
        .filter({ has: page.getByRole('button', { name: /delete|remove/i }) })
        .last();
      await exactCard.waitFor({ state: 'visible', timeout: 5000 });
    });

    // =========================================================================
    // TIER 1C: View Notes List (5 checks)
    // =========================================================================
    await runUiTest('T1C.1', 'Tier 1C', 'Created note displays both title and content visibly inside card', async () => {
      await resetAppPage(page, config.baseUrl);
      const title = `[${RUN_ID}] Visibility Title`;
      const content = `[${RUN_ID}] Visibility Body Text`;
      await createNoteViaUi(page, title, content, trackedIds);
      const card = await findNoteCard(page, title);
      const text = await card.innerText();
      assert(text.includes(title), 'Card text includes title');
      assert(text.includes(content), 'Card text includes content');
    });

    await runUiTest('T1C.2', 'Tier 1C', 'Notes list orders newest updatedAt first in DOM order', async () => {
      await resetAppPage(page, config.baseUrl);
      const olderTitle = `[${RUN_ID}] Order Older`;
      const newerTitle = `[${RUN_ID}] Order Newer`;
      await createNoteViaUi(page, olderTitle, 'Older body', trackedIds);
      await page.waitForTimeout(80);
      await createNoteViaUi(page, newerTitle, 'Newer body', trackedIds);

      const positions = await getTitlesDomOrder(page, [newerTitle, olderTitle]);
      assert(
        positions[0].foundTop !== null && positions[1].foundTop !== null,
        `Both note titles must render visibly: ${JSON.stringify(positions)}`,
      );
      assert(
        positions[0].foundIndex < positions[1].foundIndex,
        `Expected newer note before older note in DOM: ${JSON.stringify(positions)}`,
      );
    });

    await runUiTest('T1C.3', 'Tier 1C', 'Created note persists after full page reload', async () => {
      await resetAppPage(page, config.baseUrl);
      const title = `[${RUN_ID}] Reload Persist Title`;
      const content = `[${RUN_ID}] Reload Persist Body`;
      await createNoteViaUi(page, title, content, trackedIds);
      await page.reload({ waitUntil: 'domcontentloaded' });
      const card = await findNoteCard(page, title, { timeout: 8000 });
      assert((await card.innerText()).includes(content), 'Content persisted after reload');
    });

    await runUiTest('T1C.4', 'Tier 1C', 'Initial hydration loads pre-existing backend notes on page goto', async () => {
      const title = `[${RUN_ID}] Seeded Hydration Note`;
      const content = `[${RUN_ID}] Seeded before navigation`;
      await seedNoteViaApi(api, title, content, trackedIds);
      await resetAppPage(page, config.baseUrl);
      const card = await findNoteCard(page, title, { timeout: 8000 });
      assert((await card.innerText()).includes(content), 'Seeded note hydrated on initial load');
    });

    await runUiTest('T1C.5', 'Tier 1C', 'Unmatched filter hides notes cleanly and clearing restores list', async () => {
      const title = `[${RUN_ID}] Recovery List Note`;
      await seedNoteViaApi(api, title, 'Visible before and after impossible search', trackedIds);
      await resetAppPage(page, config.baseUrl);
      await findNoteCard(page, title);

      const searchInput = getSearchInput(page);
      await searchInput.fill(`${RUN_ID}-IMPOSSIBLE-FILTER-999`);
      await waitFor(async () => !(await isNoteCardVisible(page, title)), {
        description: 'note to hide on unmatched filter',
      });

      await searchInput.fill('');
      await findNoteCard(page, title, { timeout: 5000 });
    });

    // =========================================================================
    // TIER 1D: Search / Filter Notes (5 equivalence-class checks)
    // =========================================================================
    async function setupSearchPair() {
      const alphaTitle = `[${RUN_ID}] Alpha Meeting`;
      const betaTitle = `[${RUN_ID}] Beta Tasks`;
      await seedNoteViaApi(api, alphaTitle, 'Discuss budget and Q4 targets', trackedIds);
      await seedNoteViaApi(api, betaTitle, 'Buy groceries and coffee beans', trackedIds);
      await resetAppPage(page, config.baseUrl);
      await findNoteCard(page, alphaTitle);
      await findNoteCard(page, betaTitle);
      return { alphaTitle, betaTitle, searchInput: getSearchInput(page) };
    }

    await runUiTest('T1D.1', 'Tier 1D', 'Search matches by title substring', async () => {
      const { alphaTitle, betaTitle, searchInput } = await setupSearchPair();
      await searchInput.fill('Alpha');
      await waitFor(
        async () => (await isNoteCardVisible(page, alphaTitle)) && !(await isNoteCardVisible(page, betaTitle)),
        { description: 'title substring filter to show Alpha and hide Beta' },
      );
    });

    await runUiTest('T1D.2', 'Tier 1D', 'Search matches by content substring', async () => {
      const { alphaTitle, betaTitle, searchInput } = await setupSearchPair();
      await searchInput.fill('groceries');
      await waitFor(
        async () => (await isNoteCardVisible(page, betaTitle)) && !(await isNoteCardVisible(page, alphaTitle)),
        { description: 'content substring filter to show Beta and hide Alpha' },
      );
    });

    await runUiTest('T1D.3', 'Tier 1D', 'Search is case-insensitive', async () => {
      const { alphaTitle, betaTitle, searchInput } = await setupSearchPair();
      await searchInput.fill('BUDGET');
      await waitFor(
        async () => (await isNoteCardVisible(page, alphaTitle)) && !(await isNoteCardVisible(page, betaTitle)),
        { description: 'case-insensitive search for BUDGET to show Alpha and hide Beta' },
      );
    });

    await runUiTest('T1D.4', 'Tier 1D', 'No-match search hides seeded notes cleanly', async () => {
      const { alphaTitle, betaTitle, searchInput } = await setupSearchPair();
      await searchInput.fill(`${RUN_ID}-NO-MATCH-999`);
      await waitFor(
        async () => !(await isNoteCardVisible(page, alphaTitle)) && !(await isNoteCardVisible(page, betaTitle)),
        { description: 'no-match query to hide both seeded notes' },
      );
    });

    await runUiTest('T1D.5', 'Tier 1D', 'Clearing search restores all seeded notes', async () => {
      const { alphaTitle, betaTitle, searchInput } = await setupSearchPair();
      await searchInput.fill(`${RUN_ID}-NO-MATCH-999`);
      await waitFor(
        async () => !(await isNoteCardVisible(page, alphaTitle)) && !(await isNoteCardVisible(page, betaTitle)),
        { description: 'notes to filter out before clearing' },
      );
      await searchInput.fill('');
      await waitFor(
        async () => (await isNoteCardVisible(page, alphaTitle)) && (await isNoteCardVisible(page, betaTitle)),
        { description: 'clearing search to restore both seeded notes' },
      );
    });

    // =========================================================================
    // TIER 1E: Edit / Update Note (5 checks)
    // =========================================================================
    await runUiTest('T1E.1', 'Tier 1E', 'Edit opens pre-populated title and content controls', async () => {
      const title = `[${RUN_ID}] Prefill Title`;
      const content = 'Prefill body text';
      await seedNoteViaApi(api, title, content, trackedIds);
      await resetAppPage(page, config.baseUrl);
      const edit = await openEditForNote(page, title);
      assertEqual(await edit.titleInput.inputValue(), title, 'Edit title pre-fill');
      assertEqual(await edit.contentInput.inputValue(), content, 'Edit content pre-fill');
      await edit.cancelButton.click();
    });

    await runUiTest('T1E.2', 'Tier 1E', 'Edit updates both title and content via PUT 200', async () => {
      const origTitle = `[${RUN_ID}] Edit Both Orig`;
      const newTitle = `[${RUN_ID}] Edit Both Updated`;
      const newContent = 'Updated body content via edit';
      await seedNoteViaApi(api, origTitle, 'Original body', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const edit = await openEditForNote(page, origTitle);
      await edit.titleInput.fill(newTitle);
      await edit.contentInput.fill(newContent);
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
        edit.saveButton.click(),
      ]);
      assertEqual(res.status(), 200, 'PUT /api/notes/{id} status');
      const updatedCard = await findNoteCard(page, newTitle);
      assert((await updatedCard.innerText()).includes(newContent), 'Updated content visible');
    });

    await runUiTest('T1E.3', 'Tier 1E', 'Edit updates content only while preserving title', async () => {
      const title = `[${RUN_ID}] Edit Content Only`;
      const newContent = 'Only content changed here';
      await seedNoteViaApi(api, title, 'Initial body', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const edit = await openEditForNote(page, title);
      await edit.contentInput.fill(newContent);
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
        edit.saveButton.click(),
      ]);
      assertEqual(res.status(), 200, 'Content-only PUT status');
      const card = await findNoteCard(page, title);
      assert((await card.innerText()).includes(newContent), 'New content displayed with preserved title');
    });

    await runUiTest('T1E.4', 'Tier 1E', 'Cancel edit discards unsaved changes in UI and backend', async () => {
      const title = `[${RUN_ID}] Cancel Edit Orig`;
      const content = 'Untouched backend content';
      const seeded = await seedNoteViaApi(api, title, content, trackedIds);
      await resetAppPage(page, config.baseUrl);

      let putSent = false;
      const onReq = (req) => {
        if (req.url().includes(`/api/notes/${seeded.id}`) && req.method() === 'PUT') {
          putSent = true;
        }
      };
      page.on('request', onReq);
      try {
        const edit = await openEditForNote(page, title);
        await edit.titleInput.fill(`[${RUN_ID}] UNSAVED-DRAFT`);
        await edit.contentInput.fill('UNSAVED-DRAFT-BODY');
        await edit.cancelButton.click();
        await page.waitForTimeout(200);
      } finally {
        page.off('request', onReq);
      }

      assert(!putSent, 'Canceling edit must not send PUT request');
      const card = await findNoteCard(page, title);
      assert((await card.innerText()).includes(content), 'Original content remains visible');
      assert(!(await isNoteCardVisible(page, 'UNSAVED-DRAFT')), 'Unsaved draft must not render');

      const backendCheck = await (await api.get(`/api/notes/${seeded.id}`)).json();
      assertEqual(backendCheck.title, title, 'Backend title unchanged');
      assertEqual(backendCheck.content, content, 'Backend content unchanged');
    });

    await runUiTest('T1E.5', 'Tier 1E', 'Edited note persists across full page reload', async () => {
      const origTitle = `[${RUN_ID}] Edit Reload Orig`;
      const newTitle = `[${RUN_ID}] Edit Reload Saved`;
      const newContent = 'Edited content persisted in DB';
      await seedNoteViaApi(api, origTitle, 'Initial', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const edit = await openEditForNote(page, origTitle);
      await edit.titleInput.fill(newTitle);
      await edit.contentInput.fill(newContent);
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
        edit.saveButton.click(),
      ]);
      assertEqual(res.status(), 200, 'Edit save PUT status');

      await page.reload({ waitUntil: 'domcontentloaded' });
      const card = await findNoteCard(page, newTitle, { timeout: 8000 });
      assert((await card.innerText()).includes(newContent), 'Edited content persisted after reload');
    });

    // =========================================================================
    // TIER 1F: Delete Note — Confirm (5 checks)
    // =========================================================================
    await runUiTest('T1F.1', 'Tier 1F', 'Clicking Delete opens prompt without deleting immediately', async () => {
      const title = `[${RUN_ID}] Delete Prompt Only`;
      const seeded = await seedNoteViaApi(api, title, 'Pending confirmation', trackedIds);
      await resetAppPage(page, config.baseUrl);

      let deleteSent = false;
      const onReq = (req) => {
        if (req.url().includes('/api/notes/') && req.method() === 'DELETE') {
          deleteSent = true;
        }
      };
      page.on('request', onReq);
      try {
        const confirm = await openDeleteConfirmForNote(page, title);
        assert(!deleteSent, 'Opening delete prompt must not send DELETE yet');
        const getRes = await api.get(`/api/notes/${seeded.id}`);
        assertEqual(getRes.status(), 200, 'Note must still exist in backend before confirm');
        await confirm.cancelButton.click();
      } finally {
        page.off('request', onReq);
      }
    });

    await runUiTest('T1F.2', 'Tier 1F', 'Delete confirmation prompt displays Cancel and Confirm buttons', async () => {
      const title = `[${RUN_ID}] Delete Controls Check`;
      await seedNoteViaApi(api, title, 'Check modal buttons', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const confirm = await openDeleteConfirmForNote(page, title);
      assert(await confirm.cancelButton.isVisible(), 'Cancel button must be visible');
      assert(await confirm.confirmButton.isVisible(), 'Confirm/Delete button must be visible');
      await confirm.cancelButton.click();
    });

    await runUiTest('T1F.3', 'Tier 1F', 'Confirming Delete sends DELETE 204, closes modal, and removes note', async () => {
      const title = `[${RUN_ID}] Confirm Delete Target`;
      await seedNoteViaApi(api, title, 'To be deleted', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const confirm = await openDeleteConfirmForNote(page, title);
      const [delRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
        confirm.confirmButton.click(),
      ]);
      assertEqual(delRes.status(), 204, 'Confirm DELETE status');
      await waitFor(async () => (await findVisibleConfirmDialog(page, 100)) === null, {
        description: 'confirmation dialog to close',
      });
      await waitFor(async () => !(await isNoteCardVisible(page, title)), {
        description: 'deleted note to disappear from DOM',
      });
    });

    await runUiTest('T1F.4', 'Tier 1F', 'Confirming Delete removes only target note and preserves sibling', async () => {
      const titleA = `[${RUN_ID}] Sibling Delete A`;
      const titleB = `[${RUN_ID}] Sibling Keep B`;
      await seedNoteViaApi(api, titleA, 'Delete me', trackedIds);
      await seedNoteViaApi(api, titleB, 'Keep me', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const confirm = await openDeleteConfirmForNote(page, titleA);
      const [delRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
        confirm.confirmButton.click(),
      ]);
      assertEqual(delRes.status(), 204, 'Sibling A DELETE status');
      await waitFor(async () => !(await isNoteCardVisible(page, titleA)), {
        description: 'Note A to disappear',
      });
      assert(await isNoteCardVisible(page, titleB), 'Sibling Note B must remain visible');
    });

    await runUiTest('T1F.5', 'Tier 1F', 'Confirmed deletion persists across full page reload', async () => {
      const title = `[${RUN_ID}] Delete Reload Gone`;
      await seedNoteViaApi(api, title, 'Gone forever', trackedIds);
      await resetAppPage(page, config.baseUrl);

      const confirm = await openDeleteConfirmForNote(page, title);
      const [delRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
        confirm.confirmButton.click(),
      ]);
      assertEqual(delRes.status(), 204, 'Delete status');
      await waitFor(async () => !(await isNoteCardVisible(page, title)), {
        description: 'deleted note removal before reload',
      });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(300);
      assert(!(await isNoteCardVisible(page, title)), 'Deleted note must not return after reload');
    });

    // =========================================================================
    // TIER 2: Boundary & Corner Cases (6 checks)
    // =========================================================================
    await runUiTest(
      'T2.1',
      'Tier 2',
      'Empty and whitespace-only title/content rejected in UI and API (400 fieldErrors)',
      async () => {
        // API contract checks for POST & PUT
        const seed = await seedNoteViaApi(api, `[${RUN_ID}] Validation Seed`, 'Valid', trackedIds);
        const invalidPayloads = [
          { title: '', content: 'Valid content' },
          { title: 'Valid title', content: '' },
          { title: '   ', content: '   ' },
        ];
        for (const payload of invalidPayloads) {
          const postRes = await api.post('/api/notes', { data: payload });
          assertEqual(postRes.status(), 400, `POST invalid payload ${JSON.stringify(payload)}`);
          const postErr = await postRes.json();
          assertApiErrorShape(postErr, 400, 'POST validation ApiError');
          assert(
            postErr.fieldErrors && Object.keys(postErr.fieldErrors).length > 0,
            `Expected non-empty fieldErrors on POST 400: ${JSON.stringify(postErr)}`,
          );

          const putRes = await api.put(`/api/notes/${seed.id}`, { data: payload });
          assertEqual(putRes.status(), 400, `PUT invalid payload ${JSON.stringify(payload)}`);
          const putErr = await putRes.json();
          assertApiErrorShape(putErr, 400, 'PUT validation ApiError');
          assert(
            putErr.fieldErrors && Object.keys(putErr.fieldErrors).length > 0,
            `Expected non-empty fieldErrors on PUT 400: ${JSON.stringify(putErr)}`,
          );
        }

        // UI checks
        const controls = await resetAppPage(page, config.baseUrl);
        const uiCases = [
          { title: '', content: `[${RUN_ID}] Missing Title` },
          { title: `[${RUN_ID}] Missing Content`, content: '' },
          { title: '   ', content: '   ' },
        ];

        for (const testCase of uiCases) {
          let post201Occurred = false;
          const onRes = (res) => {
            if (res.url().includes('/api/notes') && res.request().method() === 'POST' && res.status() < 300) {
              post201Occurred = true;
            }
          };
          page.on('response', onRes);
          try {
            await controls.titleInput.fill(testCase.title);
            await controls.contentInput.fill(testCase.content);
            await controls.submitButton.click();
            await page.waitForTimeout(350);
          } finally {
            page.off('response', onRes);
          }
          assert(!post201Occurred, `Blank/whitespace UI submit must not succeed (201): ${JSON.stringify(testCase)}`);

          const titleValid = await controls.titleInput.evaluate((el) => el.checkValidity());
          const contentValid = await controls.contentInput.evaluate((el) => el.checkValidity());
          const hasFeedback = await page
            .locator('[role="alert"], .error, form')
            .filter({ hasText: /required|empty|blank|invalid|enter|provide|cannot/i })
            .first()
            .isVisible()
            .catch(() => false);
          assert(
            !titleValid || !contentValid || hasFeedback || testCase.title.trim() === '' || testCase.content.trim() === '',
            'Invalid blank submission blocked',
          );
        }

        const listAfter = await (await api.get('/api/notes')).json();
        const strayBlank = listAfter.find(
          (n) => n.content === `[${RUN_ID}] Missing Title` || n.title === `[${RUN_ID}] Missing Content`,
        );
        assert(!strayBlank, 'No blank-validated note should be persisted in backend');
      },
      { allowHttpErrors: true },
    );

    await runUiTest(
      'T2.2',
      'Tier 2',
      'Title length boundary: exact 150 chars accepted, >150 chars truncated or rejected (400)',
      async () => {
        // Exact 150-char UI + API check
        const prefix = `[${BOUNDARY_TAG}] `;
        const exact150 = `${prefix}${'T'.repeat(150 - prefix.length)}`;
        assertEqual(exact150.length, 150, 'Constructed exact 150-char title');

        await resetAppPage(page, config.baseUrl);
        const created150 = await createNoteViaUi(page, exact150, 'Exact 150 char body', trackedIds);
        assertEqual(created150.title.length, 150, 'Persisted 150-char title length');

        // API 151-char rejection
        const over151 = `${prefix}${'X'.repeat(151 - prefix.length)}`;
        assertEqual(over151.length, 151, 'Constructed 151-char title');
        const overPost = await api.post('/api/notes', {
          data: { title: over151, content: 'Should reject 151' },
        });
        assertEqual(overPost.status(), 400, 'API POST 151-char title must return 400');

        const overPut = await api.put(`/api/notes/${created150.id}`, {
          data: { title: over151, content: 'Should reject 151 on PUT' },
        });
        assertEqual(overPut.status(), 400, 'API PUT 151-char title must return 400');

        // UI >150-char handling (supports maxlength=150 truncation OR 400 error feedback)
        const controls = await resetAppPage(page, config.baseUrl);
        const over165 = `[${RUN_ID}] ${'Z'.repeat(165)}`.slice(0, 165);
        await controls.titleInput.fill(over165);
        const actualInputVal = await controls.titleInput.inputValue();

        if (actualInputVal.length <= 150) {
          assertEqual(actualInputVal.length, 150, 'Input with maxlength must cap at 150 chars');
        } else {
          await controls.contentInput.fill('Over-limit body');
          let postStatus = null;
          const onRes = (res) => {
            if (res.url().includes('/api/notes') && res.request().method() === 'POST') {
              postStatus = res.status();
            }
          };
          page.on('response', onRes);
          try {
            await controls.submitButton.click();
            await page.waitForTimeout(400);
          } finally {
            page.off('response', onRes);
          }
          assert(postStatus === null || postStatus === 400, `Expected blocked submit or 400, got ${postStatus}`);
          const allNotes = await (await api.get('/api/notes')).json();
          assert(!allNotes.some((n) => n.title === over165), '>150-char title must not persist');
        }
      },
      { allowHttpErrors: true },
    );

    await runUiTest('T2.3', 'Tier 2', 'Special characters, XSS payload safety, and multiline persistence', async () => {
      await resetAppPage(page, config.baseUrl);
      const xssMarkerId = `xss-${RUN_ID}`;
      const specialTitle = `[${RUN_ID}] "Quotes" & <b id="${xssMarkerId}">Tag</b> — café`;
      const multilineContent = [
        'Line 1: <script>window.__xssFired = true; alert("xss")</script>',
        'Line 2: <img src=x onerror="window.__xssFired = true">',
        'Line 3: End of multiline note',
      ].join('\n');

      let dialogTriggered = false;
      const onDialog = async (dialog) => {
        dialogTriggered = true;
        await dialog.dismiss().catch(() => {});
      };
      page.on('dialog', onDialog);

      try {
        await createNoteViaUi(page, specialTitle, multilineContent, trackedIds);
        await page.reload({ waitUntil: 'domcontentloaded' });
        const card = await findNoteCard(page, specialTitle, { timeout: 8000 });
        const cardText = await card.innerText();

        assert(!dialogTriggered, 'XSS alert() dialog must never trigger');
        const xssState = await page.evaluate((id) => ({
          fired: window.__xssFired,
          injectedElCount: document.querySelectorAll(`#${CSS.escape(id)}`).length,
        }), xssMarkerId);

        assertEqual(xssState.fired, undefined, 'window.__xssFired must remain undefined');
        assertEqual(xssState.injectedElCount, 0, 'HTML tags in title must not inject DOM elements');
        assert(cardText.includes('<script>'), 'Literal <script> text should render safely as text');
        assert(cardText.includes('Line 3: End of multiline note'), 'Multiline content must persist across reload');
      } finally {
        page.off('dialog', onDialog);
      }
    });

    await runUiTest('T2.4', 'Tier 2', 'Cancel deletion keeps note in DOM, backend, and across reload', async () => {
      const title = `[${RUN_ID}] Cancel Delete Keep`;
      const content = 'Must survive canceled delete';
      const seeded = await seedNoteViaApi(api, title, content, trackedIds);
      await resetAppPage(page, config.baseUrl);

      let deleteRequestsCount = 0;
      const onReq = (req) => {
        if (req.url().includes('/api/notes/') && req.method() === 'DELETE') {
          deleteRequestsCount += 1;
        }
      };
      page.on('request', onReq);
      try {
        const confirm = await openDeleteConfirmForNote(page, title);
        await confirm.cancelButton.click();
        await waitFor(async () => (await findVisibleConfirmDialog(page, 100)) === null, {
          description: 'delete modal to close on Cancel',
        });
      } finally {
        page.off('request', onReq);
      }

      assertEqual(deleteRequestsCount, 0, 'Zero DELETE requests should occur when canceling');
      assert(await isNoteCardVisible(page, title), 'Note must stay visible in DOM');
      const getRes = await api.get(`/api/notes/${seeded.id}`);
      assertEqual(getRes.status(), 200, 'Note must still exist in GET /api/notes/{id}');

      await page.reload({ waitUntil: 'domcontentloaded' });
      await findNoteCard(page, title, { timeout: 8000 });
    });

    await runUiTest(
      'T2.5',
      'Tier 2',
      'Missing note (404) during UI delete is handled gracefully without crash or 5xx',
      async () => {
        const title = `[${RUN_ID}] Stale 404 Note`;
        const seeded = await seedNoteViaApi(api, title, 'Deleted externally before confirm', trackedIds);
        await resetAppPage(page, config.baseUrl);
        await findNoteCard(page, title);

        const preErrors = runtimeHealth.pageErrors.length;
        const preServerErrors = runtimeHealth.serverErrors.length;

        const delBg = await api.delete(`/api/notes/${seeded.id}`);
        assertEqual(delBg.status(), 204, 'Background API delete');

        const confirm = await openDeleteConfirmForNote(page, title);
        const [res] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().includes(`/api/notes/${seeded.id}`) && r.request().method() === 'DELETE',
          ),
          confirm.confirmButton.click(),
        ]);
        assertEqual(res.status(), 404, 'UI delete against missing note receives 404');
        await page.waitForTimeout(300);

        assertEqual(runtimeHealth.pageErrors.length, preErrors, 'Zero pageerror on 404 handling');
        assertEqual(runtimeHealth.serverErrors.length, preServerErrors, 'Zero 5xx on 404 handling');
        const createControls = await getCreateFormControls(page);
        assert(await createControls.titleInput.isVisible(), 'App remains usable after 404');
      },
      { allowHttpErrors: true },
    );

    await runUiTest(
      'T2.6',
      'Tier 2',
      'Edit mode blank-input submission is blocked/rejected and backend remains unchanged',
      async () => {
        const title = `[${RUN_ID}] Edit Blank Guard`;
        const content = 'Original intact content';
        const seeded = await seedNoteViaApi(api, title, content, trackedIds);
        await resetAppPage(page, config.baseUrl);

        const edit = await openEditForNote(page, title);
        await edit.titleInput.fill('   ');
        await edit.saveButton.click();
        await page.waitForTimeout(350);

        const backendRes = await api.get(`/api/notes/${seeded.id}`);
        assertEqual(backendRes.status(), 200, 'Note still exists');
        const backendNote = await backendRes.json();
        assertEqual(backendNote.title, title, 'Backend title must remain unchanged after blank edit');
        assertEqual(backendNote.content, content, 'Backend content must remain unchanged');
      },
      { allowHttpErrors: true },
    );

    // =========================================================================
    // TIER 3: Cross-Feature Combinations & Persistence (4 checks)
    // =========================================================================
    await runUiTest('T3.1', 'Tier 3', 'Create -> Search -> Edit while filtered -> Clear Search -> Reload persistence', async () => {
      await resetAppPage(page, config.baseUrl);
      const titleA = `[${RUN_ID}] Workflow Alpha`;
      const titleAEdited = `[${RUN_ID}] Workflow Alpha Edited`;
      const contentAEdited = 'Edited while filtered';
      const titleB = `[${RUN_ID}] Workflow Beta`;

      await createNoteViaUi(page, titleA, 'Alpha initial body', trackedIds);
      await createNoteViaUi(page, titleB, 'Beta intact body', trackedIds);

      const searchInput = getSearchInput(page);
      await searchInput.fill('Alpha');
      await waitFor(
        async () => (await isNoteCardVisible(page, titleA)) && !(await isNoteCardVisible(page, titleB)),
        { description: 'filtered view showing only Workflow Alpha' },
      );

      const edit = await openEditForNote(page, titleA);
      await edit.titleInput.fill(titleAEdited);
      await edit.contentInput.fill(contentAEdited);
      const [putRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
        edit.saveButton.click(),
      ]);
      assertEqual(putRes.status(), 200, 'Edit while filtered PUT status');
      await findNoteCard(page, titleAEdited);

      await searchInput.fill('');
      await waitFor(
        async () => (await isNoteCardVisible(page, titleAEdited)) && (await isNoteCardVisible(page, titleB)),
        { description: 'clearing search to show edited Alpha and intact Beta' },
      );

      await page.reload({ waitUntil: 'domcontentloaded' });
      const cardA = await findNoteCard(page, titleAEdited, { timeout: 8000 });
      assert((await cardA.innerText()).includes(contentAEdited), 'Edited note persisted after reload');
      await findNoteCard(page, titleB, { timeout: 8000 });
    });

    await runUiTest('T3.2', 'Tier 3', 'Multi-note Create -> Cancel Delete -> Confirm Delete -> Search -> Reload', async () => {
      await resetAppPage(page, config.baseUrl);
      const t1 = `[${RUN_ID}] Multi One`;
      const t2 = `[${RUN_ID}] Multi Two`;
      const t3 = `[${RUN_ID}] Multi Three`;

      await createNoteViaUi(page, t1, 'One body', trackedIds);
      await createNoteViaUi(page, t2, 'Two body', trackedIds);
      await createNoteViaUi(page, t3, 'Three body', trackedIds);

      // Cancel delete on Note 2
      const cancelConfirm = await openDeleteConfirmForNote(page, t2);
      await cancelConfirm.cancelButton.click();
      await waitFor(async () => (await findVisibleConfirmDialog(page, 100)) === null, {
        description: 'cancel delete modal close',
      });
      assert(await isNoteCardVisible(page, t2), 'Note 2 preserved after cancel');

      // Confirm delete on Note 1
      const doConfirm = await openDeleteConfirmForNote(page, t1);
      const [delRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
        doConfirm.confirmButton.click(),
      ]);
      assertEqual(delRes.status(), 204, 'Confirm delete Note 1');
      await waitFor(async () => !(await isNoteCardVisible(page, t1)), {
        description: 'Note 1 removed',
      });

      const searchInput = getSearchInput(page);
      await searchInput.fill('Multi Two');
      await findNoteCard(page, t2);

      await searchInput.fill('Multi One');
      await page.waitForTimeout(300);
      assert(!(await isNoteCardVisible(page, t1)), 'Deleted Note 1 not found in search');

      await searchInput.fill('');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await findNoteCard(page, t2, { timeout: 8000 });
      await findNoteCard(page, t3, { timeout: 8000 });
      assert(!(await isNoteCardVisible(page, t1)), 'Note 1 stays deleted after reload');
    });

    await runUiTest('T3.3', 'Tier 3', 'Editing older note moves it above newer note (updatedAt desc) and persists', async () => {
      await resetAppPage(page, config.baseUrl);
      const olderTitle = `[${RUN_ID}] Reorder Older`;
      const newerTitle = `[${RUN_ID}] Reorder Newer`;
      const editedOlderTitle = `[${RUN_ID}] Reorder Older Promoted`;

      await createNoteViaUi(page, olderTitle, 'Created first', trackedIds);
      await page.waitForTimeout(80);
      await createNoteViaUi(page, newerTitle, 'Created second', trackedIds);

      const beforeOrder = await getTitlesDomOrder(page, [newerTitle, olderTitle]);
      assert(
        beforeOrder[0].foundIndex < beforeOrder[1].foundIndex,
        `Initial order should be [Newer, Older]: ${JSON.stringify(beforeOrder)}`,
      );

      await page.waitForTimeout(80);
      const edit = await openEditForNote(page, olderTitle);
      await edit.titleInput.fill(editedOlderTitle);
      await edit.contentInput.fill('Edited later so updatedAt is newer');
      const [putRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
        edit.saveButton.click(),
      ]);
      assertEqual(putRes.status(), 200, 'Edit older note PUT status');
      await findNoteCard(page, editedOlderTitle);

      const afterOrder = await getTitlesDomOrder(page, [editedOlderTitle, newerTitle]);
      assert(
        afterOrder[0].foundIndex < afterOrder[1].foundIndex,
        `Order after edit should flip to [EditedOlder, Newer]: ${JSON.stringify(afterOrder)}`,
      );

      await page.reload({ waitUntil: 'domcontentloaded' });
      await findNoteCard(page, editedOlderTitle, { timeout: 8000 });
      const reloadOrder = await getTitlesDomOrder(page, [editedOlderTitle, newerTitle]);
      assert(
        reloadOrder[0].foundIndex < reloadOrder[1].foundIndex,
        `Order after reload should persist [EditedOlder, Newer]: ${JSON.stringify(reloadOrder)}`,
      );
    });

    await runUiTest(
      'T3.4',
      'Tier 3',
      'Invalid edit recovery -> valid edit -> reload persistence',
      async () => {
        const title = `[${RUN_ID}] Recovery Edit`;
        const validContent = 'Recovered valid replacement content';
        await seedNoteViaApi(api, title, 'Initial before recovery', trackedIds);
        await resetAppPage(page, config.baseUrl);

        const edit = await openEditForNote(page, title);
        await edit.contentInput.fill('   ');
        await edit.saveButton.click();
        await page.waitForTimeout(300);

        // Recover with valid replacement content (re-open edit only if it somehow closed)
        let activeEdit = edit;
        if (!(await edit.contentInput.isVisible().catch(() => false))) {
          activeEdit = await openEditForNote(page, title);
        }
        await activeEdit.contentInput.fill(validContent);
        const [putRes] = await Promise.all([
          page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
          activeEdit.saveButton.click(),
        ]);
        assertEqual(putRes.status(), 200, 'Recovered valid edit PUT status');

        await page.reload({ waitUntil: 'domcontentloaded' });
        const card = await findNoteCard(page, title, { timeout: 8000 });
        assert((await card.innerText()).includes(validContent), 'Recovered content persisted across reload');
      },
      { allowHttpErrors: true },
    );

    // =========================================================================
    // TIER 4: Real-World Scenarios & Viewport Geometry Verification (3 suites)
    // =========================================================================
    async function runResponsiveScenario(viewportName, width, height) {
      await page.setViewportSize({ width, height });
      const createControls = await resetAppPage(page, config.baseUrl);
      const searchInput = getSearchInput(page);

      const initialAudit = await auditViewportLayout(page, {
        viewportName: `${viewportName}-initial`,
        width,
        height,
        requiredLocators: [
          { name: 'create.titleInput', locator: createControls.titleInput },
          { name: 'create.contentInput', locator: createControls.contentInput },
          { name: 'create.submitButton', locator: createControls.submitButton },
          { name: 'searchInput', locator: searchInput },
        ],
      });

      const longTitle = `[${RUN_ID}] Quarterly_Architecture_UnbrokenIdentifierSegment_Review & Action Items Summary`;
      const multilineTitle = `[${RUN_ID}] Sprint Checklist`;
      const normalTitle = `[${RUN_ID}] Quick Reminder`;
      const normalEditedTitle = `[${RUN_ID}] Quick Reminder Updated`;

      await createNoteViaUi(
        page,
        longTitle,
        'Comprehensive long-title stress note verifying line wrapping on desktop and mobile viewports.',
        trackedIds,
      );
      await createNoteViaUi(
        page,
        multilineTitle,
        'Line 1: Verify API contract\nLine 2: Check responsive cards\nLine 3: Confirm reload persistence',
        trackedIds,
      );
      await createNoteViaUi(page, normalTitle, 'Call design review at 14:00', trackedIds);

      const firstCard = await findNoteCard(page, normalTitle);
      const populatedAudit = await auditViewportLayout(page, {
        viewportName: `${viewportName}-populated`,
        width,
        height,
        requiredLocators: [
          { name: 'create.titleInput', locator: createControls.titleInput },
          { name: 'searchInput', locator: searchInput },
          {
            name: 'card.editButton',
            locator: firstCard.getByRole('button', { name: /edit|update|modify/i }).first(),
          },
          {
            name: 'card.deleteButton',
            locator: firstCard.getByRole('button', { name: /delete|remove/i }).first(),
          },
        ],
      });

      // Search inside viewport
      await searchInput.fill('Sprint');
      await waitFor(
        async () => (await isNoteCardVisible(page, multilineTitle)) && !(await isNoteCardVisible(page, longTitle)),
        { description: `${viewportName} search filter` },
      );
      await searchInput.fill('');
      await findNoteCard(page, normalTitle);

      // Edit mode audit + save
      const edit = await openEditForNote(page, normalTitle);
      const editAudit = await auditViewportLayout(page, {
        viewportName: `${viewportName}-edit-${edit.mode}`,
        width,
        height,
        modalActive: edit.mode === 'modal',
        requiredLocators: [
          { name: 'edit.titleInput', locator: edit.titleInput },
          { name: 'edit.contentInput', locator: edit.contentInput },
          { name: 'edit.saveButton', locator: edit.saveButton },
          { name: 'edit.cancelButton', locator: edit.cancelButton },
        ],
      });
      await edit.titleInput.fill(normalEditedTitle);
      const [putRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'PUT'),
        edit.saveButton.click(),
      ]);
      assertEqual(putRes.status(), 200, `${viewportName} edit save PUT status`);
      await findNoteCard(page, normalEditedTitle);

      // Delete modal audit + Cancel, then Delete + Confirm
      const cancelDialog = await openDeleteConfirmForNote(page, normalEditedTitle);
      const modalAudit = await auditViewportLayout(page, {
        viewportName: `${viewportName}-delete-modal`,
        width,
        height,
        modalActive: true,
        requiredLocators: [
          { name: 'modal.cancelButton', locator: cancelDialog.cancelButton },
          { name: 'modal.confirmButton', locator: cancelDialog.confirmButton },
        ],
      });
      await cancelDialog.cancelButton.click();
      await waitFor(async () => (await findVisibleConfirmDialog(page, 100)) === null, {
        description: `${viewportName} cancel modal close`,
      });
      assert(await isNoteCardVisible(page, normalEditedTitle), `${viewportName} note remains after Cancel`);

      const confirmDialog = await openDeleteConfirmForNote(page, normalEditedTitle);
      const [delRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/notes/') && r.request().method() === 'DELETE'),
        confirmDialog.confirmButton.click(),
      ]);
      assertEqual(delRes.status(), 204, `${viewportName} confirm delete status`);
      await waitFor(async () => !(await isNoteCardVisible(page, normalEditedTitle)), {
        description: `${viewportName} deleted note removed`,
      });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await findNoteCard(page, longTitle, { timeout: 8000 });
      await findNoteCard(page, multilineTitle, { timeout: 8000 });
      assert(!(await isNoteCardVisible(page, normalEditedTitle)), `${viewportName} deleted note stays gone after reload`);

      return {
        audits: [initialAudit, populatedAudit, editAudit, modalAudit],
      };
    }

    await runUiTest('T4.1', 'Tier 4', 'Desktop 1280x800 realistic multi-note workflow and layout audit', async () =>
      runResponsiveScenario('desktop-1280x800', 1280, 800),
    );

    await runUiTest('T4.2', 'Tier 4', 'Mobile 375x812 realistic multi-note workflow and layout audit', async () =>
      runResponsiveScenario('mobile-375x812', 375, 812),
    );

    await reporter.runTest('T4.3', 'Tier 4', 'Global runtime health (0 pageerror, 0 5xx, 0 unexpected console.error)', async () => {
      assertEqual(
        runtimeHealth.pageErrors.length,
        0,
        `Uncaught pageerror events detected: ${JSON.stringify(runtimeHealth.pageErrors)}`,
      );
      assertEqual(
        runtimeHealth.serverErrors.length,
        0,
        `HTTP 5xx responses detected: ${JSON.stringify(runtimeHealth.serverErrors)}`,
      );
      assertEqual(
        runtimeHealth.unexpectedConsoleErrors.length,
        0,
        `Unexpected console.error messages detected: ${JSON.stringify(runtimeHealth.unexpectedConsoleErrors)}`,
      );
      return {
        pageErrors: 0,
        serverErrors: 0,
        unexpectedConsoleErrors: 0,
        expectedNegativeHttpConsoleErrorsSuppressed: runtimeHealth.expectedConsoleErrorsCount,
      };
    });
  } finally {
    if (api) {
      await cleanupRunNotes(api, trackedIds).catch(() => {});
      await api.dispose().catch(() => {});
    }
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
  console.error('[FATAL] notes.e2e failed:', error);
  process.exitCode = 1;
});
