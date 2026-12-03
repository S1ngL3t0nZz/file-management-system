import fs from 'node:fs';
import path from 'node:path';

export function createReporter(meta = {}) {
  const suiteStart = Date.now();
  const results = [];

  async function runTest(id, tier, name, fn) {
    const started = Date.now();
    try {
      const details = await fn();
      const durationMs = Date.now() - started;
      const entry = {
        id,
        tier,
        name,
        status: 'pass',
        durationMs,
        ...(details !== undefined ? { details } : {}),
      };
      results.push(entry);
      console.log(`[PASS] ${id} (${tier}) ${name} (${durationMs}ms)`);
      return entry;
    } catch (error) {
      const durationMs = Date.now() - started;
      const errorMessage = error?.message || String(error);
      const entry = {
        id,
        tier,
        name,
        status: 'fail',
        durationMs,
        error: errorMessage,
      };
      results.push(entry);
      console.error(`[FAIL] ${id} (${tier}) ${name} (${durationMs}ms): ${errorMessage}`);
      return entry;
    }
  }

  function finalize(extraSummary = {}) {
    const durationMs = Date.now() - suiteStart;
    const passed = results.filter((r) => r.status === 'pass').length;
    const failed = results.filter((r) => r.status === 'fail').length;
    const summary = {
      timestamp: new Date().toISOString(),
      ...meta,
      ...extraSummary,
      passed,
      failed,
      total: results.length,
      durationMs,
      results,
    };

    console.log('\n=== E2E SUMMARY JSON ===');
    console.log(JSON.stringify(summary, null, 2));

    const reportPath = (process.env.E2E_JSON_REPORT || '').trim();
    if (reportPath) {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    }

    process.exitCode = failed > 0 ? 1 : 0;
    return summary;
  }

  return {
    runTest,
    finalize,
    results,
  };
}
