// ============================================================
// WebRTC Loopback Demo
//
// In a real app, peers live on different devices and exchange
// messages (SDP + ICE candidates) through a SIGNALING SERVER
// (usually a WebSocket).
//
// In THIS demo, both peers live in the same browser tab, so we
// "cheat" by calling methods on the other peer directly.
// The comments call out where a real signaling hop would go.
// ============================================================

// ---- DOM references ----
const videoA = document.getElementById('videoA');
const videoB = document.getElementById('videoB');
const startBtn = document.getElementById('startBtn');
const callBtn = document.getElementById('callBtn');
const hangupBtn = document.getElementById('hangupBtn');
const stateA = document.getElementById('stateA');
const stateB = document.getElementById('stateB');
const chatInputA = document.getElementById('chatInputA');
const chatInputB = document.getElementById('chatInputB');
const sendBtnA = document.getElementById('sendBtnA');
const sendBtnB = document.getElementById('sendBtnB');
const messages = document.getElementById('messages');
const eventLog = document.getElementById('eventLog');

// ---- State ----
let localStream = null;
let peerA = null;
let peerB = null;
let dataChannelA = null;   // created by A
let dataChannelB = null;   // received by B

// ---- WebRTC config ----
// A STUN server isn't strictly needed for loopback (both peers are on the
// same machine), but we include it so the config matches a real app.
const config = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

// ---- Logging helpers ----
function log(who, message, type = 'info') {
  const entry = document.createElement('div');
  entry.className = `log-entry log-${type}`;
  const time = new Date().toLocaleTimeString();
  entry.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-who ${who}">${who}</span>
    <span class="log-msg">${escapeHtml(message)}</span>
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
// STEP 1: Get the user's camera + mic
// ============================================================
startBtn.addEventListener('click', async () => {
  try {
    log('SYS', 'Requesting camera + microphone access…');
    localStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    videoA.srcObject = localStream;
    const tracks = localStream.getTracks().map(t => t.kind).join(', ');
    log('SYS', `getUserMedia ok — got tracks: ${tracks}`, 'success');
    startBtn.disabled = true;
    callBtn.disabled = false;
  } catch (err) {
    log('SYS', `getUserMedia failed: ${err.name} — ${err.message}`, 'error');
  }
});

// ============================================================
// STEP 2: The handshake — create both peers and connect them
// ============================================================
callBtn.addEventListener('click', async () => {
  log('SYS', '═══ Starting WebRTC handshake ═══', 'header');

  // ---- Create the two peer connections ----
  peerA = new RTCPeerConnection(config);
  peerB = new RTCPeerConnection(config);
  log('A', 'new RTCPeerConnection()');
  log('B', 'new RTCPeerConnection()');

  // ---- ICE candidate exchange ----
  // Every time a peer discovers a possible network address, it emits an
  // "icecandidate" event. In a real app you'd send this over your signaling
  // channel. Here we just hand it straight to the other peer.
  peerA.onicecandidate = (e) => {
    if (e.candidate) {
      log('A', `ICE candidate → sending to B (${e.candidate.candidate.slice(0, 60)}…)`);
      peerB.addIceCandidate(e.candidate).catch(err =>
        log('B', `addIceCandidate error: ${err.message}`, 'error'));
    } else {
      log('A', 'ICE gathering complete (null candidate received)');
    }
  };
  peerB.onicecandidate = (e) => {
    if (e.candidate) {
      log('B', `ICE candidate → sending to A (${e.candidate.candidate.slice(0, 60)}…)`);
      peerA.addIceCandidate(e.candidate).catch(err =>
        log('A', `addIceCandidate error: ${err.message}`, 'error'));
    } else {
      log('B', 'ICE gathering complete (null candidate received)');
    }
  };

  // ---- Connection-state events (useful for UI feedback) ----
  peerA.onconnectionstatechange = () => {
    stateA.textContent = peerA.connectionState;
    log('A', `connectionState → ${peerA.connectionState}`,
      peerA.connectionState === 'connected' ? 'success' : 'info');
  };
  peerB.onconnectionstatechange = () => {
    stateB.textContent = peerB.connectionState;
    log('B', `connectionState → ${peerB.connectionState}`,
      peerB.connectionState === 'connected' ? 'success' : 'info');
  };

  // ---- When B receives tracks from A, display them ----
  peerB.ontrack = (e) => {
    log('B', `ontrack — received ${e.track.kind} track from A`, 'success');
    videoB.srcObject = e.streams[0];
  };

  // ---- Add local tracks to peer A ----
  // These tracks will flow A → B once the connection is up.
  localStream.getTracks().forEach(track => {
    peerA.addTrack(track, localStream);
    log('A', `addTrack(${track.kind})`);
  });

  // ---- Data channel: create on A, B will receive it ----
  dataChannelA = peerA.createDataChannel('chat');
  log('A', 'createDataChannel("chat")');
  wireDataChannel(dataChannelA, 'A');

  peerB.ondatachannel = (e) => {
    log('B', `ondatachannel — label="${e.channel.label}"`, 'success');
    dataChannelB = e.channel;
    wireDataChannel(dataChannelB, 'B');
  };

  // ---- The famous Offer / Answer dance ----
  log('SYS', '── Offer/Answer phase ──', 'header');

  log('A', 'createOffer()…');
  const offer = await peerA.createOffer();
  log('A', `setLocalDescription(offer)  [${offer.sdp.length} bytes of SDP]`);
  await peerA.setLocalDescription(offer);

  log('SYS', '→ (signaling hop) A sends offer to B');
  log('B', 'setRemoteDescription(offer)');
  await peerB.setRemoteDescription(offer);

  log('B', 'createAnswer()…');
  const answer = await peerB.createAnswer();
  log('B', `setLocalDescription(answer) [${answer.sdp.length} bytes of SDP]`);
  await peerB.setLocalDescription(answer);

  log('SYS', '→ (signaling hop) B sends answer back to A');
  log('A', 'setRemoteDescription(answer)');
  await peerA.setRemoteDescription(answer);

  log('SYS', '── Handshake done. ICE candidates now flowing, watch connectionState ──', 'header');

  callBtn.disabled = true;
  hangupBtn.disabled = false;
});

// ============================================================
// Data channel plumbing (open/close/message)
// ============================================================
function wireDataChannel(dc, who) {
  dc.onopen = () => {
    log(who, `dataChannel.onopen — ready to send/receive`, 'success');
    enableChatUI();
  };
  dc.onclose = () => log(who, 'dataChannel.onclose');
  dc.onerror = (e) => log(who, `dataChannel.onerror: ${e.error?.message || e}`, 'error');
  dc.onmessage = (e) => {
    // Messages received by X are shown attributed to the OTHER peer.
    const from = who === 'A' ? 'B' : 'A';
    addMessage(from, e.data);
    log(who, `received message: "${e.data}"`);
  };
}

function enableChatUI() {
  if (dataChannelA?.readyState === 'open') {
    chatInputA.disabled = false;
    sendBtnA.disabled = false;
  }
  if (dataChannelB?.readyState === 'open') {
    chatInputB.disabled = false;
    sendBtnB.disabled = false;
  }
}

function addMessage(who, text) {
  const msg = document.createElement('div');
  msg.className = `message ${who.toLowerCase()}`;
  msg.innerHTML = `<span class="who">${who}:</span>${escapeHtml(text)}`;
  messages.appendChild(msg);
  messages.scrollTop = messages.scrollHeight;
}

function sendFrom(who) {
  const input = who === 'A' ? chatInputA : chatInputB;
  const dc = who === 'A' ? dataChannelA : dataChannelB;
  const text = input.value.trim();
  if (!text || !dc || dc.readyState !== 'open') return;
  dc.send(text);
  addMessage(who, text);
  log(who, `sent message: "${text}"`);
  input.value = '';
}

sendBtnA.addEventListener('click', () => sendFrom('A'));
sendBtnB.addEventListener('click', () => sendFrom('B'));
chatInputA.addEventListener('keypress', e => { if (e.key === 'Enter') sendFrom('A'); });
chatInputB.addEventListener('keypress', e => { if (e.key === 'Enter') sendFrom('B'); });

// ============================================================
// STEP 3: Hang up — close everything cleanly
// ============================================================
hangupBtn.addEventListener('click', () => {
  log('SYS', 'Hanging up — closing peer connections and stopping tracks', 'header');
  if (dataChannelA) dataChannelA.close();
  if (dataChannelB) dataChannelB.close();
  if (peerA) peerA.close();
  if (peerB) peerB.close();
  if (localStream) localStream.getTracks().forEach(t => t.stop());

  peerA = peerB = null;
  dataChannelA = dataChannelB = null;
  localStream = null;
  videoA.srcObject = null;
  videoB.srcObject = null;
  stateA.textContent = '—';
  stateB.textContent = '—';

  startBtn.disabled = false;
  callBtn.disabled = true;
  hangupBtn.disabled = true;
  chatInputA.disabled = chatInputB.disabled = true;
  sendBtnA.disabled = sendBtnB.disabled = true;

  log('SYS', 'Cleanup complete. Click "Start Camera" to go again.');
});
