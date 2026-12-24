const path = require('path');
const fs = require('fs').promises;
const { GoogleGenAI } = require('@google/genai');
const { runFFmpeg, getMediaDuration } = require('./ffmpeg');
const { Logger } = require('./logger');

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const PASS_SCORE = 7.5;
const WARN_SCORE = 5.5;

class VideoQAService {
  constructor(options = {}) {
    this.logger = options.logger || new Logger('VideoQA');
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY || null;
    this.model = options.model || process.env.GEMINI_MODEL || DEFAULT_MODEL;
    this.ai = this.apiKey ? new GoogleGenAI({ apiKey: this.apiKey }) : null;
  }

  async extractContactSheet(videoPath, outputGridPath, options = {}) {
    const duration = Number(options.duration || await getMediaDuration(videoPath));
    const frameCount = 6;
    const tmpDir = path.join(path.dirname(outputGridPath), `.qa_frames_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.mkdir(path.dirname(outputGridPath), { recursive: true });

    try {
      const framePaths = [];
      for (let i = 0; i < frameCount; i++) {
        const t = Math.min(Math.max(0.5, (duration / frameCount) * (i + 0.45)), Math.max(0.5, duration - 0.5));
        const fp = path.join(tmpDir, `f_${i + 1}.jpg`);
        await runFFmpeg(['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', videoPath, '-frames:v', '1', '-vf', 'scale=480:-2', fp]);
        framePaths.push(fp);
      }

      const args = ['-y', '-v', 'error'];
      for (const fp of framePaths) args.push('-i', fp);
      // Normalize dimensions in case source frame rounding differs, then tile 3x2
      const norm = framePaths.map((_, i) => `[${i}:v]scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2:black[f${i}]`);
      if (options.vertical) {
        norm.splice(0, norm.length, ...framePaths.map((_, i) => `[${i}:v]scale=360:640:force_original_aspect_ratio=decrease,pad=360:640:(ow-iw)/2:(oh-ih)/2:black[f${i}]`));
      }
      norm.push('[f0][f1][f2]hstack=inputs=3[top];[f3][f4][f5]hstack=inputs=3[bot];[top][bot]vstack=inputs=2[grid]');
      args.push('-filter_complex', norm.join(';'), '-map', '[grid]', outputGridPath);
      await runFFmpeg(args);

      return { gridPath: outputGridPath, duration, frameCount };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async reviewVideo(videoPath, metadata = {}) {
    const baseName = videoPath.replace(/\.[^.]+$/, '');
    const gridPath = metadata.gridPath || `${baseName}_qa_grid.jpg`;
    const reportPath = metadata.reportPath || `${baseName}.qa.json`;

    const { duration } = await this.extractContactSheet(videoPath, gridPath, {
      duration: metadata.duration,
      vertical: Boolean(metadata.vertical)
    });

    const report = {
      videoPath,
      gridPath,
      title: metadata.title || path.basename(videoPath),
      topic: metadata.topic || metadata.title || '',
      durationSec: Number(duration.toFixed(2)),
      auditedAt: new Date().toISOString(),
      reviewer: this.ai ? `gemini-vision:${this.model}` : 'frame-extraction-only',
      score: null,
      verdict: 'UNREVIEWED',
      passed: false,
      relevance: '',
      datedOrGarbageContent: [],
      captionIssues: [],
      issues: [],
      fixSuggestions: []
    };

    if (!this.ai) {
      this.logger.warn('GEMINI_API_KEY not set — extracted QA contact sheet only (manual review required).');
      await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
      return report;
    }

    const imgBytes = await fs.readFile(gridPath);
    const prompt =
      `You are a strict senior YouTube producer reviewing a 3x2 contact sheet of 6 evenly-spaced frames from a generated video.\n` +
      `Current year: ${new Date().getFullYear()}.\n` +
      `Video title: "${report.title}"\n` +
      `Topic / intent: "${report.topic}"\n` +
      `Format: ${metadata.vertical ? 'Vertical 9:16 YouTube Short' : 'Landscape 16:9 YouTube Video'} (${report.durationSec}s)\n` +
      `Script excerpt: "${String(metadata.script || '').slice(0, 400)}"\n\n` +
      `Inspect EVERY frame critically for:\n` +
      `1. Topic relevance (do the visuals match the subject? Any random cities/countries/industries/cartoons/doodles?)\n` +
      `2. Garbage / dated stock (TV static noise, countdowns, "Happy New Year", old years like 2020-2025, heart balloons, watermarks, green screen, foreign unrelated signs)\n` +
      `3. Repetition / visual boredom (same clip repeated across multiple frames)\n` +
      `4. Caption quality (if visible: readable? clipped at edges? stuck on the same phrase?)\n\n` +
      `Respond ONLY with valid JSON (no markdown fences) matching this exact schema:\n` +
      `{\n` +
      `  "score": <number 0-10>,\n` +
      `  "relevance": "<1 short sentence>",\n` +
      `  "datedOrGarbageContent": ["<specific visual defect seen>"],\n` +
      `  "captionIssues": ["<specific caption issue or empty array>"],\n` +
      `  "issues": ["<concise bullet issue>"],\n` +
      `  "fixSuggestions": ["<concrete fix>"]\n` +
      `}`;

    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'image/jpeg', data: imgBytes.toString('base64') } }
            ]
          }
        ],
        config: { maxOutputTokens: 700 }
      });

      const raw = String(response?.text || '').trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
      const parsed = JSON.parse(raw);
      const score = Math.max(0, Math.min(10, Number(parsed.score)));
      report.score = Number.isFinite(score) ? Number(score.toFixed(1)) : null;
      report.relevance = String(parsed.relevance || '');
      report.datedOrGarbageContent = Array.isArray(parsed.datedOrGarbageContent) ? parsed.datedOrGarbageContent : [];
      report.captionIssues = Array.isArray(parsed.captionIssues) ? parsed.captionIssues : [];
      report.issues = Array.isArray(parsed.issues) ? parsed.issues : [];
      report.fixSuggestions = Array.isArray(parsed.fixSuggestions) ? parsed.fixSuggestions : [];

      if (report.score !== null) {
        if (report.score >= PASS_SCORE && report.datedOrGarbageContent.length === 0) {
          report.verdict = 'PASS';
          report.passed = true;
        } else if (report.score >= WARN_SCORE && report.datedOrGarbageContent.length === 0) {
          report.verdict = 'WARN';
          report.passed = false;
        } else {
          report.verdict = 'FAIL';
          report.passed = false;
        }
      }
      this.logger.info(`Video QA [${report.verdict}] ${report.score}/10 — ${report.title}`);
    } catch (error) {
      this.logger.warn(`Video QA vision review failed: ${error.message}`);
      report.issues.push(`Vision QA error: ${error.message}`);
    }

    await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
    return report;
  }
}

module.exports = { VideoQAService, PASS_SCORE, WARN_SCORE };
