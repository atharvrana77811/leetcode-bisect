/**
 * Content script (ISOLATED world) for LeetCode problem pages.
 * M3: Records debounced code-diff snapshots and Run/Submit verdicts to chrome.storage.local.
 */
(() => {
  const SELECTORS =
    typeof LC_BISECT_SELECTORS !== "undefined" ? LC_BISECT_SELECTORS : null;
  const DIFF = typeof LC_BISECT_DIFF !== "undefined" ? LC_BISECT_DIFF : null;
  const VERDICT =
    typeof LC_BISECT_VERDICT !== "undefined" ? LC_BISECT_VERDICT : null;
  const SESSION =
    typeof LC_BISECT_SESSION !== "undefined" ? LC_BISECT_SESSION : null;
  const STORAGE =
    typeof LC_BISECT_STORAGE !== "undefined" ? LC_BISECT_STORAGE : null;

  console.log("[leetcode-bisect] loaded", window.location.href);

  if (!SELECTORS || !DIFF || !VERDICT || !SESSION || !STORAGE) {
    console.warn("[leetcode-bisect] Missing required modules in ISOLATED world", {
      SELECTORS: !!SELECTORS,
      DIFF: !!DIFF,
      VERDICT: !!VERDICT,
      SESSION: !!SESSION,
      STORAGE: !!STORAGE,
    });
    return;
  }

  let recorder = null;
  let activeSlug = null;

  function persistSession(session, snapshot, verdict) {
    STORAGE.upsertSession(session)
      .then(() => {
        if (snapshot) {
          console.log("[leetcode-bisect] snapshot saved", {
            problemSlug: session.problemSlug,
            sessionId: session.id,
            index: snapshot.index,
            linesAdded: snapshot.linesAdded,
            linesRemoved: snapshot.linesRemoved,
            codeLength: snapshot.codeLength,
          });
        }
        if (verdict) {
          console.log("[leetcode-bisect] verdict captured", verdict);
        }
      })
      .catch((err) => {
        console.warn("[leetcode-bisect] storage save failed", err);
      });
  }

  function startSessionForSlug(slug, language = null) {
    if (!slug) return;
    if (recorder && activeSlug === slug) return;

    if (recorder) {
      endCurrentSession("navigation");
    }

    activeSlug = slug;
    recorder = SESSION.createSessionRecorder({
      problemSlug: slug,
      language,
      diffLib: DIFF,
      onSessionUpdate: persistSession,
    });

    console.log("[leetcode-bisect] session started", {
      problemSlug: slug,
      sessionId: recorder.getSession().id,
    });
  }

  function endCurrentSession(reason) {
    if (!recorder) return;
    const ended = recorder.endSession(reason);
    recorder = null;
    activeSlug = null;
    console.log("[leetcode-bisect] session ended", {
      problemSlug: ended.problemSlug,
      sessionId: ended.id,
      reason,
      snapshots: ended.snapshots.length,
      verdicts: ended.verdicts.length,
    });
  }

  function syncRoute(urlString) {
    let pathname = window.location.pathname;
    if (urlString) {
      try {
        pathname = new URL(urlString).pathname;
      } catch {
        // Fallback to current window pathname.
      }
    }
    const nextSlug = SELECTORS.extractProblemSlug(pathname);
    if (!nextSlug) {
      endCurrentSession("navigation");
      return;
    }
    if (nextSlug !== activeSlug) {
      startSessionForSlug(nextSlug);
    }
  }

  function handleVerdictEvent(data) {
    syncRoute(data.url);
    if (!recorder) return;

    const normalized = VERDICT.normalizeVerdict(data.payload, {
      source: data.sourceType,
      checkId: data.checkId,
    });
    if (!normalized) return;

    const current = recorder.getSession();
    const duplicate = current.verdicts.some(
      (v) =>
        normalized.submissionId &&
        v.submissionId === normalized.submissionId &&
        v.verdict === normalized.verdict
    );
    if (duplicate) return;

    const saved = recorder.recordVerdict(normalized);
    if (!saved) return;

    if (
      saved.verdict !== "Accepted" &&
      saved.failingCase &&
      !saved.failingCase.input &&
      !saved.failingCase.error
    ) {
      console.log("[leetcode-bisect] raw verdict payload (missing failure details)", {
        checkUrl: data.checkUrl,
        payload: data.payload,
      });
    }

    if (saved.verdict === "Accepted" && saved.source === "submit") {
      // Recorder already marked session endedAt/endReason = "accepted".
      console.log("[leetcode-bisect] verdict captured (Accepted -> session ended)", saved);
      recorder = null;
      activeSlug = null;
    }
  }

  function sendInit() {
    // Only send structured-cloneable fields over postMessage (functions throw DataCloneError).
    window.postMessage(
      {
        type: "LC_BISECT_INIT",
        config: {
          MESSAGE_SOURCE_PAGE: SELECTORS.MESSAGE_SOURCE_PAGE,
          MESSAGE_SOURCE_CONTENT: SELECTORS.MESSAGE_SOURCE_CONTENT,
          IGNORED_MODEL_LANGUAGES: SELECTORS.IGNORED_MODEL_LANGUAGES,
          EDITOR_CONTAINER_SELECTOR: SELECTORS.EDITOR_CONTAINER_SELECTOR,
          VERDICT_ENDPOINTS: SELECTORS.VERDICT_ENDPOINTS,
        },
      },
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

    if (data.type === "URL_CHANGE") {
      syncRoute(data.url);
      return;
    }

    if (data.type === "CODE_STATE") {
      syncRoute(data.url);
      if (recorder) {
        recorder.handleCodeUpdate(data.code, data.language, data.reason);
      }
      return;
    }

    if (data.type === "VERDICT_EVENT") {
      handleVerdictEvent(data);
    }
  });

  window.addEventListener("pagehide", () => {
    endCurrentSession("leave");
  });

  syncRoute(window.location.href);
  sendInit();

  // Console inspection/export helpers (run in LeetCode Bisect context).
  window.__LC_BISECT_GET_CURRENT_SESSION__ = () =>
    recorder ? recorder.getSession() : null;
  window.__LC_BISECT_EXPORT_PROBLEM__ = async (
    slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname)
  ) => {
    if (!slug) return "[]";
    const sessions = await STORAGE.getProblemSessions(slug);
    return SESSION.exportSessionJson(sessions);
  };
  window.__LC_BISECT_EXPORT_ALL__ = async () => {
    const all = await STORAGE.getAllProblemSessions();
    return SESSION.exportSessionJson(all);
  };
  window.__LC_BISECT_STORAGE_STATS__ = async (
    slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname)
  ) => {
    if (!slug) return null;
    return STORAGE.getStorageStats(slug);
  };
})();
