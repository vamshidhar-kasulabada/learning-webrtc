// ============================================================
// WebRTC client — step 2 (WebSocket signaling).
//
// Each browser tab runs this script. It has ONE peer connection.
// Tabs find each other through a tiny WebSocket relay server.
//
// Rough flow:
//   1. Click "Start Camera"  → getUserMedia, open WebSocket
//   2. Click "Call" in ONE tab  → creates offer, sends over WS
//   3. Other tab receives offer → creates answer, sends back
//   4. Both tabs trickle ICE candidates over WS until connected
//   5. Video + data channel flow directly P2P (not through server)
// ============================================================

// ---- DOM refs ----
const videoLocal  = document.getElementById('videoLocal');
const videoRemote = document.getElementById('videoRemote');
const startBtn    = document.getElementById('startBtn');
const callBtn     = document.getElementById('callBtn');
const hangupBtn   = document.getElementById('hangupBtn');
const stateEl     = document.getElementById('state');
const chatInput   = document.getElementById('chatInput');
const sendBtn     = document.getElementById('sendBtn');
const messages    = document.getElementById('messages');
const eventLog    = document.getElementById('eventLog');

// ---- State ----
let localStream = null;
let pc = null;               // the one peer connection for this tab
let dataChannel = null;
let ws = null;
let haveLocalTracksBeenAdded = false;

// Public Google STUN server (free, lightweight, no auth)
const rtcConfig = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

// ============================================================
// Logging helpers
// ============================================================
function log(who, msg, type = 'info') {
  const entry = document.createElement('div');
  entry.className = `log-entry log-${type}`;
  const time = new Date().toLocaleTimeString();
  entry.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-who ${who}">${who}</span>
    <span class="log-msg">${escapeHtml(msg)}</span>
  `;
  eventLog.appendChild(entry);
  eventLog.scrollTop = eventLog.scrollHeight;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ============================================================
// WebSocket signaling
// ============================================================
function connectSignaling() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${location.host}`;
  log('SIG', `connecting to ${wsUrl}…`);
  ws = new WebSocket(wsUrl);

  ws.onopen  = ()  => log('SIG', 'WebSocket open', 'success');
  ws.onclose = ()  => log('SIG', 'WebSocket closed');
  ws.onerror = ()  => log('SIG', 'WebSocket error', 'error');
  ws.onmessage = async (event) => {
    let msg;
    try { msg = JSON.parse(event.data); }
    catch { log('SIG', 'ignoring non-JSON message', 'error'); return; }
    log('SIG', `← received "${msg.type}" from other tab`);
    await handleSignal(msg);
  };
}

function signalingSend(msg) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    log('SIG', 'cannot send — socket not open', 'error');
    return;
  }
  log('SIG', `→ sending "${msg.type}" to other tab`);
  ws.send(JSON.stringify(msg));
}

async function handleSignal(msg) {
  if (msg.type === 'offer') {
    // We're the callee. Make a peer connection if we don't have one yet.
    ensurePeerConnection();
    await pc.setRemoteDescription(msg.sdp);
    log('PC', 'setRemoteDescription(offer)');

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    log('PC', 'created + set local answer');
    signalingSend({ type: 'answer', sdp: answer });

    callBtn.disabled = true;
    hangupBtn.disabled = false;
  }
  else if (msg.type === 'answer') {
    await pc.setRemoteDescription(msg.sdp);
    log('PC', 'setRemoteDescription(answer)');
  }
  else if (msg.type === 'ice') {
    try {
      await pc.addIceCandidate(msg.candidate);
      log('PC', 'addIceCandidate from other tab');
    } catch (e) {
      log('PC', `addIceCandidate error: ${e.message}`, 'error');
    }
  }
  else if (msg.type === 'bye') {
    log('SIG', 'other tab hung up', 'header');
    teardown();
  }
}

// ============================================================
// Peer connection setup
// ============================================================
function ensurePeerConnection() {
  if (pc) return;
  pc = new RTCPeerConnection(rtcConfig);
  log('PC', 'new RTCPeerConnection()');

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      signalingSend({ type: 'ice', candidate: e.candidate });
    } else {
      log('PC', 'ICE gathering complete');
    }
  };

  pc.onconnectionstatechange = () => {
    stateEl.textContent = pc.connectionState;
    log('PC', `connectionState → ${pc.connectionState}`,
      pc.connectionState === 'connected' ? 'success' : 'info');
  };

  pc.oniceconnectionstatechange = () => {
    log('PC', `iceConnectionState → ${pc.iceConnectionState}`);
  };

  pc.ontrack = (e) => {
    log('PC', `ontrack — received ${e.track.kind} track from remote`, 'success');
    videoRemote.srcObject = e.streams[0];
  };

  pc.ondatachannel = (e) => {
    log('DC', `ondatachannel — "${e.channel.label}"`, 'success');
    dataChannel = e.channel;
    wireDataChannel(dataChannel);
  };

  // Add our local tracks so the remote peer can see/hear us.
  if (localStream && !haveLocalTracksBeenAdded) {
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    haveLocalTracksBeenAdded = true;
    log('PC', `addTrack × ${localStream.getTracks().length} (local media)`);
  }
}

// ============================================================
// Data channel helpers
// ============================================================
function wireDataChannel(dc) {
  dc.onopen    = () => {
    log('DC', 'data channel OPEN — chat ready', 'success');
    chatInput.disabled = false;
    sendBtn.disabled = false;
  };
  dc.onclose   = () => log('DC', 'data channel closed');
  dc.onerror   = (e) => log('DC', `error: ${e.error?.message || e}`, 'error');
  dc.onmessage = (e) => {
    addMessage('them', e.data);
    log('DC', `received: "${e.data}"`);
  };
}

function addMessage(from, text) {
  const el = document.createElement('div');
  el.className = `message ${from}`;
  const label = from === 'me' ? 'You' : 'Them';
  el.innerHTML = `<span class="who">${label}:</span>${escapeHtml(text)}`;
  messages.appendChild(el);
  messages.scrollTop = messages.scrollHeight;
}

function sendChat() {
  const text = chatInput.value.trim();
  if (!text || !dataChannel || dataChannel.readyState !== 'open') return;
  dataChannel.send(text);
  addMessage('me', text);
  log('DC', `sent: "${text}"`);
  chatInput.value = '';
}

sendBtn.addEventListener('click', sendChat);
chatInput.addEventListener('keypress', e => { if (e.key === 'Enter') sendChat(); });

// ============================================================
// Buttons
// ============================================================
startBtn.addEventListener('click', async () => {
  try {
    log('SYS', 'requesting camera + microphone…');
    localStream = await navigator.mediaDevices.getUserMedia({
      video: true, audio: true,
    });
    videoLocal.srcObject = localStream;
    log('SYS', 'got local stream', 'success');

    startBtn.disabled = true;
    callBtn.disabled = false;

    connectSignaling();
  } catch (err) {
    log('SYS', `getUserMedia failed: ${err.name} — ${err.message}`, 'error');
  }
});

callBtn.addEventListener('click', async () => {
  log('SYS', '═══ Initiating call (this tab is the CALLER) ═══', 'header');
  ensurePeerConnection();

  // Caller creates the data channel. The callee will receive it via ondatachannel.
  dataChannel = pc.createDataChannel('chat');
  wireDataChannel(dataChannel);
  log('DC', 'createDataChannel("chat")');

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  log('PC', `created + set local offer (${offer.sdp.length} bytes of SDP)`);
  signalingSend({ type: 'offer', sdp: offer });

  callBtn.disabled = true;
  hangupBtn.disabled = false;
});

hangupBtn.addEventListener('click', () => {
  log('SYS', 'hanging up', 'header');
  signalingSend({ type: 'bye' });
  teardown();
});

function teardown() {
  if (dataChannel) dataChannel.close();
  if (pc) pc.close();
  if (ws && ws.readyState === WebSocket.OPEN) ws.close();
  if (localStream) localStream.getTracks().forEach(t => t.stop());

  pc = null;
  dataChannel = null;
  ws = null;
  localStream = null;
  haveLocalTracksBeenAdded = false;

  videoLocal.srcObject = null;
  videoRemote.srcObject = null;
  stateEl.textContent = '—';

  startBtn.disabled = false;
  callBtn.disabled = true;
  hangupBtn.disabled = true;
  chatInput.disabled = true;
  sendBtn.disabled = true;

  log('SYS', 'cleanup done — reload the tab to go again');
}
