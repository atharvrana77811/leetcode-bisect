/**
 * Centralized LeetCode page constants and selectors.
 * Kept in one file so page-structure changes require a single-file fix.
 */
((root) => {
  const SELECTORS = {
    MESSAGE_SOURCE_PAGE: "leetcode-bisect-page",
    MESSAGE_SOURCE_CONTENT: "leetcode-bisect-content",
    IGNORED_MODEL_LANGUAGES: ["plaintext"],
    EDITOR_CONTAINER_SELECTOR: ".monaco-editor",
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = SELECTORS;
  }
  root.LC_BISECT_SELECTORS = SELECTORS;
})(typeof globalThis !== "undefined" ? globalThis : window);
