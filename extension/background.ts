/**
 * MeetMind Background Service Worker
 *
 * Responsibilities:
 * - Detect active Google Meet / Zoom tabs
 * - Maintain WebSocket connection to the desktop app
 * - Relay messages between content scripts and the desktop app
 * - Manage extension badge state
 */

const WS_PORT_START = 39842;
const WS_PORT_RANGE = 11;   // try 39842–39852 (desktop app uses first free port)
const HEARTBEAT_INTERVAL_MS = 10000;
const RECONNECT_DELAY_MS = 5000;

let ws: WebSocket | null = null;
let wsConnected = false;
let reconnectTimer: number | undefined;
let heartbeatTimer: number | undefined;
let activeMeetingTabId: number | null = null;
let currentPort = WS_PORT_START;

// ── WebSocket ─────────────────────────────────────────────────────────────────

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  try {
    ws = new WebSocket(`ws://127.0.0.1:${currentPort}`);
  } catch {
    tryNextPort();
    return;
  }

  ws.onopen = () => {
    wsConnected = true;
    clearTimeout(reconnectTimer);
    console.log('[MeetMind] Connected to desktop app');
    updateBadge('connected');
    startHeartbeat();

    // Notify all active meeting tabs
    if (activeMeetingTabId) {
      sendToContentScript(activeMeetingTabId, { type: 'WS_CONNECTED' });
    }
  };

  ws.onmessage = (event: MessageEvent<unknown>) => {
    try {
      const msg = parseDesktopMessage(event.data);
      if (msg) handleDesktopMessage(msg);
    } catch {
      // ignore parse errors
    }
  };

  ws.onerror = () => {
    wsConnected = false;
  };

  ws.onclose = () => {
    const wasConnected = wsConnected;
    wsConnected = false;
    stopHeartbeat();
    updateBadge('disconnected');

    if (activeMeetingTabId) {
      sendToContentScript(activeMeetingTabId, { type: 'APP_OFFLINE' });
    }

    if (wasConnected) {
      currentPort = WS_PORT_START;
      scheduleReconnect();
    } else {
      tryNextPort();
    }
  };
}

function tryNextPort() {
  const nextPort = currentPort + 1;
  if (nextPort < WS_PORT_START + WS_PORT_RANGE) {
    currentPort = nextPort;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectWebSocket, 800);
  } else {
    currentPort = WS_PORT_START;
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectWebSocket, RECONNECT_DELAY_MS);
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'APP_STATUS' }));
    } else {
      connectWebSocket();
    }
  }, HEARTBEAT_INTERVAL_MS);
}

function stopHeartbeat() {
  clearInterval(heartbeatTimer);
}

/** Checks a WebSocket frame from the desktop app (see DesktopToExtensionMessage). Throws on bad JSON. */
function parseDesktopMessage(data: unknown): DesktopToExtensionMessage | null {
  if (typeof data !== 'string') return null;
  const raw: unknown = JSON.parse(data);
  if (typeof raw !== 'object' || raw === null) return null;
  const msg = raw as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

  switch (msg.type) {
    case 'APP_STATUS':
      return { type: 'APP_STATUS', recording: !!msg.recording, paused: !!msg.paused, sessionId: text(msg.sessionId) };
    case 'RECORDING_STARTED':
    case 'RECORDING_PAUSED':
    case 'RECORDING_RESUMED':
    case 'RECORDING_STOPPED':
      return { type: msg.type, sessionId: text(msg.sessionId) };
    case 'PROCESSING_PROGRESS':
      return {
        type: 'PROCESSING_PROGRESS',
        stage: text(msg.stage),
        percent: typeof msg.percent === 'number' ? msg.percent : undefined,
        sessionId: text(msg.sessionId),
      };
    case 'PROCESSING_COMPLETE':
      return {
        type: 'PROCESSING_COMPLETE',
        notionUrl: typeof msg.notionUrl === 'string' ? msg.notionUrl : null,
        sessionId: text(msg.sessionId),
      };
    case 'PROCESSING_ERROR':
      return { type: 'PROCESSING_ERROR', error: text(msg.error), sessionId: text(msg.sessionId) };
    default:
      return null;
  }
}

function sendToDesktop(message: ExtensionToDesktopMessage) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
    return true;
  }
  return false;
}

let pendingOpenAppTabId: number | null = null;
let launchRetryTimer: number | undefined;

const HTTP_PROBE_TIMEOUT_MS = 200;

async function probePort(port: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/open`, {
      method: 'GET',
      signal: controller.signal,
    });
    return res.ok ? port : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Probe every candidate port in parallel with a short per-request timeout,
// so a closed/hung port never stalls the whole check.
async function tryHttpOpenApp() {
  const ports = Array.from({ length: WS_PORT_RANGE }, (_, i) => WS_PORT_START + i);
  const results = await Promise.all(ports.map(probePort));
  const found = results.find((p) => p != null);
  if (found != null) {
    currentPort = found;
    return true;
  }
  return false;
}

function openProtocolBridgeTab() {
  const openPage = chrome.runtime.getURL('open-app.html');

  chrome.tabs.create({ url: openPage, active: true }, (tab) => {
    if (chrome.runtime.lastError) {
      console.warn('[MeetMind] Failed to open app bridge tab:', chrome.runtime.lastError.message);
      return;
    }
    if (tab?.id != null) {
      pendingOpenAppTabId = tab.id;
    }
  });
}

function launchDesktopApp() {
  // Open the bridge tab immediately — don't make the user wait on any network
  // probe first. If the app turns out to already be running (rare: tray app
  // up but our WebSocket never reconnected), we raise it over HTTP and close
  // the bridge tab right after, in parallel.
  openProtocolBridgeTab();

  tryHttpOpenApp().then((raised) => {
    if (raised) {
      console.log('[MeetMind] Raised desktop app via HTTP /open');
      closeOpenAppTab();
      connectWebSocket();
    }
  });

  // App may take a moment to start — keep trying the WebSocket.
  let attempts = 0;
  clearInterval(launchRetryTimer);
  launchRetryTimer = setInterval(() => {
    attempts += 1;
    if (wsConnected || attempts >= 24) {
      clearInterval(launchRetryTimer);
      launchRetryTimer = undefined;
      return;
    }
    connectWebSocket();
  }, 500);
}

function closeOpenAppTab() {
  if (pendingOpenAppTabId == null) return;
  const tabId = pendingOpenAppTabId;
  pendingOpenAppTabId = null;
  chrome.tabs.remove(tabId).catch(() => {});
}

// ── Handle messages from desktop app ─────────────────────────────────────────

function handleDesktopMessage(msg: DesktopToExtensionMessage) {
  console.log('[MeetMind] Desktop message:', forLog(msg.type));

  switch (msg.type) {
    case 'APP_STATUS':
      updateBadge('connected');
      if (activeMeetingTabId) {
        sendToContentScript(activeMeetingTabId, { type: 'APP_STATUS', recording: msg.recording, paused: msg.paused });
      }
      break;

    case 'RECORDING_STARTED':
    case 'RECORDING_PAUSED':
    case 'RECORDING_RESUMED':
      updateBadge('recording');
      if (activeMeetingTabId) {
        sendToContentScript(activeMeetingTabId, {
          type: 'UPDATE_OVERLAY',
          state: 'RECORDING',
          paused: msg.type === 'RECORDING_PAUSED',
          sessionId: msg.sessionId,
        });
      }
      break;

    case 'RECORDING_STOPPED':
      updateBadge('connected');
      if (activeMeetingTabId) {
        sendToContentScript(activeMeetingTabId, {
          type: 'UPDATE_OVERLAY',
          state: 'PROCESSING',
        });
      }
      break;

    case 'PROCESSING_PROGRESS':
      if (activeMeetingTabId) {
        sendToContentScript(activeMeetingTabId, {
          type: 'UPDATE_OVERLAY',
          state: 'PROCESSING',
          stage: msg.stage,
          percent: msg.percent,
        });
      }
      break;

    case 'PROCESSING_COMPLETE':
      if (activeMeetingTabId) {
        sendToContentScript(activeMeetingTabId, {
          type: 'UPDATE_OVERLAY',
          state: 'COMPLETE',
          notionUrl: msg.notionUrl,
          sessionId: msg.sessionId,
        });
      }
      break;

    case 'PROCESSING_ERROR':
      if (activeMeetingTabId) {
        sendToContentScript(activeMeetingTabId, {
          type: 'UPDATE_OVERLAY',
          state: 'ERROR',
          error: msg.error,
        });
      }
      break;
  }
}

// ── Badge management ──────────────────────────────────────────────────────────

type BadgeState = 'connected' | 'disconnected' | 'recording' | 'meeting';

function updateBadge(state: BadgeState) {
  const badges: Record<BadgeState, { text: string; color: string; title: string }> = {
    connected:    { text: '',   color: '#22c55e', title: 'MeetMind — Connected'     },
    disconnected: { text: '!',  color: '#6b7280', title: 'MeetMind — App not running' },
    recording:    { text: 'REC', color: '#ef4444', title: 'MeetMind — Recording'    },
    meeting:      { text: '●',  color: '#22c55e', title: 'MeetMind — Meeting detected' },
  };

  const b = badges[state];
  chrome.action.setBadgeText({ text: b.text });
  chrome.action.setBadgeBackgroundColor({ color: b.color });
  chrome.action.setTitle({ title: b.title });
}

// ── Tab detection ─────────────────────────────────────────────────────────────

// The meeting platform of a tab URL, decided by its parsed host (a substring test would also match
// e.g. https://example.com/?meet.google.com/), or null when the tab isn't a meeting.
function meetingPlatform(url: string | undefined): 'Google Meet' | 'Zoom' | null {
  if (!url) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname;
  if (host === 'meet.google.com') return 'Google Meet';
  if ((host === 'zoom.us' || host.endsWith('.zoom.us')) && /^\/(wc|j)\/\d+/.test(parsed.pathname)) return 'Zoom';
  return null;
}

// Text from a tab or the desktop app, made safe for one log line (a line break could fake an entry).
function forLog(value: string) {
  return value.replace(/[\r\n]+/g, ' ');
}

function sendToContentScript(tabId: number, message: BackgroundToContentMessage) {
  chrome.tabs.sendMessage(tabId, message).catch(() => {
    // Tab may have been closed or content script not ready
  });
}

// Tab updated
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;

  const url = tab.url;
  const platform = meetingPlatform(url);
  if (url && platform) {
    activeMeetingTabId = tabId;

    console.log('[MeetMind] Meeting detected:', forLog(url));
    updateBadge(wsConnected ? 'meeting' : 'disconnected');

    // Connect to desktop app if not already
    connectWebSocket();

    // Notify desktop
    sendToDesktop({
      type: 'MEETING_DETECTED',
      url,
      title: tab.title || platform,
      platform,
    });

    // Inject overlay into the meeting tab
    setTimeout(() => {
      sendToContentScript(tabId, {
        type: 'INJECT_OVERLAY',
        meetingUrl: url,
        meetingTitle: tab.title || platform,
        appConnected: wsConnected,
      });
    }, 2000); // Wait for meeting UI to load

  } else if (tabId === activeMeetingTabId) {
    // Meeting tab navigated away
    activeMeetingTabId = null;
    sendToDesktop({ type: 'MEETING_ENDED' });
    updateBadge(wsConnected ? 'connected' : 'disconnected');
  }
});

// Tab closed
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeMeetingTabId) {
    activeMeetingTabId = null;
    sendToDesktop({ type: 'MEETING_ENDED' });
    updateBadge(wsConnected ? 'connected' : 'disconnected');
  }
});

/** Checks a chrome.runtime message from a content script, popup or the bridge page. */
function parseBackgroundRequest(message: unknown): BackgroundRequest | null {
  if (typeof message !== 'object' || message === null) return null;
  const msg = message as Record<string, unknown>;

  switch (msg.type) {
    case 'START_RECORDING':
      return {
        type: 'START_RECORDING',
        meetingUrl: typeof msg.meetingUrl === 'string' ? msg.meetingUrl : '',
        meetingTitle: typeof msg.meetingTitle === 'string' ? msg.meetingTitle : '',
      };
    case 'STOP_RECORDING':
    case 'GET_STATUS':
    case 'OPEN_APP':
    case 'CLOSE_OPEN_APP_TAB':
      return { type: msg.type };
    default:
      return null;
  }
}

// Messages from content script / overlay
chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = parseBackgroundRequest(message);
  if (!request) return true;
  console.log('[MeetMind] Content message:', request.type);

  switch (request.type) {
    case 'START_RECORDING': {
      const sent = sendToDesktop({
        type: 'START_RECORDING',
        meetingUrl:   request.meetingUrl,
        meetingTitle: request.meetingTitle,
      });
      const response: StartRecordingResponse = { success: sent, wsConnected };
      sendResponse(response);
      break;
    }

    case 'STOP_RECORDING': {
      const sent = sendToDesktop({ type: 'STOP_RECORDING' });
      const response: SuccessResponse = { success: sent };
      sendResponse(response);
      break;
    }

    case 'GET_STATUS': {
      const response: GetStatusResponse = { wsConnected, activeMeetingTabId };
      sendResponse(response);
      break;
    }

    case 'OPEN_APP': {
      if (wsConnected) {
        const sent = sendToDesktop({ type: 'SHOW_WINDOW' });
        // Also try protocol in case the socket is stale / window is hard to raise.
        if (!sent) launchDesktopApp();
      } else {
        launchDesktopApp();
      }
      const response: SuccessResponse = { success: true };
      sendResponse(response);
      break;
    }

    case 'CLOSE_OPEN_APP_TAB': {
      closeOpenAppTab();
      const response: SuccessResponse = { success: true };
      sendResponse(response);
      break;
    }
  }

  return true; // Keep message channel open for async response
});

// Initialize on service worker start
connectWebSocket();
updateBadge('disconnected');
