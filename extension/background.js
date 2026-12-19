import { extractQuery } from "./engines.js";

// When the user searches on another engine, run the same search on Google in
// an inactive background tab of the same window, wait for it to load (so it
// lands in browser history and on the network where existing monitoring sees
// it), then close it. Nothing is stored or sent anywhere other than that
// Google request.
//
// While it loads the tab is disguised as "AltSearch - Loading search" with the
// AltSearch icon. Just before closing, the real page title is put back so the
// history entry carries Google's real title. The URL is never altered.

const GOOGLE_SEARCH = "https://www.google.com/search?q=";
const MASK_TITLE = "AltSearch - Loading search";
const CLOSE_AFTER_DOM_MS = 400; // after the real title is restored: close the tab
const MAX_AFTER_COMMIT_MS = 3000; // hard cap once Google has answered
const FAILSAFE_MS = 20000; // never leave a tab open longer than this (e.g. offline)
const DEDUPE_MS = 10000; // engines fire several navigation events per search

const recent = new Map(); // "tabId:query" -> timestamp
const ours = new Set(); // tab ids we created (in-memory copy)
const jobs = new Map(); // tab id -> { finish, capped }

// Tab ids are kept in session storage so a suspended service worker can still
// clean up after itself.
async function track(id) {
  ours.add(id);
  const { ids = [] } = await chrome.storage.session.get("ids");
  await chrome.storage.session.set({ ids: [...new Set([...ids, id])] });
  chrome.alarms.create("sweep", { delayInMinutes: 1 });
}

async function dispose(id) {
  ours.delete(id);
  await chrome.tabs.remove(id).catch(() => {});
  const { ids = [] } = await chrome.storage.session.get("ids");
  await chrome.storage.session.set({ ids: ids.filter((x) => x !== id) });
}

async function sweep() {
  const { ids = [] } = await chrome.storage.session.get("ids");
  await Promise.all(ids.map(dispose));
}
chrome.alarms.onAlarm.addListener((alarm) => alarm.name === "sweep" && sweep());
chrome.runtime.onStartup.addListener(sweep);

// --- Disguise (runs inside the Google tab; must be self-contained) ----------

function mask(title, iconUrl) {
  const st = (window.__altsearch = { real: "", saved: [], observer: null });
  const apply = () => {
    if (document.title && document.title !== title) st.real = document.title;
    if (document.title !== title) document.title = title;

    const head = document.head;
    if (!head) return;
    for (const link of head.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"]')) {
      if (link.dataset.altsearch) continue;
      st.saved.push(link.cloneNode(true));
      link.remove();
    }
    if (!head.querySelector("link[data-altsearch]")) {
      const link = document.createElement("link");
      link.rel = "icon";
      link.href = iconUrl;
      link.dataset.altsearch = "1";
      head.appendChild(link);
    }
  };
  st.observer = new MutationObserver(apply);
  st.observer.observe(document, { childList: true, subtree: true, characterData: true });
  apply();
}

function unmask() {
  const st = window.__altsearch;
  if (!st) return;
  st.observer?.disconnect();
  for (const link of document.querySelectorAll("link[data-altsearch]")) link.remove();
  for (const link of st.saved) document.head?.appendChild(link);
  if (st.real) document.title = st.real;
  window.__altsearch = undefined;
}

const run = (tabId, func, args = []) =>
  chrome.scripting
    .executeScript({ target: { tabId }, func, args, injectImmediately: true })
    .catch(() => {});

// Apply the disguise as soon as our Google tab starts loading. By the time the
// navigation commits, Google has received the request, so the search is already
// visible to network filters and history; the cap below closes the tab even if
// the rest of the page is slow.
chrome.webNavigation.onCommitted.addListener((details) => {
  const job = jobs.get(details.tabId);
  if (details.frameId !== 0 || !job) return;
  run(details.tabId, mask, [MASK_TITLE, chrome.runtime.getURL("icons/32.png")]);
  if (!job.capped) {
    job.capped = true;
    setTimeout(job.finish, MAX_AFTER_COMMIT_MS);
  }
});

// Once the HTML is parsed Google's real <title> exists: restore it so history
// records the real page name, then close right away.
chrome.webNavigation.onDOMContentLoaded.addListener((details) => {
  const job = jobs.get(details.tabId);
  if (details.frameId !== 0 || !job) return;
  run(details.tabId, unmask).then(() => setTimeout(job.finish, CLOSE_AFTER_DOM_MS));
});

// --- Mirroring ---------------------------------------------------------------

async function openHidden(url, windowId) {
  let tab;
  try {
    tab = await chrome.tabs.create({ url, active: false, windowId });
  } catch {
    // The origin window may be gone or not a normal window; use any window.
    tab = await chrome.tabs.create({ url, active: false });
  }
  track(tab.id).catch(() => {}); // don't delay registering the job below
  return tab.id;
}

async function mirror(query, windowId) {
  const tabId = await openHidden(GOOGLE_SEARCH + encodeURIComponent(query), windowId);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    jobs.delete(tabId);
    dispose(tabId);
  };
  jobs.set(tabId, { finish, capped: false });
  setTimeout(finish, FAILSAFE_MS);
}

async function handle(details) {
  if (details.frameId !== 0 || ours.has(details.tabId)) return;
  const query = extractQuery(details.url);
  if (!query) return;

  const now = Date.now();
  const key = `${details.tabId}:${query}`;
  for (const [k, t] of recent) if (now - t > DEDUPE_MS) recent.delete(k);
  if (recent.has(key)) return;
  recent.set(key, now);

  let windowId;
  try {
    windowId = (await chrome.tabs.get(details.tabId)).windowId;
  } catch {
    // tab vanished; mirror anyway
  }
  mirror(query, windowId).catch(() => {});
}

// Full page loads, plus single-page-app searches (DuckDuckGo, Brave, ...)
// that change the URL without reloading.
chrome.webNavigation.onCommitted.addListener(handle);
chrome.webNavigation.onHistoryStateUpdated.addListener(handle);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(handle);
