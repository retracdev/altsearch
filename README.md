# AltSearch

A Chrome extension for IT-managed browsers. When a user searches on an alternative search engine, AltSearch runs the same query on Google in a hidden background tab, waits for it to load, and closes it. The visit shows up in browser history and on the network, so the Google-based monitoring or filtering you already run sees it.

Users keep the freedom to pick their search engine. You keep the one place you already watch.

## How it works

1. A background service worker watches navigations for search URLs on supported engines (including single-page apps that change the URL without reloading).
2. It opens `https://www.google.com/search?q=<same query>` as an inactive tab in the user's own window, so nothing ever takes focus. On every platform.
3. While it loads, the tab shows the AltSearch icon and the title "AltSearch - Loading search". As soon as Google's HTML is parsed (typically well under a second) the real title is put back, so browser history records the real page name, and the tab closes 0.4 seconds later. Google has already received the request by then, which is what network filters and history see. A 3-second cap after the page starts loading, a 20-second failsafe and a periodic sweep guarantee the tab never lingers. The URL is never altered.

No settings, no popup, no options page, no per-engine toggle. The extension stores nothing and talks only to Google, to make that one search request. It needs permission for `www.google.com` only to apply the tab disguise.

## Supported engines

DuckDuckGo, Ecosia, Yahoo (incl. Japan), Bing, Brave Search, Startpage, Qwant, Yandex, Baidu, Mojeek, Kagi, AOL, Naver, Seznam, Swisscows, You.com and MetaGer. Edit [`extension/engines.js`](extension/engines.js) to add more. Google is intentionally not on the list.

Startpage submits searches by POST by default, so those searches are only mirrored when the query is in the URL.

## Install

For testing: open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the `extension` folder.

For rollout, force-install it through your admin console (Chrome Enterprise / Google Admin on Windows, macOS, Linux and ChromeOS) so users cannot disable it. Chromium-based browsers such as Edge also load it.

It does not run in Incognito (`"incognito": "not_allowed"`).

## Privacy

Each mirrored query is sent to Google, so treat it as monitored search data and disclose it in your acceptable-use policy.
