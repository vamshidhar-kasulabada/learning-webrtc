// ============================================================
// Signaling server for the WebRTC demo.
//
// Two responsibilities:
//   1. Serve the static files (index.html, app.js, style.css).
//   2. Relay JSON messages between connected browser tabs over
//      a WebSocket. It does NOT understand WebRTC — it just
//      forwards bytes from one client to the other.
//
// Run: node server.js
// ============================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = 8080;
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
};

// ---- HTTP: serve static files from this folder ----
const httpServer = http.createServer((req, res) => {
  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const filepath = path.join(ROOT, urlPath);

  // Prevent breaking out of ROOT via "../"
  if (!filepath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.readFile(filepath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filepath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    });
    res.end(data);
  });
});

// ---- WebSocket: relay signaling messages between peers ----
const wss = new WebSocketServer({ server: httpServer });
const peers = new Set();

wss.on('connection', (ws, req) => {
  const id = Math.random().toString(36).slice(2, 7);
  ws.id = id;
  peers.add(ws);
  console.log(`[ws] peer ${id} connected — total peers: ${peers.size}`);

  ws.on('message', (raw) => {
    const text = raw.toString();
    let preview;
    try {
      preview = JSON.parse(text).type || '(unknown)';
    } catch {
      preview = '(non-JSON)';
    }
    console.log(`[ws] ${id} → relay "${preview}" to ${peers.size - 1} peer(s)`);
    // Broadcast to every other peer. With only 2 tabs open, "every other"
    // is just the other tab.
    for (const p of peers) {
      if (p !== ws && p.readyState === ws.OPEN) p.send(text);
    }
  });

  ws.on('close', () => {
    peers.delete(ws);
    console.log(`[ws] peer ${id} disconnected — total peers: ${peers.size}`);
  });
});

httpServer.listen(PORT, () => {
  console.log(`\n🚀 Server running at http://localhost:${PORT}`);
  console.log(`   Open that URL in TWO browser tabs to test.\n`);
});
