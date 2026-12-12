/**
 * Content script (ISOLATED world) for LeetCode problem pages.
 * M1: Receives live editor reads from page-bridge.js and logs exact read state.
 */
(() => {
  const SELECTORS = globalThis.LC_BISECT_SELECTORS || window.LC_BISECT_SELECTORS;
  console.log("[leetcode-bisect] loaded", window.location.href);

  if (!SELECTORS) {
    console.warn("[leetcode-bisect] Missing LC_BISECT_SELECTORS in ISOLATED world");
    return;
  }

  let latestCodeState = null;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== SELECTORS.MESSAGE_SOURCE_PAGE) return;

    if (data.type === "CODE_STATE") {
      latestCodeState = {
        code: data.code,
        language: data.language,
        modelUri: data.modelUri,
        url: data.url,
        reason: data.reason,
      };

      console.log("[leetcode-bisect] code", {
        reason: data.reason,
        language: data.language,
        length: data.code.length,
        lines: data.code.split("\n").length,
        code: data.code,
      });
    }
  });

  // Request current code in case page-bridge.js posted init before content.js attached its listener.
  window.postMessage(
    { source: SELECTORS.MESSAGE_SOURCE_CONTENT, type: "READ_CODE" },
    window.location.origin
  );

  // Expose a read helper on window in the extension console context for manual M1 checks.
  window.__LC_BISECT_GET_LATEST_CODE__ = () => latestCodeState;
})();
