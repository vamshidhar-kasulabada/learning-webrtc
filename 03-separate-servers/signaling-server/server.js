// =====================================================
// Standalone Signaling Server
//
// Tiny WebSocket relay. Does NOT serve any HTML/JS/CSS —
// its only job is to forward JSON messages between peers.
//
// Env vars:
//   PORT — port to listen on (default 9000)
//
// Run: npm start
// =====================================================

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 9000;

// A small HTTP server too, for a /health endpoint and friendly root.
const httpServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', peers: peers.size }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Signaling server. Connect via WebSocket.\n`
        + `Currently connected peers: ${peers.size}\n`);
});

// The actual signaling: a WebSocket relay.
const wss = new WebSocketServer({ server: httpServer });
const peers = new Set();

wss.on('connection', (ws, req) => {
  const id = Math.random().toString(36).slice(2, 7);
  ws.id = id;
  const remote = req.socket.remoteAddress;
  peers.add(ws);
  console.log(`[sig] ${id} connected from ${remote}  (total: ${peers.size})`);

  ws.on('message', (raw) => {
    const text = raw.toString();
    let type;
    try { type = JSON.parse(text).type || '?'; } catch { type = '(non-JSON)'; }
    console.log(`[sig] ${id} → "${type}" — relaying to ${peers.size - 1} other peer(s)`);

    // Broadcast to every other connected peer. With exactly 2 peers,
    // "every other" is just the one other peer.
    for (const p of peers) {
      if (p !== ws && p.readyState === ws.OPEN) p.send(text);
    }
  });

  ws.on('close', () => {
    peers.delete(ws);
    console.log(`[sig] ${id} disconnected  (total: ${peers.size})`);
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`\nSignaling server running:`);
  console.log(`  WebSocket: ws://0.0.0.0:${PORT}`);
  console.log(`  Health:    http://localhost:${PORT}/health\n`);
});
