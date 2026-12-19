// Popular search engines AltSearch recognises. Google is deliberately absent.
//   hosts: matched as the exact host or any subdomain of it
//   path:  required URL path prefix, or a list of prefixes (omit to accept any path)
//   param: query-string parameter(s) holding the search terms
export const ENGINES = [
  { name: "DuckDuckGo", hosts: ["duckduckgo.com"], param: ["q"] },
  { name: "Ecosia", hosts: ["ecosia.org"], path: "/search", param: ["q"] },
  { name: "Yahoo", hosts: ["search.yahoo.com", "search.yahoo.co.jp"], path: ["/search", "/yhs/search"], param: ["p"] },
  { name: "Bing", hosts: ["bing.com"], path: "/search", param: ["q"] },
  { name: "Brave Search", hosts: ["search.brave.com"], path: "/search", param: ["q"] },
  { name: "Startpage", hosts: ["startpage.com"], path: "/", param: ["query", "q"] },
  { name: "Qwant", hosts: ["qwant.com"], param: ["q"] },
  { name: "Yandex", hosts: ["yandex.com", "yandex.ru", "ya.ru"], path: "/search", param: ["text"] },
  { name: "Baidu", hosts: ["baidu.com"], path: "/s", param: ["wd", "word"] },
  { name: "Mojeek", hosts: ["mojeek.com"], path: "/search", param: ["q"] },
  { name: "Kagi", hosts: ["kagi.com"], path: "/search", param: ["q"] },
  { name: "AOL", hosts: ["search.aol.com"], path: "/aol/search", param: ["q"] },
  { name: "Naver", hosts: ["search.naver.com"], path: "/search.naver", param: ["query"] },
  { name: "Seznam", hosts: ["search.seznam.cz"], param: ["q"] },
  { name: "Swisscows", hosts: ["swisscows.com"], path: "/web", param: ["query", "q"] },
  { name: "You.com", hosts: ["you.com"], path: "/search", param: ["q"] },
  { name: "MetaGer", hosts: ["metager.org"], param: ["eingabe", "q"] },
];

/** Returns the search terms if `href` is a search on a known engine, else null. */
export function extractQuery(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname.toLowerCase();
  const engine = ENGINES.find(({ hosts }) =>
    hosts.some((h) => host === h || host.endsWith("." + h)),
  );
  if (!engine) return null;
  if (engine.path) {
    const prefixes = [].concat(engine.path);
    if (!prefixes.some((p) => url.pathname.startsWith(p))) return null;
  }

  for (const key of engine.param) {
    const value = url.searchParams.get(key)?.trim();
    if (value) return value;
  }
  return null;
}
