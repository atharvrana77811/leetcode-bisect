/**
 * Content script (ISOLATED world) for LeetCode problem pages.
 * M4: Adds minimal "Where did I go wrong?" button triggering Gemini timeline analysis on click.
 * M6: The button is a clickable cartoon mascot near Run/Submit (per-problem placement).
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
  const MASCOT_STYLE_ID = "lc-bisect-mascot-style";
  const PANEL_ID = "lc-bisect-result-panel";

  let recorder = null;
  let activeSlug = null;
  let contextCaptureTimer = null;
  // Sequential analysis state: errors already shown for one session+verdict.
  // Cat click resets it (fresh first error); panel Next button continues it.
  let analysisSequence = null;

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
    closeBtn.onclick = () => {
      panel.remove();
      setMascotState("idle");
    };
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

  function normalizeBugText(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Same snapshot is allowed again only for a genuinely different bug:
  // treat as a repeat when explanations are near-identical (high token overlap).
  function isSameBugAsShown(result, shownBugs) {
    const shown = Array.isArray(shownBugs) ? shownBugs : [];
    const currentText = normalizeBugText(result?.why_it_is_wrong);
    const currentTokens = new Set(currentText.split(" ").filter(Boolean));
    return shown.some((bug) => {
      if (!bug || bug.index !== result?.first_bad_snapshot_index) return false;
      const shownText = normalizeBugText(bug.why);
      if (!currentText || !shownText) return true;
      if (currentText === shownText || currentText.includes(shownText) || shownText.includes(currentText)) {
        return true;
      }
      const shownTokens = new Set(shownText.split(" ").filter(Boolean));
      let intersection = 0;
      for (const token of currentTokens) {
        if (shownTokens.has(token)) intersection += 1;
      }
      const union = new Set([...currentTokens, ...shownTokens]).size;
      return union > 0 && intersection / union >= 0.75;
    });
  }

  async function handleAnalyzeClick(options) {
    const continueSequence = Boolean(options && options.continueSequence);
    const slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    if (!slug) return;
    setMascotState("thinking");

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
      setMascotState("sad");
      return;
    }

    const sequenceKey = `${target.session.id}:${target.failingVerdict.submissionId || target.failingVerdict.verdict}:${target.failingVerdict.snapshotIndex ?? "?"}`;
    if (
      !continueSequence ||
      !analysisSequence ||
      analysisSequence.key !== sequenceKey
    ) {
      analysisSequence = { key: sequenceKey, excludedBugs: [] };
    }

    const domContext = readProblemContext(slug);
    const { promptText, validIndices } = ANALYZER.buildAnalysisPrompt({
      // DOM may be unmounted on /submissions/.../; fall back to context stored on the session.
      title: domContext.title || target.session.problemTitle || slug,
      statement: domContext.statement || target.session.problemStatement || "",
      session: target.session,
      failingVerdict: target.failingVerdict,
      excludeBugs: analysisSequence.excludedBugs.map((bug) => ({ ...bug })),
    });

    if (validIndices.length === 0) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = "No edit snapshots recorded after the initial code yet.";
        panel.appendChild(msg);
      });
      setMascotState("sad");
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
      setMascotState("sad");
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
      setMascotState("sad");
      return;
    }

    const r = response.result;
    console.log("[leetcode-bisect] analysis", r);

    // Never loop: repeating the same bug (same snapshot, near-identical
    // explanation) means the model ignored the exclusion list.
    const alreadyShown =
      analysisSequence && isSameBugAsShown(r, analysisSequence.excludedBugs);
    // Observed live: the model sometimes concludes "return -1 / no other bug"
    // in its reasoning text while still emitting a real index. Trust that text.
    const modelSaysNoFurther =
      typeof r.why_it_is_wrong === "string" &&
      /return -1|no further distinct|no other distinct bug/i.test(r.why_it_is_wrong);
    if (r.first_bad_snapshot_index === -1 || alreadyShown || modelSaysNoFurther) {
      setMascotState("happy");
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = "No further distinct error found in this timeline.";
        panel.appendChild(msg);
      });
      return;
    }

    setMascotState("happy");
    renderPanel((panel) => {
      renderTextLine(panel, "First bad snapshot", `#${r.first_bad_snapshot_index}`);
      renderTextLine(panel, "Confidence", r.confidence);
      renderTextLine(panel, "Why it is wrong", r.why_it_is_wrong);
      renderTextLine(panel, "What to do instead", r.what_to_do_instead);

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.textContent = "Next error →";
      nextBtn.style.marginTop = "10px";
      nextBtn.style.padding = "6px 12px";
      nextBtn.style.cursor = "pointer";
      nextBtn.addEventListener("click", () =>
        handleAnalyzeClick({ continueSequence: true })
      );
      panel.appendChild(nextBtn);
    });
    analysisSequence.excludedBugs.push({
      index: r.first_bad_snapshot_index,
      why: r.why_it_is_wrong,
    });
    if (typeof STORAGE.appendAnalysis === "function") {
      STORAGE.appendAnalysis({
        sessionId: target.session.id,
        problemSlug: target.session.problemSlug || slug,
        verdictSnapshotIndex: target.failingVerdict.snapshotIndex ?? null,
        firstBadSnapshotIndex: r.first_bad_snapshot_index,
        why: r.why_it_is_wrong,
        what: r.what_to_do_instead,
        confidence: r.confidence,
        timestamp: Date.now(),
      }).catch((err) => console.warn("[leetcode-bisect] analysis save failed", err));
    }
  }

  // Original hand-coded SVG cat (black cat peeking over an edge, big green
  // eyes) drawn for this extension — not the Adobe Stock preview asset.
  function mascotSvg(state) {
    const effectiveState = ["idle", "thinking", "happy", "sad"].includes(state) ? state : "idle";
    const leftEar =
      effectiveState === "sad" ? "13,37 16,23 29,31" : "13,36 17,15 30,30";
    const rightEar =
      effectiveState === "sad" ? "51,37 48,23 35,31" : "51,36 47,15 34,30";

    let eyes;
    let mouth;
    if (effectiveState === "happy") {
      eyes =
        '<path d="M17 44 q6 -6 12 0" fill="none" stroke="#9be15d" stroke-width="2.6" stroke-linecap="round"/><path d="M35 44 q6 -6 12 0" fill="none" stroke="#9be15d" stroke-width="2.6" stroke-linecap="round"/>';
      mouth =
        '<path d="M27 52 q2.5 2.5 5 0 q2.5 2.5 5 0" fill="none" stroke="#8896a3" stroke-width="1.8" stroke-linecap="round"/>';
    } else {
      const pupilShift = { idle: [1, 1], thinking: [-1, -2], sad: [0, 2] }[effectiveState];
      const [dx, dy] = pupilShift;
      eyes =
        `<circle cx="23" cy="43" r="6.5" fill="#9be15d"/><circle cx="41" cy="43" r="6.5" fill="#9be15d"/>` +
        `<circle cx="${23 + dx}" cy="${43 + dy}" r="3.6" fill="#101418"/><circle cx="${41 + dx}" cy="${43 + dy}" r="3.6" fill="#101418"/>` +
        '<circle cx="25" cy="40.5" r="1.1" fill="#ffffff"/><circle cx="43" cy="40.5" r="1.1" fill="#ffffff"/>';
      mouth =
        effectiveState === "thinking"
          ? '<circle cx="32" cy="53" r="1.9" fill="none" stroke="#8896a3" stroke-width="1.6"/>'
          : effectiveState === "sad"
            ? '<path d="M27 55 q5 -4 10 0" fill="none" stroke="#8896a3" stroke-width="1.8" stroke-linecap="round"/>'
            : '<path d="M28 52 q2 2 4 0 q2 2 4 0" fill="none" stroke="#8896a3" stroke-width="1.8" stroke-linecap="round"/>';
    }

    return `<svg width="38" height="38" viewBox="0 0 64 64" role="img" aria-hidden="true"><rect x="3" y="3" width="58" height="58" rx="12" fill="#f7c948"/><polygon points="${leftEar}" fill="#14181d"/><polygon points="${rightEar}" fill="#14181d"/><ellipse cx="32" cy="45" rx="21" ry="17" fill="#14181d"/><path d="M27 30 l2.5 3 2.5-3 2.5 3 2.5-3" fill="none" stroke="#14181d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 47 L21 45 M10 52 L21 50 M55 47 L43 45 M54 52 L43 50" stroke="#14181d" stroke-width="1.3" stroke-linecap="round"/>${eyes}<path d="M29.5 48.5 h5 l-2.5 3 Z" fill="#3d4a59"/>${mouth}<path d="M6 58 H58" stroke="#14181d" stroke-width="1.6"/><ellipse cx="19" cy="58" rx="6" ry="4.2" fill="#14181d"/><ellipse cx="45" cy="58" rx="6" ry="4.2" fill="#14181d"/><path d="M16.5 55.5 v3 M21 55.5 v3 M42.5 55.5 v3 M47 55.5 v3" stroke="#f7c948" stroke-width="1.2" stroke-linecap="round"/></svg>`;
  }

  function setMascotState(state) {
    const btn = document.getElementById(BUTTON_ID);
    if (!btn) return;
    btn.dataset.mascotState = state;
    btn.innerHTML = mascotSvg(state);
  }

  function ensureMascotStyle() {
    if (document.getElementById(MASCOT_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = MASCOT_STYLE_ID;
    style.textContent = `
#${BUTTON_ID}{background:transparent;border:none;padding:2px;margin-left:8px;cursor:pointer;line-height:0;border-radius:12px;animation:lc-bisect-bob 2.4s ease-in-out infinite}
#${BUTTON_ID}:hover{filter:brightness(1.08)}
#${BUTTON_ID}[data-mascot-state="thinking"]{animation-duration:.8s}
#${BUTTON_ID}[data-mascot-state="sad"]{animation:none}
@keyframes lc-bisect-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@media (prefers-reduced-motion: reduce){#${BUTTON_ID}{animation:none}}
`;
    document.head.appendChild(style);
  }

  // Deterministic per-problem spot (0, 1, or 2) around the Submit anchor:
  // same spot on every visit to a question, different spots across questions.
  function mascotSlotForSlug(slug) {
    let hash = 0;
    for (let i = 0; i < slug.length; i += 1) {
      hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
    }
    return hash % 3;
  }

  function placeMascot(btn, anchor, slug) {
    const slot = mascotSlotForSlug(slug);
    btn.dataset.slug = slug;
    btn.dataset.slot = String(slot);
    if (slot === 0) anchor.insertAdjacentElement("beforebegin", btn);
    else if (slot === 1) anchor.insertAdjacentElement("afterend", btn);
    else (anchor.parentElement || anchor).appendChild(btn);
  }

  function ensureAnalyzeButton() {
    const slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    if (!slug) return;
    const submitBtn = document.querySelector(SELECTORS.SUBMIT_BUTTON_SELECTOR);
    if (!submitBtn) return;

    // Insert outside Submit's Radix tooltip wrapper so hover tooltips stay separated.
    const anchor = submitBtn.closest("[data-state]") || submitBtn;

    const existing = document.getElementById(BUTTON_ID);
    if (existing) {
      if (existing.dataset.slug !== slug) placeMascot(existing, anchor, slug);
      return;
    }

    ensureMascotStyle();
    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.title = "Where did I go wrong?";
    btn.setAttribute("aria-label", "Where did I go wrong?");
    btn.dataset.mascotState = "idle";
    btn.innerHTML = mascotSvg("idle");
    btn.addEventListener("click", handleAnalyzeClick);

    placeMascot(btn, anchor, slug);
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
