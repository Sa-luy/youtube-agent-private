// Usage: node auth-workspace.js <workspace-id> [port]
// Example: node auth-workspace.js abyss-archive 8091
// Reads config/workspaces/<id>/credentials.json (strips UTF-8 BOM safely),
// opens OAuth flow for a separate Gmail/Brand Account, and writes tokens.json.

const path = require('path');
const fs = require('fs');
const http = require('http');
const { URL } = require('url');

const workspaceId = process.argv[2];
const port = Number(process.argv[3] || 8091);
if (!workspaceId) {
  console.error('Usage: node auth-workspace.js <workspace-id> [port]');
  process.exit(1);
}

const repoRoot = path.resolve(__dirname, '..');
const { google } = require(path.join(repoRoot, 'node_modules', 'googleapis'));

const wsDir = workspaceId === 'default'
  ? path.join(repoRoot, 'config')
  : path.join(repoRoot, 'config', 'workspaces', workspaceId);
const credPath = path.join(wsDir, 'credentials.json');
const tokenPath = path.join(wsDir, 'tokens.json');

async function main() {
  if (!fs.existsSync(credPath)) {
    throw new Error(`Missing ${credPath}. Put {"youtube":{"client_id":"...","client_secret":"...","redirect_uris":["http://127.0.0.1"]}} there first.`);
  }
  const raw = fs.readFileSync(credPath, 'utf8').replace(/^\uFEFF/, '');
  const creds = JSON.parse(raw);
  const redirectUri = `http://127.0.0.1:${port}`;
  const oauth2 = new google.auth.OAuth2(creds.youtube.client_id, creds.youtube.client_secret, redirectUri);

  const authUrl = oauth2.generateAuthUrl({
    access_type: 'offline',
    prompt: 'select_account consent',
    scope: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/yt-analytics.readonly',
      'https://www.googleapis.com/auth/youtube.force-ssl'
    ]
  });

  console.log(`\n=== OAuth for workspace: ${workspaceId} (port ${port}) ===`);
  console.log('Open this URL in your browser and select the matching Gmail + Brand Account:\n');
  console.log(authUrl + '\n');

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, redirectUri);
      const err = u.searchParams.get('error');
      const c = u.searchParams.get('code');
      if (err) {
        res.end(`<h2>Auth error: ${err}</h2>`);
        server.close();
        reject(new Error(err));
        return;
      }
      if (c) {
        res.end(`<h2>Workspace "${workspaceId}" connected! You can close this tab.</h2>`);
        server.close();
        resolve(c);
      }
    });
    server.listen(port, '127.0.0.1');
    setTimeout(() => { server.close(); reject(new Error('Timeout (5 min)')); }, 300000);
  });

  const { tokens } = await oauth2.getToken(code);
  oauth2.setCredentials(tokens);
  const yt = google.youtube({ version: 'v3', auth: oauth2 });
  const ch = (await yt.channels.list({ part: 'snippet', mine: true })).data.items?.[0];

  fs.mkdirSync(wsDir, { recursive: true });
  fs.writeFileSync(tokenPath, JSON.stringify({ youtube: tokens }, null, 2), 'utf8');
  console.log(`\n✅ Saved token: ${tokenPath}`);
  console.log(`✅ Connected channel: ${ch?.snippet?.title} | ID: ${ch?.id} | Handle: ${ch?.snippet?.customUrl}`);
}

main().catch(err => {
  console.error('❌ Auth failed:', err.message);
  process.exit(1);
});
