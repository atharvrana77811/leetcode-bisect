/**
 * Centralized LeetCode page constants and selectors.
 * Kept in one file so page-structure changes require a single-file fix.
 */
(() => {
  const SELECTORS = {
    MESSAGE_SOURCE_PAGE: "leetcode-bisect-page",
    MESSAGE_SOURCE_CONTENT: "leetcode-bisect-content",
    IGNORED_MODEL_LANGUAGES: ["plaintext"],
    EDITOR_CONTAINER_SELECTOR: ".monaco-editor",
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = SELECTORS;
  }
  if (typeof globalThis !== "undefined") {
    globalThis.LC_BISECT_SELECTORS = SELECTORS;
  }
  if (typeof window !== "undefined") {
    window.LC_BISECT_SELECTORS = SELECTORS;
  }
})();
