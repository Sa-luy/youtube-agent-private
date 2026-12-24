const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { Logger } = require('./logger');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'your',
  'their', 'there', 'where', 'when', 'what', 'which', 'while', 'have', 'has',
  'will', 'would', 'could', 'should', 'been', 'being', 'more', 'most', 'some',
  'very', 'just', 'like', 'make', 'made', 'over', 'under', 'only', 'also',
  'scene', 'cinematic', 'shot', 'camera', 'movement', 'captions', 'screen', 'text',
  'explanatory', 'b-roll', 'natural', 'motion', 'coherent', 'lighting', 'opening',
  'hook', 'introduction', 'intro', 'conclusion', 'outro', 'call', 'action',
  'subscribe', 'everyone', 'welcome', 'back', 'channel', 'today', 'need', 'know',
  'everything', 'despite', 'immediate', 'operating', 'instead', 'weekly', 'deep',
  'paid', 'thousands', 'reality', 'tragedy', 'dream', 'legacy', 'noise', 'economic'
]);

const REJECT_TAGS_RE = /\b(new\s*year|happy\s*new|countdown|fireworks|christmas|halloween|valentine|heart|balloon|romance|love|wedding|birthday|celebration|holiday|party|confetti|subscribe|outro|intro|logo|title|lower\s*third|glitch|static|white\s*noise|tv\s*noise|snow\s*noise|cartoon|comic|anime|doodle|chalkboard|illustration|vector|3d-?animation|cgi|green-?screen|chroma-?key|isolated|fountain|wallpaper|bokeh|abstract|neon|template|promo|greeting|wish|201\d|202\d)\b/i;

function isCleanStockHit(hit, query = '') {
  const tags = String(hit?.tags || '').toLowerCase();
  if (!tags) return true;
  if (REJECT_TAGS_RE.test(tags)) return false;
  if (Number(hit?.duration || 0) > 0 && Number(hit.duration) < 4) return false;
  const queryTerms = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length >= 3 && !/^\d+$/.test(w));
  if (queryTerms.length) {
    const matched = queryTerms.some(term => tags.includes(term));
    if (!matched) return false;
  }
  return true;
}

function extractSearchQuery(prompt = '', fallback = 'technology workspace') {
  const words = String(prompt || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length >= 3 && !STOP_WORDS.has(word));

  const unique = [...new Set(words)].slice(0, 4);
  return unique.join(' ') || fallback;
}

class StockBRollService {
  constructor(credentials = {}, options = {}) {
    const resolved = credentials?.credentials || credentials || {};
    this.pexelsApiKey = options.pexelsApiKey || resolved.pexels?.apiKey || process.env.PEXELS_API_KEY || null;
    this.pixabayApiKey = options.pixabayApiKey || resolved.pixabay?.apiKey || process.env.PIXABAY_API_KEY || null;
    this.cacheDir = options.cacheDir || path.join(__dirname, '..', 'data', 'stock-cache');
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.logger = options.logger || new Logger('StockBRoll');
  }

  isAvailable() {
    return Boolean(this.pexelsApiKey || this.pixabayApiKey);
  }

  configuredProviders() {
    const providers = [];
    if (this.pexelsApiKey) providers.push('pexels');
    if (this.pixabayApiKey) providers.push('pixabay');
    return providers;
  }

  async searchPexels(query, { mediaType = 'video', orientation = 'landscape', perPage = 3 } = {}) {
    if (!this.pexelsApiKey) return [];
    const endpoint = mediaType === 'photo'
      ? `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=${encodeURIComponent(orientation)}&per_page=${perPage}`
      : `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${encodeURIComponent(orientation)}&per_page=${perPage}`;

    const response = await this.fetchImpl(endpoint, {
      headers: { Authorization: this.pexelsApiKey }
    });
    if (!response.ok) {
      throw new Error(`Pexels ${mediaType} search failed (${response.status})`);
    }
    const payload = await response.json();

    if (mediaType === 'photo') {
      return (payload.photos || []).map(photo => ({
        provider: 'pexels',
        mediaType: 'image',
        externalId: String(photo.id),
        downloadUrl: photo.src?.large2x || photo.src?.original || photo.src?.landscape,
        sourceUrl: photo.url,
        creator: photo.photographer || 'Pexels contributor',
        creatorUrl: photo.photographer_url || 'https://www.pexels.com',
        license: 'Pexels License (free commercial use, no attribution required)',
        width: photo.width,
        height: photo.height,
        duration: null
      })).filter(item => item.downloadUrl);
    }

    return (payload.videos || []).map(video => {
      const files = (video.video_files || []).filter(file => file.file_type === 'video/mp4' && file.link);
      const preferred = files
        .sort((a, b) => Math.abs((a.width || 0) - 1280) - Math.abs((b.width || 0) - 1280))[0];
      if (!preferred) return null;
      return {
        provider: 'pexels',
        mediaType: 'video',
        externalId: String(video.id),
        downloadUrl: preferred.link,
        sourceUrl: video.url,
        creator: video.user?.name || 'Pexels contributor',
        creatorUrl: video.user?.url || 'https://www.pexels.com',
        license: 'Pexels License (free commercial use, no attribution required)',
        width: preferred.width || video.width,
        height: preferred.height || video.height,
        duration: Number(video.duration || 8)
      };
    }).filter(Boolean);
  }

  async searchPixabay(query, { mediaType = 'video', orientation = 'landscape', perPage = 3 } = {}) {
    if (!this.pixabayApiKey) return [];
    const pxOrientation = orientation === 'portrait' ? 'vertical' : 'horizontal';
    const fetchCount = Math.max(10, perPage);
    const endpoint = mediaType === 'photo'
      ? `https://pixabay.com/api/?key=${encodeURIComponent(this.pixabayApiKey)}&q=${encodeURIComponent(query)}&image_type=photo&orientation=${pxOrientation}&safesearch=true&per_page=${fetchCount}`
      : `https://pixabay.com/api/videos/?key=${encodeURIComponent(this.pixabayApiKey)}&q=${encodeURIComponent(query)}&video_type=film&safesearch=true&per_page=${fetchCount}`;

    const response = await this.fetchImpl(endpoint);
    if (!response.ok) {
      throw new Error(`Pixabay ${mediaType} search failed (${response.status})`);
    }
    const payload = await response.json();
    const cleanHits = (payload.hits || []).filter(hit => isCleanStockHit(hit, query));

    if (mediaType === 'photo') {
      return cleanHits.map(hit => ({
        provider: 'pixabay',
        mediaType: 'image',
        externalId: String(hit.id),
        downloadUrl: hit.largeImageURL || hit.webformatURL,
        sourceUrl: hit.pageURL,
        creator: hit.user || 'Pixabay contributor',
        creatorUrl: hit.user ? `https://pixabay.com/users/${encodeURIComponent(hit.user)}-${hit.user_id || ''}/` : 'https://pixabay.com',
        license: 'Pixabay Content License (free commercial use)',
        width: hit.imageWidth,
        height: hit.imageHeight,
        duration: null
      })).filter(item => item.downloadUrl);
    }

    return cleanHits.map(hit => {
      const candidate = hit.videos?.medium || hit.videos?.large || hit.videos?.small;
      if (!candidate?.url) return null;
      return {
        provider: 'pixabay',
        mediaType: 'video',
        externalId: String(hit.id),
        downloadUrl: candidate.url,
        sourceUrl: hit.pageURL,
        creator: hit.user || 'Pixabay contributor',
        creatorUrl: hit.user ? `https://pixabay.com/users/${encodeURIComponent(hit.user)}-${hit.user_id || ''}/` : 'https://pixabay.com',
        license: 'Pixabay Content License (free commercial use)',
        width: candidate.width,
        height: candidate.height,
        duration: Number(hit.duration || 8),
        tags: hit.tags || ''
      };
    }).filter(Boolean);
  }

  async search(prompt, options = {}) {
    const query = options.precomputedQuery ? String(prompt || '').trim() : extractSearchQuery(prompt);
    const results = [];

    if (this.pexelsApiKey) {
      try {
        results.push(...await this.searchPexels(query, options));
      } catch (error) {
        this.logger.warn(`Pexels stock search failed: ${error.message}`);
      }
    }

    if (!results.length && this.pixabayApiKey) {
      try {
        results.push(...await this.searchPixabay(query, options));
      } catch (error) {
        this.logger.warn(`Pixabay stock search failed: ${error.message}`);
      }
    }

    return { query, results };
  }

  async downloadAsset(asset) {
    if (!asset?.downloadUrl) throw new Error('Stock asset is missing a downloadUrl');
    await fs.mkdir(this.cacheDir, { recursive: true });
    const ext = asset.mediaType === 'video' ? '.mp4' : '.jpg';
    const hash = crypto.createHash('sha1').update(`${asset.provider}:${asset.externalId}:${asset.downloadUrl}`).digest('hex').slice(0, 14);
    const localPath = path.join(this.cacheDir, `${asset.provider}_${asset.externalId}_${hash}${ext}`);

    try {
      const stat = await fs.stat(localPath);
      if (stat.isFile() && stat.size > 512) {
        return { ...asset, localPath, cached: true };
      }
    } catch (_error) {
      // Cache miss; fetch below
    }

    const response = await this.fetchImpl(asset.downloadUrl);
    if (!response.ok) {
      throw new Error(`Failed to download stock ${asset.mediaType} (${response.status})`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 512) {
      throw new Error(`Downloaded stock ${asset.mediaType} was empty or truncated`);
    }
    await fs.writeFile(localPath, buffer);
    return { ...asset, localPath, cached: false };
  }

  async fetchForScenes(prompts = [], options = {}) {
    if (!this.isAvailable()) return [];
    const mediaType = options.mediaType || 'video';
    const orientation = options.orientation || 'landscape';
    const maxClips = Math.max(1, Number(options.maxClips || prompts.length || 4));
    const downloaded = [];
    const seenIds = new Set();

    for (const prompt of prompts.slice(0, maxClips)) {
      try {
        const { query, results } = await this.search(prompt, { mediaType, orientation, perPage: 10, precomputedQuery: Boolean(options.precomputedQueries) });
        const picked = results.find(item => !seenIds.has(`${item.provider}:${item.externalId}`)) || results[0];
        if (!picked) continue;
        seenIds.add(`${picked.provider}:${picked.externalId}`);
        const saved = await this.downloadAsset(picked);
        downloaded.push({
          ...saved,
          query,
          provenanceSource: {
            title: `${saved.provider.toUpperCase()} stock ${saved.mediaType} by ${saved.creator}`,
            url: saved.sourceUrl,
            sourceType: 'asset_license',
            publisher: saved.provider === 'pexels' ? 'Pexels' : 'Pixabay',
            notes: `${saved.license}. Asset ID: ${saved.externalId}. Query: "${query}".`
          }
        });
      } catch (error) {
        this.logger.warn(`Skipping stock B-roll scene: ${error.message}`);
      }
    }

    return downloaded;
  }
}

module.exports = { StockBRollService, extractSearchQuery };
