/* Literal text search with offsets preserved across PDF line breaks. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ReaderTools = api;
})(typeof window === "undefined" ? null : window, function () {
  "use strict";

  function findMatches(source, query, options = {}, limit = 2000) {
    const needle = String(query).trim().replace(/\s+/g, " ");
    if (!needle) return { matches: [], count: 0 };
    if (needle.length > 200) throw new Error("查找关键词最多 200 字符。");
    const positions = [], deltas = [];
    let delta = 0;
    const normalized = source.replace(/\s+/g, (space, offset) => {
      if (space.length > 1) {
        positions.push(offset - delta);
        delta += space.length - 1;
        deltas.push(delta);
      }
      return " ";
    });
    function originalOffset(offset) {
      let low = 0, high = positions.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (positions[middle] < offset) low = middle + 1;
        else high = middle;
      }
      return offset + (low ? deltas[low - 1] : 0);
    }
    const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options.caseSensitive ? "gu" : "giu");
    const matches = [];
    let match, count = 0;
    while ((match = pattern.exec(normalized))) {
      const end = match.index + match[0].length;
      if (options.wholeWord && ((/^[A-Za-z0-9_]/.test(needle) && /[A-Za-z0-9_]/.test(normalized.charAt(match.index - 1))) ||
          (/[A-Za-z0-9_]$/.test(needle) && /[A-Za-z0-9_]/.test(normalized.charAt(end))))) continue;
      const startSource = originalOffset(match.index), endSource = originalOffset(end);
      if (matches.length < limit) matches.push({ start: startSource, end: endSource, ordinal: count,
        before: source.slice(Math.max(0, startSource - 36), startSource).replace(/\s+/g, " "),
        text: source.slice(startSource, endSource).replace(/\s+/g, " "),
        after: source.slice(endSource, endSource + 44).replace(/\s+/g, " ") });
      count++;
    }
    return { matches, count };
  }

  function createSearch() {
    return { open: false, query: "", caseSensitive: false, wholeWord: false, matches: [], count: 0,
      current: -1, busy: false, processed: 0, total: 0, complete: false, stopped: false,
      error: "", searchedQuery: "", epoch: 0, navEpoch: 0, cache: new Map(), cacheChars: 0, emptyPages: 0 };
  }

  function cacheText(search, page, text) {
    if (search.cache.has(page)) search.cacheChars -= search.cache.get(page).length;
    search.cache.delete(page);
    if (text.length > 2000000) return;
    search.cache.set(page, text); search.cacheChars += text.length;
    while (search.cacheChars > 2000000) {
      const first = search.cache.keys().next().value;
      search.cacheChars -= search.cache.get(first).length; search.cache.delete(first);
    }
  }

  function pdfText(items) {
    return items.filter(item => typeof item.str === "string").map(item => item.str + (item.hasEOL ? "\n" : "")).join("");
  }

  return { findMatches, createSearch, cacheText, pdfText };
});
