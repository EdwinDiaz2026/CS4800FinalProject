import {prepareMeeting} from './meeting-session.js';
import {CallPolling} from './call-polling.js';

const params = new URLSearchParams(location.search);
const room = params.get('room');
const query = selector => document.querySelector(selector);
const peers = new Map();
let stream;
let events;
let peerId;
let joined = false;
let moderatorToken;
let ended = false;
let generation = 0;
let signalQueue = Promise.resolve();
let statusTimer;
query('#call-title').textContent = params.get('title') || 'Meeting';
query('#call-name').value = params.get('name') || 'Guest';
const status = message => {
  query('#call-status').textContent = message;
};
const reportError = error => {
  if (ended) {
    return;
  }
  query('#call-error').textContent = error.message || String(error);
};

function endpoint(path) {
  return `/api/calls/${path}?${new URLSearchParams({
    room,
    peer: peerId,
    name: query('#call-name').value.trim() || 'Guest',
  })}`;
}

function stopMedia() {
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  query('#local-video').srcObject = null;
  query('#stop-preview').hidden = true;
}

async function prepareMedia() {
  stopMedia();
  const attempt = ++generation;
  const audio = query('#use-mic').checked;
  const video = query('#use-camera').checked;
  if (!audio && !video) {
    stream = new MediaStream();
  } else {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera and microphone require localhost or HTTPS.');
    }
    const acquired = await navigator.mediaDevices.getUserMedia({audio, video});
    if (attempt !== generation) {
      acquired.getTracks().forEach(track => track.stop());
      throw new Error('Joining was cancelled.');
    }
    stream = acquired;
  }
  query('#local-video').srcObject = stream;
  updateControls();
}

function updateControls() {
  const mic = stream?.getAudioTracks()[0];
  const camera = stream?.getVideoTracks()[0];
  query('#toggle-mic').disabled = !mic;
  query('#toggle-camera').disabled = !camera;
  query('#toggle-mic').textContent = mic?.enabled
    ? 'Mute microphone'
    : 'Unmute microphone';
  query('#toggle-camera').textContent = camera?.enabled
    ? 'Turn camera off'
    : 'Turn camera on';
  query('#local-label').textContent =
    `You${camera?.enabled ? '' : ' · camera off'}${mic?.enabled ? '' : ' · muted'}`;
}

async function signal(to, type, payload) {
  const response = await fetch(endpoint('signal'), {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({to, type, payload}),
  });
  if (!response.ok) {
    throw new Error(
      'Could not deliver a call signal. The participant may have left.',
    );
  }
}

function createPeer(id, name) {
  if (peers.has(id)) {
    return peers.get(id);
  }
  // STUN enables direct connections; TURN is an optional relay fallback.
  const connection = new RTCPeerConnection({
    iceServers: window.commonroomIceServers || [],
  });
  const tile = document.createElement('article');
  tile.className = 'call-tile';
  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;
  const label = document.createElement('span');
  label.textContent = `${name} · connecting`;
  tile.append(video, label);
  query('#call-grid').append(tile);
  const peer = {connection, tile, pending: []};
  peers.set(id, peer);
  for (const kind of ['audio', 'video']) {
    const track = stream.getTracks().find(item => item.kind === kind);
    if (track) {
      connection.addTrack(track, stream);
    } else {
      connection.addTransceiver(kind, {direction: 'recvonly'});
    }
  }
  connection.onicecandidate = event => {
    if (event.candidate && joined) {
      void signal(id, 'candidate', event.candidate.toJSON()).catch(reportError);
    }
  };
  connection.ontrack = event => {
    video.srcObject = event.streams[0] || new MediaStream([event.track]);
    void video.play().catch(() => {
      video.controls = true;
      reportError(
        new Error('Press Play on the participant video to enable sound.'),
      );
    });
  };
  connection.onconnectionstatechange = () => {
    label.textContent = `${name} · ${connection.connectionState}`;
    if (connection.connectionState === 'failed') {
      reportError(
        new Error(
          'Media connection failed. Leave and rejoin. Your network may block direct calls. Try another Wi-Fi network or mobile data, or ask the organizer for an external meeting link.',
        ),
      );
    }
  };
  return peer;
}

async function receiveSignal(message) {
  if (message.type === 'ended') {
    finishMeeting(message.reason);
    return;
  }
  if (!joined) {
    return;
  }
  if (message.type === 'welcome') {
    status('In meeting. Others can join using the same call link.');
    for (const remote of message.peers) {
      const {connection} = createPeer(remote.id, remote.name);
      await connection.setLocalDescription(await connection.createOffer());
      await signal(remote.id, 'offer', connection.localDescription);
    }
    return;
  }
  if (message.type === 'left') {
    const peer = peers.get(message.from);
    peer?.connection.close();
    peer?.tile.remove();
    peers.delete(message.from);
    return;
  }
  const peer = createPeer(message.from, message.name);
  const connection = peer.connection;
  if (message.type === 'candidate') {
    if (connection.remoteDescription) {
      await connection.addIceCandidate(message.payload);
    } else {
      peer.pending.push(message.payload);
    }
    return;
  }
  await connection.setRemoteDescription(message.payload);
  for (const candidate of peer.pending.splice(0)) {
    await connection.addIceCandidate(candidate);
  }
  if (message.type === 'offer') {
    await connection.setLocalDescription(await connection.createAnswer());
    await signal(message.from, 'answer', connection.localDescription);
  }
}

function leaveCall() {
  generation++;
  joined = false;
  events?.close();
  events = undefined;
  for (const peer of peers.values()) {
    peer.connection.close();
    peer.tile.remove();
  }
  peers.clear();
  stopMedia();
  clearInterval(statusTimer);
  query('#call-lobby').hidden = false;
  query('#call-controls').hidden = true;
  status('You left the meeting. Your camera and microphone are off.');
  updateControls();
}

async function joinCall() {
  if (ended) {
    return;
  }
  query('#call-error').textContent = '';
  query('#join-call').disabled = true;
  query('#preview-call').disabled = true;
  try {
    if (!room || !/^[a-zA-Z0-9:_-]{1,160}$/.test(room)) {
      throw new Error('This meeting link is invalid. Open it from Meetings.');
    }
    if (!window.RTCPeerConnection) {
      throw new Error('This browser does not support built-in calling.');
    }
    const meeting = await prepareMeeting(room, params.get('member') === '1');
    if (meeting.state === 'ended') {
      finishMeeting(meeting.reason);
      return;
    }
    moderatorToken = meeting.moderatorToken;
    query('#end-meeting').hidden = !moderatorToken;
    await prepareMedia();
    peerId = crypto.randomUUID();
    joined = true;
    query('#call-lobby').hidden = true;
    query('#call-controls').hidden = false;
    status('Connecting to meeting…');
    events =
      window.commonroomCallTransport === 'poll'
        ? new CallPolling(endpoint('events'))
        : new EventSource(endpoint('events'));
    const activeEvents = events;
    statusTimer = setInterval(async () => {
      try {
        const response = await fetch(endpoint('status'));
        const meeting = await response.json();
        if (events !== activeEvents) {
          return;
        }
        if (!response.ok) {
          leaveCall();
          reportError(
            new Error(
              meeting.message || 'Meeting access is no longer available.',
            ),
          );
        } else if (meeting.state === 'ended') {
          finishMeeting(meeting.reason);
        }
      } catch {
        // Signaling handles connection loss if this status check fails.
      }
    }, 10000);
    signalQueue = Promise.resolve();
    events.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.type === 'ended') {
        finishMeeting(message.reason);
        return;
      }
      signalQueue = signalQueue
        .then(() => {
          if (events === activeEvents) {
            return receiveSignal(message);
          }
        })
        .catch(reportError);
    };
    events.onerror = error => {
      if (ended || events !== activeEvents) {
        return;
      }
      leaveCall();
      reportError(
        new Error(
          error?.message ||
            'Call connection lost or room is full (8 participants maximum). Check your connection, then rejoin.',
        ),
      );
    };
  } catch (error) {
    leaveCall();
    reportError(
      new Error(
        `Could not join: ${error.message}${['NotAllowedError', 'NotFoundError'].includes(error.name) ? ' You can turn off camera/microphone and join to listen.' : ''}`,
      ),
    );
  } finally {
    query('#join-call').disabled = ended;
    query('#preview-call').disabled = ended;
  }
}

query('#join-call').onclick = joinCall;
query('#preview-call').onclick = async () => {
  query('#preview-call').disabled = true;
  query('#join-call').disabled = true;
  query('#call-error').textContent = '';
  try {
    await prepareMedia();
    query('#stop-preview').hidden = false;
    status('Preview ready. You have not joined the meeting yet.');
  } catch (error) {
    reportError(error);
  } finally {
    query('#preview-call').disabled = false;
    query('#join-call').disabled = false;
  }
};
query('#toggle-mic').onclick = () => {
  const track = stream?.getAudioTracks()[0];
  if (track) {
    track.enabled = !track.enabled;
  }
  updateControls();
};
query('#toggle-camera').onclick = () => {
  const track = stream?.getVideoTracks()[0];
  if (track) {
    track.enabled = !track.enabled;
  }
  updateControls();
};
query('#stop-preview').onclick = () => {
  generation++;
  stopMedia();
  updateControls();
  status('Preview stopped. Camera and microphone are off.');
};
query('#leave-call').onclick = leaveCall;
query('#copy-call').onclick = async () => {
  try {
    const link = new URL(location.href);
    link.searchParams.delete('name');
    link.searchParams.delete('member');
    await navigator.clipboard.writeText(link.href);
    status('Call link copied.');
  } catch {
    reportError(
      new Error('Clipboard unavailable. Copy the address from your browser.'),
    );
  }
};
window.addEventListener('pagehide', leaveCall);

function finishMeeting(reason) {
  ended = true;
  leaveCall();
  query('#call-lobby').hidden = true;
  query('#join-call').disabled = true;
  query('#preview-call').disabled = true;
  query('#call-error').textContent = '';
  status(
    reason === 'moderator'
      ? 'Meeting ended by a group moderator. Your camera and microphone are off.'
      : 'Meeting ended after 10 minutes with no participants.',
  );
}

query('#end-meeting').onclick = async () => {
  if (
    !joined ||
    !moderatorToken ||
    !window.confirm(
      'End this meeting for everyone? All participants will be disconnected and this meeting cannot be rejoined.',
    )
  ) {
    return;
  }
  query('#end-meeting').disabled = true;
  try {
    const response = await fetch(endpoint('end'), {
      method: 'POST',
      headers: {Authorization: `Bearer ${moderatorToken}`},
    });
    if (!response.ok) {
      throw new Error(
        'Could not end the meeting. Only group moderators can do this.',
      );
    }
    finishMeeting('moderator');
  } catch (error) {
    reportError(error);
  } finally {
    query('#end-meeting').disabled = false;
  }
};
