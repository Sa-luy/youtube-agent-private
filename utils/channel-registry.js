const fs = require('fs');
const path = require('path');

const REGISTRY_PATH = path.join(__dirname, '..', 'config', 'channel-registry.json');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'just',
  'how', 'why', 'what', 'when', 'where', 'who', 'did', 'was', 'were', 'are',
  'has', 'have', 'had', 'its', 'our', 'your', 'ever', 'built', 'made', 'most',
  'once', 'nearly', 'about', 'more', 'history', 'story', 'facts', 'shorts'
]);

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(text) {
  return normalize(text)
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_WORDS.has(w));
}

function loadRegistry(filePath = REGISTRY_PATH) {
  try {
    if (!fs.existsSync(filePath)) return { version: 1, updatedAt: null, channels: [] };
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const data = JSON.parse(raw);
    return {
      version: data.version || 1,
      updatedAt: data.updatedAt || null,
      note: data.note,
      channels: Array.isArray(data.channels) ? data.channels : []
    };
  } catch {
    return { version: 1, updatedAt: null, channels: [] };
  }
}

function saveRegistry(data, filePath = REGISTRY_PATH) {
  const payload = {
    version: data.version || 1,
    updatedAt: new Date().toISOString(),
    note: data.note || 'Shared registry synced via private Git. NEVER store secrets, emails, OAuth tokens, or channel IDs here.',
    channels: Array.isArray(data.channels) ? data.channels : []
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return payload;
}

function tokenOverlapRatio(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setB = new Set(tokensB);
  const hits = tokensA.filter(t => setB.has(t)).length;
  return hits / Math.min(tokensA.length, tokensB.length);
}

function checkConflict(candidate = {}, options = {}) {
  const registry = loadRegistry(options.filePath || REGISTRY_PATH);
  const exclude = normalize(candidate.excludeChannelName || '');
  const conflicts = [];

  const candName = normalize(candidate.name);
  const candHandle = normalize(candidate.handle);
  const candNicheTokens = tokenize(`${candidate.niche || ''} ${candidate.subNiche || ''}`);
  const candTopic = normalize(candidate.topic);
  const candTopicTokens = tokenize(candidate.topic);
  const candKeywords = (Array.isArray(candidate.keywords) ? candidate.keywords : [])
    .map(normalize)
    .filter(Boolean);

  for (const ch of registry.channels) {
    const chName = normalize(ch.name);
    if (exclude && chName === exclude) continue;

    // 1. Channel name / handle collision
    const candNameTokens = tokenize(candidate.name);
    const chNameTokens = tokenize(ch.name);
    const nameOverlap = tokenOverlapRatio(candNameTokens, chNameTokens);
    if (candName && (candName === chName || chName.includes(candName) || candName.includes(chName) || nameOverlap >= 0.5)) {
      conflicts.push({ type: 'CHANNEL_NAME', channel: ch.name, detail: `Name overlaps with existing "${ch.name}"` });
    }
    const chHandle = normalize(ch.handle);
    if (candHandle && chHandle && candHandle === chHandle) {
      conflicts.push({ type: 'HANDLE', channel: ch.name, detail: `Handle matches existing "${ch.handle}"` });
    }

    // 2. Niche overlap
    if (candNicheTokens.length) {
      const chNicheTokens = tokenize(`${ch.niche || ''} ${ch.subNiche || ''}`);
      const ratio = tokenOverlapRatio(candNicheTokens, chNicheTokens);
      if (ratio >= 0.5) {
        conflicts.push({ type: 'NICHE', channel: ch.name, detail: `Niche overlaps ${(ratio * 100).toFixed(0)}% with "${ch.niche}"` });
      }
    }

    // 3. Keyword overlap with existing channel keywords
    if (candKeywords.length && Array.isArray(ch.keywords)) {
      const existingKw = new Set(ch.keywords.map(normalize).filter(Boolean));
      const matched = candKeywords.filter(k => existingKw.has(k));
      if (matched.length > 0) {
        conflicts.push({ type: 'KEYWORDS', channel: ch.name, detail: `Shared keywords: ${matched.join(', ')}` });
      }
    }

    // 4. Video topic collision (across ALL channels, including same channel when not excluded)
    if (candTopic && Array.isArray(ch.topics)) {
      for (const existing of ch.topics) {
        const exNorm = normalize(existing);
        const exTokens = tokenize(existing);
        const ratio = tokenOverlapRatio(candTopicTokens, exTokens);
        if (candTopic === exNorm || ratio >= 0.6) {
          conflicts.push({ type: 'TOPIC', channel: ch.name, detail: `Topic overlaps ${(ratio * 100).toFixed(0)}% with "${existing}"` });
        }
      }
    }
  }

  return { hasConflict: conflicts.length > 0, conflicts };
}

function getExclusionPromptText(currentChannelName = null, filePath = REGISTRY_PATH) {
  const registry = loadRegistry(filePath);
  if (!registry.channels.length) return '';
  const current = normalize(currentChannelName);
  const lines = registry.channels.map(ch => {
    const isSelf = current && normalize(ch.name) === current;
    const tag = isSelf ? '(THIS CHANNEL - avoid repeating its topics)' : '(OTHER CHANNEL - avoid its niche, brand & topics)';
    const topicList = (ch.topics || []).slice(-12).join('; ');
    return `- ${ch.name} [${ch.niche}] ${tag}\n  Existing topics: ${topicList || 'none'}`;
  });
  return `Registered channels & claimed topics (do NOT duplicate names, niches, or topics):\n${lines.join('\n')}`;
}

module.exports = {
  REGISTRY_PATH,
  loadRegistry,
  saveRegistry,
  checkConflict,
  getExclusionPromptText
};
