/**
 * Content script (ISOLATED world) for LeetCode problem pages.
 * M4: Adds minimal "Where did I go wrong?" button triggering Gemini timeline analysis on click.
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
  const ANALYZER =
    typeof LC_BISECT_ANALYZER !== "undefined" ? LC_BISECT_ANALYZER : null;

  console.log("[leetcode-bisect] loaded", window.location.href);

  if (!SELECTORS || !DIFF || !VERDICT || !SESSION || !STORAGE || !ANALYZER) {
    console.warn("[leetcode-bisect] Missing required modules in ISOLATED world", {
      SELECTORS: !!SELECTORS,
      DIFF: !!DIFF,
      VERDICT: !!VERDICT,
      SESSION: !!SESSION,
      STORAGE: !!STORAGE,
      ANALYZER: !!ANALYZER,
    });
    return;
  }

  const BUTTON_ID = "lc-bisect-analyze-btn";
  const PANEL_ID = "lc-bisect-result-panel";

  let recorder = null;
  let activeSlug = null;
  let contextCaptureTimer = null;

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
    scheduleProblemContextCapture(slug);
  }

  function clearContextCaptureRetry() {
    if (contextCaptureTimer !== null) {
      clearTimeout(contextCaptureTimer);
      contextCaptureTimer = null;
    }
  }

  // Returns true when both fields are captured (or there is no live session to capture onto).
  function tryCaptureProblemContext(slug) {
    if (!recorder || activeSlug !== slug) return true;
    const before = recorder.getSession();
    if (before.problemTitle && before.problemStatement) return true;

    const changed = recorder.setProblemContext(readProblemContext(slug));
    if (changed) {
      const after = recorder.getSession();
      console.log("[leetcode-bisect] problem context captured", {
        problemSlug: slug,
        hasTitle: !!after.problemTitle,
        statementLength: after.problemStatement ? after.problemStatement.length : 0,
      });
    }
    const current = recorder.getSession();
    return !!(current.problemTitle && current.problemStatement);
  }

  // Description/title may mount after the session starts; retry briefly, then stop.
  function scheduleProblemContextCapture(slug) {
    clearContextCaptureRetry();
    let attempts = 0;
    const attempt = () => {
      contextCaptureTimer = null;
      if (tryCaptureProblemContext(slug)) return;
      attempts += 1;
      if (attempts >= 10) return;
      contextCaptureTimer = setTimeout(attempt, 1000);
    };
    attempt();
  }

  function endCurrentSession(reason) {
    if (!recorder) return;
    clearContextCaptureRetry();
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
      console.log("[leetcode-bisect] verdict captured (Accepted -> session ended)", saved);
      recorder = null;
      activeSlug = null;
    }
  }

  function getOrCreatePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;

    panel = document.createElement("div");
    panel.id = PANEL_ID;
    Object.assign(panel.style, {
      position: "fixed",
      right: "16px",
      bottom: "16px",
      zIndex: "99999",
      width: "420px",
      maxWidth: "calc(100vw - 32px)",
      maxHeight: "60vh",
      overflowY: "auto",
      padding: "12px",
      background: "#1e1e1e",
      color: "#f0f0f0",
      border: "1px solid #555",
      fontFamily: "system-ui, sans-serif",
      fontSize: "13px",
      lineHeight: "1.4",
    });
    document.body.appendChild(panel);
    return panel;
  }

  function renderPanel(contentBuilder) {
    const panel = getOrCreatePanel();
    panel.innerHTML = "";

    const header = document.createElement("div");
    Object.assign(header.style, {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: "8px",
      fontWeight: "600",
    });
    const title = document.createElement("span");
    title.textContent = "LeetCode Bisect";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "Close";
    closeBtn.onclick = () => panel.remove();
    header.append(title, closeBtn);

    panel.appendChild(header);
    contentBuilder(panel);
  }

  function renderTextLine(parent, label, value) {
    const p = document.createElement("p");
    p.style.margin = "6px 0";
    const strong = document.createElement("strong");
    strong.textContent = `${label}: `;
    p.append(strong, document.createTextNode(String(value)));
    parent.appendChild(p);
  }

  async function findSessionToAnalyze(slug) {
    if (recorder) {
      const active = recorder.getSession();
      const failing = ANALYZER.findLatestFailingVerdict(active);
      if (failing) return { session: active, failingVerdict: failing };
    }

    const stored = await STORAGE.getProblemSessions(slug);
    for (let i = stored.length - 1; i >= 0; i -= 1) {
      const failing = ANALYZER.findLatestFailingVerdict(stored[i]);
      if (failing) return { session: stored[i], failingVerdict: failing };
    }
    return null;
  }

  function readProblemContext(slug) {
    const titleEl = document.querySelector(SELECTORS.PROBLEM_TITLE_SELECTOR(slug));
    const descEl =
      document.querySelector(SELECTORS.PROBLEM_DESCRIPTION_SELECTOR) ||
      document.querySelector(SELECTORS.PROBLEM_DESCRIPTION_FALLBACK_SELECTOR);

    return {
      // Null (not slug) when unmounted so the session setter's first-wins rule
      // is not blocked by a placeholder before the real title mounts.
      title: titleEl?.textContent?.trim() || null,
      statement: descEl?.innerText?.trim() || "",
    };
  }

  async function handleAnalyzeClick() {
    const slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    if (!slug) return;

    renderPanel((panel) => {
      const msg = document.createElement("p");
      msg.textContent = "Analyzing timeline...";
      panel.appendChild(msg);
    });

    tryCaptureProblemContext(slug);
    const target = await findSessionToAnalyze(slug);
    if (!target) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = "No failing Run or Submit verdict recorded for this problem yet.";
        panel.appendChild(msg);
      });
      return;
    }

    const domContext = readProblemContext(slug);
    const { promptText, validIndices } = ANALYZER.buildAnalysisPrompt({
      // DOM may be unmounted on /submissions/.../; fall back to context stored on the session.
      title: domContext.title || target.session.problemTitle || slug,
      statement: domContext.statement || target.session.problemStatement || "",
      session: target.session,
      failingVerdict: target.failingVerdict,
    });

    if (validIndices.length === 0) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = "No edit snapshots recorded after the initial code yet.";
        panel.appendChild(msg);
      });
      return;
    }

    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: "ANALYZE_SESSION",
        promptText,
        validIndices,
      });
    } catch (err) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = `Extension error: ${err.message}`;
        panel.appendChild(msg);
      });
      return;
    }

    if (!response?.ok) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = response?.error || "Analysis failed.";
        panel.appendChild(msg);

        if (response?.errorCode === "MISSING_API_KEY") {
          const optsBtn = document.createElement("button");
          optsBtn.type = "button";
          optsBtn.textContent = "Open Options";
          optsBtn.onclick = () => chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" });
          panel.appendChild(optsBtn);
        }
      });
      return;
    }

    const r = response.result;
    console.log("[leetcode-bisect] analysis", r);
    renderPanel((panel) => {
      renderTextLine(panel, "First bad snapshot", `#${r.first_bad_snapshot_index}`);
      renderTextLine(panel, "Confidence", r.confidence);
      renderTextLine(panel, "Why it is wrong", r.why_it_is_wrong);
      renderTextLine(panel, "What to do instead", r.what_to_do_instead);

      const pre = document.createElement("pre");
      pre.style.whiteSpace = "pre-wrap";
      pre.style.fontSize = "11px";
      pre.style.marginTop = "8px";
      pre.textContent = JSON.stringify(r, null, 2);
      panel.appendChild(pre);
    });
  }

  function ensureAnalyzeButton() {
    if (document.getElementById(BUTTON_ID)) return;
    const submitBtn = document.querySelector(SELECTORS.SUBMIT_BUTTON_SELECTOR);
    if (!submitBtn) return;

    // Insert outside Submit's Radix tooltip wrapper so hover tooltips stay separated.
    const anchor = submitBtn.closest("[data-state]") || submitBtn;
    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.textContent = "Where did I go wrong?";
    btn.style.marginLeft = "8px";
    btn.style.padding = "4px 8px";
    btn.style.cursor = "pointer";
    btn.addEventListener("click", handleAnalyzeClick);

    anchor.insertAdjacentElement("afterend", btn);
  }

  function installButtonObserver() {
    ensureAnalyzeButton();
    const observer = new MutationObserver(() => {
      ensureAnalyzeButton();
    });
    observer.observe(document.body, { childList: true, subtree: true });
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
  installButtonObserver();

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
