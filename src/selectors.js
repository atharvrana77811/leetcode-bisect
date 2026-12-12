/**
 * Centralized LeetCode page constants and selectors.
 * Kept in one file so page-structure changes require a single-file fix.
 */
var LC_BISECT_SELECTORS = (() => {
  const SELECTORS = {
    MESSAGE_SOURCE_PAGE: "leetcode-bisect-page",
    MESSAGE_SOURCE_CONTENT: "leetcode-bisect-content",
    IGNORED_MODEL_LANGUAGES: ["plaintext"],
    EDITOR_CONTAINER_SELECTOR: ".monaco-editor",
    PROBLEM_SLUG_REGEX: /^\/problems\/([^/]+)/,
    VERDICT_ENDPOINTS: {
      CHECK_PATH_MARKER: "/submissions/detail/",
      CHECK_PATH_SUFFIX: "/check/",
      SUBMIT_PATH_MARKER: "/submit/",
      RUN_PATH_MARKER: "/interpret",
    },
    OBSERVED_STATUS_CODES: {
      10: "Accepted",
      11: "Wrong Answer",
    },
  };

  function extractProblemSlug(pathname) {
    if (typeof pathname !== "string") return null;
    const match = pathname.match(SELECTORS.PROBLEM_SLUG_REGEX);
    return match ? match[1] : null;
  }

  const api = {
    ...SELECTORS,
    extractProblemSlug,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
