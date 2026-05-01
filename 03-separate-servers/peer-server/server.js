// =====================================================
// Peer Server
//
// Serves the static client (HTML/JS/CSS) for ONE peer.
// Run two of these (different ports, optionally different
// machines) to make a call.
//
// Env vars:
//   PORT           — port to listen on (default 8081)
//   PEER_NAME      — display name for this peer
//                    (default "Peer-{PORT}")
//   SIGNALING_URL  — WebSocket URL of the signaling server
//                    (default ws://localhost:9000)
//
// Run: npm start
// =====================================================

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8081;
const PEER_NAME = process.env.PEER_NAME || `Peer-${PORT}`;
const SIGNALING_URL = process.env.SIGNALING_URL || 'ws://localhost:9000';

const ROOT = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const filepath = path.join(ROOT, urlPath);

  // Refuse anything that tries to escape ROOT via "../"
  if (!filepath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.readFile(filepath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }

    const ext = path.extname(filepath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });

    // Inject runtime config into index.html so the browser knows
    // its name and where the signaling server lives.
    if (ext === '.html') {
      const inject = `\n  <script>
    window.PEER_CONFIG = {
      peerName: ${JSON.stringify(PEER_NAME)},
      signalingUrl: ${JSON.stringify(SIGNALING_URL)},
    };
  </script>\n</head>`;
      const html = data.toString().replace('</head>', inject);
      res.end(html);
    } else {
      res.end(data);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nPeer server "${PEER_NAME}":`);
  console.log(`  UI:        http://localhost:${PORT}`);
  console.log(`  Signaling: ${SIGNALING_URL}\n`);
});
