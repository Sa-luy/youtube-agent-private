'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { HookQAService, HOOK_PASS_SCORE } = require('../utils/hook-qa-service');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'data', 'launch-batch', 'shorts-manifest.json');
const OUT_ROOT = path.join(ROOT, 'data', 'launch-batch', 'output');
const REPORT_PATH = path.join(ROOT, 'data', 'launch-batch', 'hook-qa-report.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function callWithRetry(fn, attempts = 3) {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i === attempts) throw err;
      console.log(`    [retry ${i}] ${err.message.slice(0, 90)}`);
      await sleep(2500 * i);
    }
  }
}

async function main() {
  const onlyIds = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const autoImprove = process.argv.includes('--auto-improve');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const hookQa = new HookQAService({ passScore: HOOK_PASS_SCORE });

  const results = [];
  let passCount = 0;

  for (const video of manifest.videos) {
    if (onlyIds.length && !onlyIds.includes(video.id)) continue;
    const ch = manifest.channels[video.channel];
    const hookText = video.scenes?.[0]?.text || '';
    const fullScript = (video.scenes || []).slice(1).map(s => s.text).join(' ');

    try {
      const outcome = autoImprove
        ? await callWithRetry(() => hookQa.ensureStrongHook({
            title: video.title,
            topic: video.topic,
            hookText,
            fullScript,
            channel: ch?.channelName || video.channel
          }))
        : {
            selectedHook: hookText,
            improved: false,
            report: await callWithRetry(() => hookQa.scoreHook({
              title: video.title,
              topic: video.topic,
              hookText,
              fullScript,
              channel: ch?.channelName || video.channel
            }))
          };

      const r = outcome.report;
      if (r.passed) passCount++;

      // Attach hookQa field directly into each video's .qa.json without wiping visual QA fields
      const qaPath = path.join(OUT_ROOT, video.channel, `${video.id}.qa.json`);
      if (fs.existsSync(qaPath)) {
        const qa = JSON.parse(fs.readFileSync(qaPath, 'utf8'));
        qa.hookQa = {
          score: r.score,
          threshold: HOOK_PASS_SCORE,
          verdict: r.verdict,
          passed: r.passed,
          reason: r.reason,
          breakdown: r.breakdown,
          weaknesses: r.weaknesses,
          rewrittenHooks: r.rewrittenHooks,
          selectedHook: outcome.selectedHook,
          improved: outcome.improved,
          auditedAt: r.auditedAt
        };
        fs.writeFileSync(qaPath, JSON.stringify(qa, null, 2), 'utf8');
      }

      results.push({
        videoId: video.id,
        channel: video.channel,
        title: video.title,
        originalHook: hookText,
        selectedHook: outcome.selectedHook,
        improved: outcome.improved,
        ...r
      });

      console.log(`[${r.verdict}] ${r.score}/10  ${video.id}  | ${r.reason}`);
      if (!r.passed && r.rewrittenHooks?.[0]) {
        console.log(`    suggested: "${r.rewrittenHooks[0]}"`);
      }
    } catch (err) {
      console.log(`[ERR]  ${video.id}: ${err.message}`);
    }
    await sleep(4500);
  }

  fs.writeFileSync(REPORT_PATH, JSON.stringify({
    threshold: HOOK_PASS_SCORE,
    checkedAt: new Date().toISOString(),
    total: results.length,
    passed: passCount,
    results
  }, null, 2), 'utf8');

  console.log(`\nHook QA complete: ${passCount}/${results.length} PASS (>= ${HOOK_PASS_SCORE}/10).`);
  console.log(`Report saved: ${REPORT_PATH}`);
}

main().catch(err => {
  console.error('Hook QA failed:', err);
  process.exit(1);
});
