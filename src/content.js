/**
 * Content script (ISOLATED world) for LeetCode problem pages.
 * M1: Receives live editor reads from page-bridge.js and logs exact read state.
 */
(() => {
  const SELECTORS =
    typeof LC_BISECT_SELECTORS !== "undefined" ? LC_BISECT_SELECTORS : null;
  console.log("[leetcode-bisect] loaded", window.location.href);

  if (!SELECTORS) {
    console.warn("[leetcode-bisect] Missing LC_BISECT_SELECTORS in ISOLATED world");
    return;
  }

  let latestCodeState = null;

  function sendInit() {
    window.postMessage(
      { type: "LC_BISECT_INIT", config: SELECTORS },
      window.location.origin
    );
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data) return;

    if (data.type === "LC_BISECT_BRIDGE_READY") {
      sendInit();
      return;
    }

    if (data.source !== SELECTORS.MESSAGE_SOURCE_PAGE) return;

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

  sendInit();

  // Expose a read helper on window in the extension console context for manual M1 checks.
  window.__LC_BISECT_GET_LATEST_CODE__ = () => latestCodeState;
})();
