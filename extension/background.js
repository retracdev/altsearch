import { extractQuery } from "./engines.js";

// When the user searches on another engine, run the same search on Google in
// the background, wait for it to load (so it lands in browser history and on
// the network where existing monitoring sees it), then close it.
// Nothing is stored or sent anywhere other than that Google request.
//
// Windows / ChromeOS / Linux: a minimized, unfocused window.
// macOS: Chrome raises new windows regardless of focus hints, so we use an
// inactive tab in the user's own window instead, which can never take focus.

const GOOGLE_SEARCH = "https://www.google.com/search?q=";
const SETTLE_MS = 1500; // let Google finish loading/logging before we close
const FAILSAFE_MS = 20000; // never leave anything open longer than this
const DEDUPE_MS = 10000; // engines fire several navigation events per search

const recent = new Map(); // "tabId:query" -> timestamp
const ours = new Set(); // window ids we created (in-memory copy)

let isMac;
async function onMac() {
  if (isMac === undefined) isMac = (await chrome.runtime.getPlatformInfo()).os === "mac";
  return isMac;
}

// Entries are "w:<windowId>" or "t:<tabId>", kept in session storage so a
// suspended service worker can still clean up.
async function track(entry) {
  const { items = [] } = await chrome.storage.session.get("items");
  await chrome.storage.session.set({ items: [...new Set([...items, entry])] });
  chrome.alarms.create("sweep", { delayInMinutes: 1 });
}

async function dispose(entry) {
  const id = Number(entry.slice(2));
  try {
    if (entry[0] === "w") {
      ours.delete(id);
      await chrome.windows.remove(id);
    } else {
      await chrome.tabs.remove(id);
    }
  } catch {
    // already closed
  }
  const { items = [] } = await chrome.storage.session.get("items");
  await chrome.storage.session.set({ items: items.filter((x) => x !== entry) });
}

// Safety net in case the service worker was suspended before cleanup ran.
async function sweep() {
  const { items = [] } = await chrome.storage.session.get("items");
  await Promise.all(items.map(dispose));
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

// Opens the Google search out of sight; returns { tabId, entry }.
async function openHidden(url, originWindowId) {
  if ((await onMac()) && originWindowId != null) {
    const tab = await chrome.tabs.create({ url, active: false, windowId: originWindowId });
    const entry = `t:${tab.id}`;
    await track(entry);
    return { tabId: tab.id, entry };
  }
  const win = await createHiddenWindow(url);
  ours.add(win.id);
  const entry = `w:${win.id}`;
  await track(entry);
  refocus(originWindowId);
  return { tabId: win.tabs?.[0]?.id, entry };
}

async function mirror(query, originWindowId) {
  const { tabId, entry } = await openHidden(GOOGLE_SEARCH + encodeURIComponent(query), originWindowId);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    chrome.tabs.onUpdated.removeListener(onUpdated);
    dispose(entry).then(() => entry[0] === "w" && refocus(originWindowId));
  };
  const onUpdated = (id, info) => {
    if (id === tabId && info.status === "complete") {
      if (entry[0] === "w") refocus(originWindowId);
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
  if (ours.has(originWindowId)) return;

  mirror(query, originWindowId).catch(() => {});
}

// Full page loads, plus single-page-app searches (DuckDuckGo, Brave, ...)
// that change the URL without reloading.
chrome.webNavigation.onCommitted.addListener(handle);
chrome.webNavigation.onHistoryStateUpdated.addListener(handle);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(handle);
