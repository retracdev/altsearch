import { extractQuery } from "./engines.js";

// When the user searches on another engine, run the same search on Google in a
// minimized background window, wait for it to load (so it lands in browser
// history and on the network where existing monitoring sees it), then close it.
// Nothing is stored or sent anywhere other than that Google request.

const GOOGLE_SEARCH = "https://www.google.com/search?q=";
const SETTLE_MS = 1500; // let Google finish loading/logging before we close
const FAILSAFE_MS = 20000; // never leave a window open longer than this
const DEDUPE_MS = 10000; // engines fire several navigation events per search

const recent = new Map(); // "tabId:query" -> timestamp
const pending = new Set(); // ids of windows we created (in-memory copy)

async function trackWindow(id) {
  pending.add(id);
  const { ids = [] } = await chrome.storage.session.get("ids");
  await chrome.storage.session.set({ ids: [...new Set([...ids, id])] });
  chrome.alarms.create("sweep", { delayInMinutes: 1 });
}

async function closeWindow(id) {
  pending.delete(id);
  try {
    await chrome.windows.remove(id);
  } catch {
    // already closed
  }
  const { ids = [] } = await chrome.storage.session.get("ids");
  await chrome.storage.session.set({ ids: ids.filter((x) => x !== id) });
}

// Safety net in case the service worker was suspended before cleanup ran.
async function sweep() {
  const { ids = [] } = await chrome.storage.session.get("ids");
  await Promise.all(ids.map(closeWindow));
}
chrome.alarms.onAlarm.addListener((alarm) => alarm.name === "sweep" && sweep());
chrome.runtime.onStartup.addListener(sweep);

async function createHiddenWindow(url) {
  let win;
  try {
    win = await chrome.windows.create({ url, focused: false, state: "minimized" });
  } catch {
    // Some platforms (e.g. certain ChromeOS builds) reject minimized creation.
    win = await chrome.windows.create({ url, focused: false });
  }
  // Some platforms ignore the requested state at creation; force it.
  if (win.state !== "minimized") {
    await chrome.windows.update(win.id, { state: "minimized", focused: false }).catch(() => {});
  }
  return win;
}

// Keep the user's window in front, retrying briefly because some platforms
// raise the new window a moment after it is created or closed.
function refocus(windowId) {
  if (windowId == null) return;
  const go = () => chrome.windows.update(windowId, { focused: true }).catch(() => {});
  go();
  setTimeout(go, 150);
  setTimeout(go, 500);
}

async function mirror(query, originWindowId) {
  const win = await createHiddenWindow(GOOGLE_SEARCH + encodeURIComponent(query));
  const tabId = win.tabs?.[0]?.id;
  await trackWindow(win.id);

  refocus(originWindowId);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    chrome.tabs.onUpdated.removeListener(onUpdated);
    closeWindow(win.id).then(() => refocus(originWindowId));
  };
  const onUpdated = (id, info) => {
    if (id === tabId && info.status === "complete") {
      refocus(originWindowId);
      setTimeout(finish, SETTLE_MS);
    }
  };
  chrome.tabs.onUpdated.addListener(onUpdated);
  setTimeout(finish, FAILSAFE_MS);
}

async function handle(details) {
  if (details.frameId !== 0) return;
  const query = extractQuery(details.url);
  if (!query) return;

  const now = Date.now();
  const key = `${details.tabId}:${query}`;
  for (const [k, t] of recent) if (now - t > DEDUPE_MS) recent.delete(k);
  if (recent.has(key)) return;
  recent.set(key, now);

  let originWindowId;
  try {
    originWindowId = (await chrome.tabs.get(details.tabId)).windowId;
  } catch {
    // tab vanished; mirror anyway
  }
  // Never react to our own background windows.
  if (pending.has(originWindowId)) return;

  mirror(query, originWindowId).catch(() => {});
}

// Full page loads, plus single-page-app searches (DuckDuckGo, Brave, ...)
// that change the URL without reloading.
chrome.webNavigation.onCommitted.addListener(handle);
chrome.webNavigation.onHistoryStateUpdated.addListener(handle);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(handle);
