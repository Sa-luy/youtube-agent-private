'use strict';

const { GoogleGenAI } = require('@google/genai');
const { Logger } = require('./logger');

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const HOOK_PASS_SCORE = 8.0;

class HookQAService {
  constructor(options = {}) {
    this.logger = options.logger || new Logger('HookQA');
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY || null;
    this.model = options.model || process.env.GEMINI_MODEL || DEFAULT_MODEL;
    this.passScore = Number.isFinite(options.passScore) ? options.passScore : HOOK_PASS_SCORE;
    this.ai = this.apiKey ? new GoogleGenAI({ apiKey: this.apiKey }) : null;
  }

  async scoreHook({ title = '', topic = '', hookText = '', fullScript = '', channel = '' } = {}) {
    const cleanHook = String(hookText || '').trim();
    if (!cleanHook) {
      throw new Error('HookQAService requires non-empty hookText');
    }

    const base = {
      title: String(title || '').trim(),
      topic: String(topic || '').trim(),
      hookText: cleanHook,
      channel: String(channel || '').trim(),
      threshold: this.passScore,
      auditedAt: new Date().toISOString(),
      reviewer: this.ai ? `gemini-hook-qa:${this.model}` : 'unavailable',
      score: null,
      verdict: 'UNREVIEWED',
      passed: false,
      breakdown: {},
      weaknesses: [],
      rewrittenHooks: []
    };

    if (!this.ai) {
      this.logger.warn('GEMINI_API_KEY not set — Hook QA skipped (marked UNREVIEWED, passed=false).');
      return base;
    }

    const prompt =
      `You are a ruthless YouTube Shorts retention director (Tier-1 US/UK/AU/CA English audience).\n` +
      `Your ONLY job is to grade whether the opening 3-second HOOK stops viewers from swiping away.\n` +
      `Channel niche: "${base.channel || 'documentary'}"\n` +
      `Title: "${base.title}"\n` +
      `Topic: "${base.topic}"\n` +
      `Opening HOOK (first spoken sentence): "${cleanHook}"\n` +
      (fullScript ? `Context (rest of script): "${String(fullScript).slice(0, 500)}"\n` : '') +
      `\nScore STRICTLY from 0 to 10 (decimal allowed, e.g. 7.5 or 8.4). Do NOT inflate scores!\n` +
      `Evaluate 5 criteria (each 0-2 points, sum = total score 0-10):\n` +
      `1. curiosityGap (0-2): Opens an irresistible question/loop the viewer MUST stay to close?\n` +
      `2. concreteStakes (0-2): Specific numbers, years, money, lives, or sharp contrast?\n` +
      `3. zeroFillerPunch (0-2): Hits instantly in the first 5 words with zero throat-clearing?\n` +
      `4. visualEmotion (0-2): Triggers vivid mental imagery, disbelief, irony, or tension?\n` +
      `5. titleAlignment (0-2): Pays off/deepens the title immediately without repeating it verbatim?\n` +
      `\nCRITICAL FACTUAL RULE for rewrittenHooks: Stay 100% faithful to verified facts in the script/context. NEVER invent quotes, myths, or unverified legends (e.g. never fabricate 'hot coffee', fake injuries, or sensationalized dates not supported by history). If a hook contains a factual myth, flag it in weaknesses and cap its score below 7.0.\n` +
      `\nRespond ONLY with valid JSON (no markdown fences):\n` +
      `{\n` +
      `  "score": <number 0-10>,\n` +
      `  "breakdown": {"curiosityGap": <0-2>, "concreteStakes": <0-2>, "zeroFillerPunch": <0-2>, "visualEmotion": <0-2>, "titleAlignment": <0-2>},\n` +
      `  "weaknesses": ["<concise flaw>"],\n` +
      `  "reason": "<1 short sentence>",\n` +
      `  "rewrittenHooks": ["<sharper 12-22 word hook #1>", "<sharper hook #2>", "<sharper hook #3>"]\n` +
      `}`;

    const res = await this.ai.models.generateContent({
      model: this.model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { maxOutputTokens: 700 }
    });

    const raw = String(res?.text || '').trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed = JSON.parse(raw);
    const score = Math.max(0, Math.min(10, Number(parsed.score)));
    const finalScore = Number.isFinite(score) ? Number(score.toFixed(1)) : 0;
    const passed = finalScore >= this.passScore;

    const report = {
      ...base,
      score: finalScore,
      verdict: passed ? 'PASS' : 'FAIL',
      passed,
      reason: String(parsed.reason || ''),
      breakdown: parsed.breakdown && typeof parsed.breakdown === 'object' ? parsed.breakdown : {},
      weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses : [],
      rewrittenHooks: Array.isArray(parsed.rewrittenHooks) ? parsed.rewrittenHooks.slice(0, 3) : []
    };

    this.logger.info(`Hook QA [${report.verdict}] ${report.score}/10 (min ${this.passScore}) — ${base.title}`);
    return report;
  }

  /**
   * Hard gate for generation/production pipelines:
   * Scores the candidate hook; if < passScore (8.0), automatically scores the AI-suggested
   * rewritten hooks and returns the best one that passes >= 8.0 (or throws if none pass).
   */
  async ensureStrongHook(input, { maxRewrites = 3, strict = false } = {}) {
    const first = await this.scoreHook(input);
    if (first.passed) {
      return { selectedHook: input.hookText, report: first, improved: false };
    }

    let best = { selectedHook: input.hookText, report: first, improved: false };
    const candidates = (first.rewrittenHooks || []).slice(0, maxRewrites);
    for (const candidate of candidates) {
      if (!candidate || !String(candidate).trim()) continue;
      const attempt = await this.scoreHook({ ...input, hookText: candidate });
      if ((attempt.score ?? 0) > (best.report.score ?? 0)) {
        best = { selectedHook: candidate, report: attempt, improved: true, originalReport: first };
      }
      if (attempt.passed) {
        return best;
      }
    }

    if (strict && !best.report.passed) {
      const err = new Error(`Hook QA blocked: best hook scored ${best.report.score}/10 (required >= ${this.passScore}/10)`);
      err.hookReport = best.report;
      throw err;
    }
    return best;
  }
}

module.exports = { HookQAService, HOOK_PASS_SCORE };
