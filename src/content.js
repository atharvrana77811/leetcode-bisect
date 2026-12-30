/**
 * Content script (ISOLATED world) for LeetCode problem pages.
 * Injected programmatically by background.js only on /problems/* pages.
 * Cat states: sleeping (no verdict), key (BYOK needed), idle, thinking, slow, happy, sad.
 */
(() => {
  if (window.__LC_BISECT_CONTENT_LOADED__) return;
  window.__LC_BISECT_CONTENT_LOADED__ = true;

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
  const STATS = typeof LC_BISECT_STATS !== "undefined" ? LC_BISECT_STATS : null;
  const ROUTER =
    typeof LC_BISECT_TRIGGER_ROUTER !== "undefined" ? LC_BISECT_TRIGGER_ROUTER : null;

  console.log("[leetcode-bisect] loaded", window.location.href);

  if (
    !SELECTORS ||
    !DIFF ||
    !VERDICT ||
    !SESSION ||
    !STORAGE ||
    !ANALYZER ||
    !STATS ||
    !ROUTER
  ) {
    console.warn("[leetcode-bisect] Missing required modules in ISOLATED world", {
      SELECTORS: !!SELECTORS,
      DIFF: !!DIFF,
      VERDICT: !!VERDICT,
      SESSION: !!SESSION,
      STORAGE: !!STORAGE,
      ANALYZER: !!ANALYZER,
      STATS: !!STATS,
      ROUTER: !!ROUTER,
    });
    return;
  }

  const BUTTON_ID = "lc-bisect-analyze-btn";
  const MASCOT_STYLE_ID = "lc-bisect-mascot-style";
  const PANEL_ID = "lc-bisect-result-panel";
  const API_KEY_STORAGE = "lc_bisect_gemini_api_key";
  const ERASE_MARKER_KEY = "lc_bisect_erased_at";
  const LITE_MODEL = "gemini-3.5-flash-lite";
  const SLOW_RESPONSE_MS = 8000;
  const PERSIST_BATCH_MS = 400;

  const MASCOT_STATES = ["idle", "thinking", "happy", "sad", "sleeping", "key", "slow"];
  const MASCOT_TITLES = {
    idle: "Where did I go wrong?",
    thinking: "Analyzing your edit timeline...",
    happy: "Click to see the answer",
    sad: "Something went wrong — click to try again",
    sleeping: "Run a failing attempt first",
    key: "Add your Gemini key in Extension Options",
    slow: "Still waiting — use the button in the panel to switch to the lite model",
  };

  let recorder = null;
  let activeSlug = null;
  let contextCaptureTimer = null;
  // Erase-all state: once a marker/broadcast arrives, stale timers/writes are
  // dropped and auto-starting sessions stays suppressed until the user types.
  let erasedAt = 0;
  let suppressAutoStartAfterErase = false;
  const triggerRouter = ROUTER.createTriggerRouter();
  // Sequential analysis state: errors already shown for one session+verdict.
  // Cat click resets it (fresh first error); panel Next button continues it.
  let analysisSequence = null;

  // Mascot availability state (computed from recorded sessions + key presence).
  let mascotInfo = {
    checked: false,
    slug: null,
    hasFailing: false,
    slowAcceptedVerdict: null,
  };
  let mascotCheckSeq = 0;
  let mascotApplySeq = 0;
  let analysisInFlight = false;
  let analysisToken = 0;
  let slowTimer = null;
  // Keeps the just-accepted session around for instant "Which edit made it slower?"
  // clicks before the async local-storage flush finishes.
  let lastAcceptedTarget = null;

  // Coalesce local-storage writes: snapshots update chrome.storage.session
  // immediately and local storage at most every PERSIST_BATCH_MS (or on verdict/end).
  let pendingPersist = null;
  let pendingPersistTimer = null;

  // Reload resume state. CODE_STATE events are queued so the first editor code
  // can wait for the stored-session lookup without dropping later keystrokes.
  let resumeContext = null;
  let codeStateChain = Promise.resolve();

  function logPersist(saved, snapshot, verdict) {
    if (snapshot) {
      console.log("[leetcode-bisect] snapshot saved", {
        problemSlug: saved.problemSlug,
        sessionId: saved.id,
        index: snapshot.index,
        linesAdded: snapshot.linesAdded,
        linesRemoved: snapshot.linesRemoved,
        codeLength: snapshot.codeLength,
      });
    }
    if (verdict) {
      console.log("[leetcode-bisect] verdict captured", verdict);
    }
  }

  function isSessionBeforeErase(session) {
    return erasedAt > 0 && ROUTER.isEventBeforeErase(session?.startedAt, erasedAt);
  }

  function flushPersist() {
    if (pendingPersistTimer !== null) {
      clearTimeout(pendingPersistTimer);
      pendingPersistTimer = null;
    }
    const pending = pendingPersist;
    pendingPersist = null;
    if (!pending) return null;
    const { session, snapshot, verdict, clearCache } = pending;
    if (!session || isSessionBeforeErase(session)) {
      return Promise.resolve(null);
    }
    return STORAGE.upsertSession(session)
      .then((saved) => {
        if (saved === null) return;
        logPersist(session, snapshot, verdict);
        if (
          clearCache &&
          typeof STORAGE.clearCachedSession === "function"
        ) {
          STORAGE.clearCachedSession(session.problemSlug).catch(() => {});
        }
      })
      .catch((err) => {
        console.warn("[leetcode-bisect] storage save failed", err);
      });
  }

  function persistSession(session, snapshot, verdict) {
    if (isSessionBeforeErase(session)) return;
    // The provisional recorder created at page load must not persist baseline or
    // context-only updates while resume is still possible. Once it has a committed
    // snapshot/verdict, it owns the timeline and resume lookup is closed.
    if (
      resumeContext &&
      !resumeContext.settled &&
      session?.id === resumeContext.provisionalId
    ) {
      const hasCommittedTimeline =
        Boolean(snapshot || verdict) ||
        (Array.isArray(session?.snapshots) && session.snapshots.length > 0) ||
        (Array.isArray(session?.verdicts) && session.verdicts.length > 0);
      if (!hasCommittedTimeline) return;
      resumeContext.settled = true;
    }
    if (session && !session.endedAt && typeof STORAGE.cacheActiveSession === "function") {
      STORAGE.cacheActiveSession(session).catch(() => {});
    }
    if (pendingPersist && pendingPersist.session?.id !== session?.id) {
      flushPersist();
    }
    pendingPersist = {
      session,
      snapshot,
      verdict,
      clearCache: Boolean(session?.endedAt),
    };
    if (verdict || session?.endedAt) {
      flushPersist();
      return;
    }
    if (pendingPersistTimer === null) {
      pendingPersistTimer = setTimeout(flushPersist, PERSIST_BATCH_MS);
    }
  }

  function requestCodeRead(reason = "session-init") {
    try {
      window.postMessage(
        {
          source: SELECTORS.MESSAGE_SOURCE_CONTENT,
          type: "READ_CODE",
          reason,
        },
        window.location.origin
      );
    } catch {
      // The page bridge will retry on its own model sync.
    }
  }

  function createResumeContext(slug, provisionalId) {
    const context = {
      slug,
      provisionalId,
      settled: false,
      resumedId: null,
      marker: 0,
      candidates: null,
      loading: null,
    };
    context.loading = (async () => {
      let marker = 0;
      try {
        marker = await STORAGE.readEraseMarker();
      } catch {
        marker = 0;
      }
      if (marker > erasedAt) erasedAt = marker;

      let sessions = [];
      try {
        sessions = await STORAGE.getProblemSessions(slug);
      } catch {
        sessions = [];
      }

      let cached = null;
      try {
        cached = await STORAGE.getCachedSession(slug);
      } catch {
        cached = null;
      }

      const candidates = Array.isArray(sessions) ? sessions.slice() : [];
      if (
        cached &&
        typeof cached === "object" &&
        !candidates.some((session) => session && session.id === cached.id)
      ) {
        candidates.push(cached);
      }

      context.marker = marker;
      context.candidates = candidates;
      return candidates;
    })();
    return context;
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
    resumeContext = createResumeContext(slug, recorder.getSession().id);

    console.log("[leetcode-bisect] session started", {
      problemSlug: slug,
      sessionId: recorder.getSession().id,
    });
    scheduleProblemContextCapture(slug);
    // Ask the page bridge for the current editor buffer so the new session gets
    // its baseline even if Monaco was already attached before this route change.
    requestCodeRead("session-init");
    refreshMascotState();
  }

  // Reload/SPA remount recovery: if the editor buffer is still the last code
  // from a stored session, continue that exact session (id, snapshots, verdicts)
  // instead of creating an empty timeline.
  async function tryResumeRecorderForCode(data) {
    if (!resumeContext || !recorder || activeSlug !== resumeContext.slug) return false;
    if (resumeContext.settled) return Boolean(resumeContext.resumedId);
    // Wait for a real editor buffer before comparing; an undefined/empty early
    // bridge event must not close resume before Monaco restores the saved code.
    if (typeof data?.code !== "string") return false;

    const slugAtStart = activeSlug;
    const recorderAtStart = recorder;
    let candidates = [];
    try {
      candidates = await resumeContext.loading;
    } catch {
      candidates = [];
    }

    // Navigation, erase, or another CODE_STATE cannot replace the recorder while
    // this await is in flight; if it did, that newer flow owns the editor.
    if (
      recorder !== recorderAtStart ||
      activeSlug !== slugAtStart ||
      !recorder ||
      resumeContext?.slug !== slugAtStart
    ) {
      return false;
    }

    const provisional = recorder.getSession();
    if (provisional.snapshots.length > 0 || provisional.verdicts.length > 0) {
      resumeContext.settled = true;
      return false;
    }

    const marker = Math.max(erasedAt, Number(resumeContext.marker) || 0);
    const candidate = SESSION.findResumableSession(candidates, {
      slug: slugAtStart,
      editorCode: data?.code,
      erasedAt: marker,
    });

    if (!candidate) {
      // Keep the load-time resume window open until the provisional recorder
      // commits a snapshot/verdict. Monaco can emit an empty/template buffer
      // before restoring the user's saved editor code.
      return false;
    }

    try {
      recorder.discard();
    } catch {
      // The provisional recorder has no committed state worth preserving.
    }

    const resumedRecorder = SESSION.createSessionRecorder({
      problemSlug: slugAtStart,
      language: candidate.language || data?.language || null,
      diffLib: DIFF,
      resumeSession: candidate,
      onSessionUpdate: persistSession,
    });
    recorder = resumedRecorder;
    resumeContext.resumedId = candidate.id;
    resumeContext.settled = true;

    const resumedSession = resumedRecorder.getSession();
    console.log("[leetcode-bisect] session resumed", {
      problemSlug: slugAtStart,
      sessionId: resumedSession.id,
      snapshots: resumedSession.snapshots.length,
      verdicts: resumedSession.verdicts.length,
    });
    persistSession(resumedSession, null, null);
    scheduleProblemContextCapture(slugAtStart);
    refreshMascotState();
    return true;
  }

  async function handleCodeState(data) {
    if (suppressAutoStartAfterErase) {
      // Ignore stale bridge replays; only fresh typing resumes recording.
      if (data.reason !== "change") return;
      suppressAutoStartAfterErase = false;
    }

    syncRoute(data.url);
    if (!recorder || activeSlug == null) return;

    await tryResumeRecorderForCode(data);

    // A navigation/erase during the storage lookup may have torn down the recorder.
    if (!recorder || activeSlug == null) return;
    recorder.handleCodeUpdate(data.code, data.language, data.reason);
  }

  function enqueueCodeState(data) {
    codeStateChain = codeStateChain
      .then(() => handleCodeState(data))
      .catch((err) =>
        console.warn("[leetcode-bisect] CODE_STATE handling failed", err)
      );
    return codeStateChain;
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
    if (!recorder) {
      resumeContext = null;
      return;
    }
    clearContextCaptureRetry();
    const ended = recorder.endSession(reason);
    recorder = null;
    activeSlug = null;
    resumeContext = null;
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
      setMascotState("sleeping", {
        disabled: true,
        title: "Open a LeetCode problem to use the cat",
      });
      return;
    }
    if (nextSlug !== activeSlug) {
      if (suppressAutoStartAfterErase) {
        activeSlug = null;
        return;
      }
      startSessionForSlug(nextSlug);
    }
  }

  function isAcceptedSubmit(verdict) {
    return Boolean(verdict) && verdict.verdict === "Accepted" && verdict.source === "submit";
  }

  function logMissingFailureDetails(saved, data) {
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
  }

  function isVerdictBeforeErase(data) {
    const triggeredAt = Number.isFinite(data?.triggeredAt) ? data.triggeredAt : null;
    if (triggeredAt !== null && erasedAt > 0) {
      return ROUTER.isEventBeforeErase(triggeredAt, erasedAt);
    }
    return suppressAutoStartAfterErase;
  }

  async function handleSubmissionStarted(data) {
    if (!data) return;
    const startedAt = Number.isFinite(data.startedAt) ? data.startedAt : Date.now();
    if (ROUTER.isEventBeforeErase(startedAt, erasedAt)) return;
    if (suppressAutoStartAfterErase) {
      if (erasedAt > 0 && startedAt >= erasedAt) {
        suppressAutoStartAfterErase = false;
      } else {
        return;
      }
    }

    // Let the first CODE_STATE finish resume lookup so the submit boundary is
    // captured on the resumed session rather than the provisional recorder.
    await codeStateChain;

    const currentSlug =
      activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    const eventSlug =
      data.slug ||
      ROUTER.slugFromUrl(data.url) ||
      ROUTER.slugFromUrl(data.pageUrl) ||
      currentSlug;
    if (!eventSlug) return;

    if (!recorder && currentSlug === eventSlug) {
      // e.g. Run again right after an Accepted submit ended the last session.
      startSessionForSlug(eventSlug);
    }

    let sessionId = null;
    let boundary = null;
    if (recorder && activeSlug === eventSlug) {
      // Capture the snapshot boundary at submit/run START. Flushing commits any
      // debounced typing present at click time; later typing during polling is
      // not allowed to become the submitted snapshot.
      recorder.flush();
      const session = recorder.getSession();
      sessionId = session.id;
      boundary = session.snapshots.length > 0 ? session.snapshots.length - 1 : null;
    }

    triggerRouter.recordStart(
      { ...data, startedAt, slug: eventSlug },
      { sessionId, boundary, fallbackSlug: eventSlug }
    );
  }

  function handleActiveAccepted(saved, slug, recorderRef) {
    const completedSession = recorderRef.getSession();
    const feedback = STATS.acceptedPerformanceFeedback(saved);
    lastAcceptedTarget = { slug, session: completedSession, verdict: saved };
    recorder = null;
    activeSlug = null;
    resumeContext = null;
    if (feedback) renderAcceptedFeedback(saved);
    mascotInfo = {
      checked: true,
      slug,
      hasFailing: false,
      slowAcceptedVerdict:
        feedback && (feedback.slow || feedback.heavy) ? saved : null,
    };
    applyMascotStateFromInfo();
    // Re-sync with persisted sessions once the immediate flush lands.
    setTimeout(() => refreshMascotState(), PERSIST_BATCH_MS + 100);
  }

  function handleStoredAccepted(slug, session, saved) {
    const feedback = STATS.acceptedPerformanceFeedback(saved);
    lastAcceptedTarget = { slug, session, verdict: saved };
    const currentSlug = SELECTORS.extractProblemSlug(window.location.pathname);
    if (currentSlug === slug || !currentSlug) {
      if (feedback) renderAcceptedFeedback(saved);
      if (currentSlug === slug) {
        mascotInfo = {
          checked: true,
          slug,
          hasFailing: false,
          slowAcceptedVerdict:
            feedback && (feedback.slow || feedback.heavy) ? saved : null,
        };
        applyMascotStateFromInfo();
      }
    }
    setTimeout(() => refreshMascotState(), PERSIST_BATCH_MS + 100);
  }

  async function handleVerdictEvent(data) {
    if (isVerdictBeforeErase(data)) return;

    // Resume lookup must settle before active/stored verdict routing decides
    // which session id and snapshot boundary this verdict belongs to.
    await codeStateChain;

    const normalized = VERDICT.normalizeVerdict(data.payload, {
      source: data.sourceType,
      checkId: data.checkId,
    });
    if (!normalized) return;

    const activeInfo = recorder
      ? { slug: activeSlug, sessionId: recorder.getSession().id }
      : null;
    const plan = ROUTER.planVerdictDelivery({
      event: data,
      router: triggerRouter,
      active: activeInfo,
    });
    if (!plan || plan.target === "none") return;

    if (plan.target === "active") {
      if (!recorder || activeSlug !== plan.slug) return;
      const current = recorder.getSession();
      if (current.id !== plan.sessionId) return;

      const duplicate = current.verdicts.some(
        (v) =>
          normalized.submissionId &&
          v.submissionId === normalized.submissionId &&
          v.verdict === normalized.verdict
      );
      if (duplicate) return;

      const saved = plan.boundaryOptions
        ? recorder.recordVerdict(normalized, plan.boundaryOptions)
        : recorder.recordVerdict(normalized);
      if (!saved) return;

      logMissingFailureDetails(saved, data);
      if (isAcceptedSubmit(saved)) {
        console.log("[leetcode-bisect] verdict captured (Accepted -> session ended)", saved);
        handleActiveAccepted(saved, plan.slug, recorder);
        return;
      }
      refreshMascotState();
      return;
    }

    if (plan.target === "stored") {
      let sessionId = plan.sessionId;
      if (!sessionId) {
        try {
          const sessions = await STORAGE.getProblemSessions(plan.slug);
          const triggerStartedAt = Number.isFinite(plan.trigger?.startedAt)
            ? plan.trigger.startedAt
            : null;
          for (let i = sessions.length - 1; i >= 0; i -= 1) {
            const candidate = sessions[i];
            if (!candidate || !candidate.id) continue;
            if (candidate.endReason === "accepted") continue;
            if (
              triggerStartedAt !== null &&
              Number.isFinite(candidate.startedAt) &&
              candidate.startedAt > triggerStartedAt
            ) {
              continue;
            }
            sessionId = candidate.id;
            break;
          }
        } catch {
          sessionId = null;
        }
        if (!sessionId) return;
      }

      let savedVerdict = null;
      const updated = await STORAGE.updateSession(plan.slug, sessionId, (existing) => {
        const duplicate =
          Array.isArray(existing?.verdicts) &&
          existing.verdicts.some(
            (v) =>
              normalized.submissionId &&
              v.submissionId === normalized.submissionId &&
              v.verdict === normalized.verdict
          );
        if (duplicate) return null;
        const applied = SESSION.applyVerdictToSession(
          existing,
          normalized,
          plan.boundaryOptions || {}
        );
        if (!applied) return null;
        savedVerdict = applied.verdict;
        return applied.session;
      });
      if (!updated || !savedVerdict) return;

      logMissingFailureDetails(savedVerdict, data);
      if (isAcceptedSubmit(savedVerdict)) {
        console.log(
          "[leetcode-bisect] stored verdict captured (Accepted -> session ended)",
          savedVerdict
        );
        handleStoredAccepted(plan.slug, updated, savedVerdict);
        return;
      }
      refreshMascotState();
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
      if (!analysisInFlight) refreshMascotState();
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

  async function findAcceptedSessionToAnalyze(slug) {
    const pick = (session) => {
      if (!session || !Array.isArray(session.verdicts)) return null;
      for (let i = session.verdicts.length - 1; i >= 0; i -= 1) {
        const v = session.verdicts[i];
        if (v && v.verdict === "Accepted" && v.source === "submit") return v;
      }
      return null;
    };

    if (recorder) {
      const active = recorder.getSession();
      const accepted = pick(active);
      if (accepted) return { session: active, acceptedVerdict: accepted };
    }
    if (lastAcceptedTarget && lastAcceptedTarget.slug === slug) {
      return {
        session: lastAcceptedTarget.session,
        acceptedVerdict: lastAcceptedTarget.verdict,
      };
    }
    const stored = await STORAGE.getProblemSessions(slug);
    for (let i = stored.length - 1; i >= 0; i -= 1) {
      const accepted = pick(stored[i]);
      if (accepted) return { session: stored[i], acceptedVerdict: accepted };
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

  // ---------- Extension messaging ----------

  function runtimeAvailable() {
    return typeof chrome !== "undefined" && Boolean(chrome.runtime?.sendMessage);
  }

  async function sendExtensionMessage(message) {
    if (!runtimeAvailable()) {
      throw new Error(
        "Extension API is unavailable in this page context. Reload LeetCode Bisect on the browser's extensions page, then refresh this LeetCode tab."
      );
    }
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (err) {
      const detail = String(err?.message || err || "");
      if (
        /context invalidated|extension context|receiving end does not exist|message port closed/i.test(
          detail
        )
      ) {
        throw new Error(
          "Extension was reloaded or disconnected. Refresh this LeetCode tab and try again."
        );
      }
      throw err;
    }
  }

  // ---------- Key setup walkthrough ----------

  function openByokPanel() {
    setMascotState("key", {
      disabled: false,
      title: "Add your Gemini key in Extension Options",
    });
    renderPanel((panel) => {
      const intro = document.createElement("p");
      intro.style.margin = "0 0 8px";
      intro.textContent =
        "The cat needs a free Gemini API key. Enter it on the extension Options page, not on LeetCode - it is stored only in this browser and never shared.";
      panel.appendChild(intro);

      const ol = document.createElement("ol");
      ol.style.cssText = "margin:0;padding-left:18px;line-height:1.7;";

      const step1 = document.createElement("li");
      step1.append("Open Google AI Studio and create a free API key. ");
      const studioBtn = document.createElement("button");
      studioBtn.type = "button";
      studioBtn.textContent = "Open AI Studio";
      studioBtn.addEventListener("click", () => {
        sendExtensionMessage({ type: "OPEN_AI_STUDIO" }).catch((err) =>
          console.warn("[leetcode-bisect] open AI Studio failed", err?.message || err)
        );
      });
      step1.appendChild(studioBtn);
      ol.appendChild(step1);

      const step2 = document.createElement("li");
      step2.textContent = "Copy the key (usually starts with AIza... or AQ...).";
      ol.appendChild(step2);

      const step3 = document.createElement("li");
      step3.append(
        "Open Extension Options, paste the key there, then click Save and Test Key. "
      );
      const optsBtn = document.createElement("button");
      optsBtn.type = "button";
      optsBtn.textContent = "Open Options";
      optsBtn.addEventListener("click", () => {
        sendExtensionMessage({ type: "OPEN_OPTIONS" }).catch((err) =>
          console.warn("[leetcode-bisect] open options failed", err?.message || err)
        );
      });
      step3.appendChild(optsBtn);
      ol.appendChild(step3);

      panel.appendChild(ol);
    });
  }

  // ---------- Accepted-but-slow feedback ----------

  function renderAcceptedFeedback(verdict) {
    const feedback = STATS.acceptedPerformanceFeedback(verdict);
    if (!feedback) return;
    renderPanel((panel) => {
      renderTextLine(panel, "Accepted", feedback.summary);
      if (feedback.hint) {
        const hint = document.createElement("p");
        hint.style.cssText =
          "margin:8px 0;padding:8px;border-left:3px solid #f0b429;background:#2b2415;color:#fde68a;";
        hint.textContent = feedback.hint;
        panel.appendChild(hint);

        const bisectBtn = document.createElement("button");
        bisectBtn.type = "button";
        bisectBtn.textContent = "Which edit made it slower?";
        bisectBtn.style.cssText = "margin-top:8px;padding:6px 12px;cursor:pointer;";
        bisectBtn.addEventListener("click", () =>
          handleAnalyzeClick({ complexityOnly: true })
        );
        panel.appendChild(bisectBtn);
      } else {
        const ok = document.createElement("p");
        ok.style.margin = "6px 0";
        ok.textContent = "Runtime and memory are not in the bottom 30% — nice.";
        panel.appendChild(ok);
      }
    });
  }

  // ---------- Slow-response switch ----------

  function clearSlowTimer() {
    if (slowTimer !== null) {
      clearTimeout(slowTimer);
      slowTimer = null;
    }
  }

  function showSlowResponseBanner(options) {
    const panel = getOrCreatePanel();
    let banner = document.getElementById("lc-bisect-slow-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "lc-bisect-slow-banner";
      banner.style.cssText =
        "margin-top:10px;padding:8px;border:1px solid #f0b429;border-radius:6px;background:#2b2415;color:#fde68a;font-size:12px;";
      const text = document.createElement("p");
      text.style.margin = "0 0 6px";
      text.textContent = "Still waiting after 8s — the current model may be slow.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Switch to gemini-3.5-flash-lite & retry";
      btn.addEventListener("click", () => switchToLiteAndRetry(options));
      banner.append(text, btn);
      panel.appendChild(banner);
    }
    setMascotState("slow", {
      disabled: false,
      title: "Still waiting — switch to the lite model from the panel",
    });
  }

  async function switchToLiteAndRetry(options) {
    if (!analysisInFlight) return;
    analysisToken += 1; // invalidate the slow in-flight response
    clearSlowTimer();
    analysisInFlight = false;
    try {
      await sendExtensionMessage({ type: "SET_MODEL", model: LITE_MODEL });
    } catch {
      // If saving the model fails, retry still uses the current model.
    }
    handleAnalyzeClick({
      continueSequence: Boolean(options && options.continueSequence),
      complexityOnly: Boolean(options && options.complexityOnly),
    });
  }

  function finishAnalysis(token) {
    if (token !== analysisToken) return;
    clearSlowTimer();
    analysisInFlight = false;
  }

  async function handleAnalyzeClick(options) {
    const continueSequence = Boolean(options && options.continueSequence);
    const complexityOnly = Boolean(options && options.complexityOnly);
    const slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    if (!slug || analysisInFlight) return;

    const token = ++analysisToken;
    analysisInFlight = true;
    mascotCheckSeq += 1;
    mascotApplySeq += 1;
    clearSlowTimer();
    setMascotState("thinking", {
      disabled: true,
      title: "Analyzing your edit timeline...",
    });

    renderPanel((panel) => {
      const msg = document.createElement("p");
      msg.textContent = "Analyzing timeline...";
      panel.appendChild(msg);
    });

    slowTimer = setTimeout(() => {
      if (analysisInFlight && token === analysisToken) {
        showSlowResponseBanner(options);
      }
    }, SLOW_RESPONSE_MS);

    tryCaptureProblemContext(slug);
    let target;
    try {
      target = complexityOnly
        ? await findAcceptedSessionToAnalyze(slug)
        : await findSessionToAnalyze(slug);
    } catch (err) {
      if (token !== analysisToken) return;
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = `Could not read saved sessions: ${err?.message || String(err)}`;
        panel.appendChild(msg);
      });
      setMascotState("sad", { disabled: true, title: "Click to try again" });
      finishAnalysis(token);
      refreshMascotState();
      return;
    }
    if (token !== analysisToken) return;
    if (!target) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = "No failing Run or Submit verdict recorded for this problem yet.";
        panel.appendChild(msg);
      });
      setMascotState("sad", { disabled: true, title: "Run a failing attempt first" });
      finishAnalysis(token);
      refreshMascotState();
      return;
    }

    const verdict = complexityOnly ? target.acceptedVerdict : target.failingVerdict;
    const mode = complexityOnly ? "complexity" : ANALYZER.choosePromptMode(verdict);
    const sequenceKey = `${target.session.id}:${verdict.submissionId || verdict.verdict}:${
      verdict.snapshotIndex ?? "?"
    }:${mode}`;
    if (
      !continueSequence ||
      !analysisSequence ||
      analysisSequence.key !== sequenceKey
    ) {
      analysisSequence = { key: sequenceKey, excludedBugs: [] };
    }

    const domContext = readProblemContext(slug);
    const liveSession =
      recorder && activeSlug === slug ? recorder.getSession() : null;
    const currentCode =
      liveSession && typeof liveSession.lastCode === "string"
        ? liveSession.lastCode
        : typeof target.session.lastCode === "string"
          ? target.session.lastCode
          : target.session.initialCode || "";
    const promptInfo = ANALYZER.buildAnalysisPrompt({
      // DOM may be unmounted on /submissions/.../; fall back to context stored on the session.
      title: domContext.title || target.session.problemTitle || slug,
      statement: domContext.statement || target.session.problemStatement || "",
      session: target.session,
      currentCode,
      failingVerdict: verdict,
      mode,
      excludeBugs: analysisSequence.excludedBugs.map((bug) => ({ ...bug })),
    });
    const { promptText, validIndices, predatesRecording } = promptInfo;

    let response;
    try {
      response = await sendExtensionMessage({
        type: "ANALYZE_SESSION",
        promptText,
        validIndices,
      });
    } catch (err) {
      if (token !== analysisToken) return;
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = `Extension error: ${err.message}`;
        panel.appendChild(msg);
      });
      setMascotState("sad", { disabled: true, title: "Click to try again" });
      finishAnalysis(token);
      refreshMascotState();
      return;
    }
    if (token !== analysisToken) return;

    if (!response?.ok) {
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = response?.error || "Analysis failed.";
        panel.appendChild(msg);

        if (response?.errorCode === "MISSING_API_KEY") {
          const setupBtn = document.createElement("button");
          setupBtn.type = "button";
          setupBtn.textContent = "Set up key";
          setupBtn.onclick = () => openByokPanel();
          panel.appendChild(setupBtn);

          const optsBtn = document.createElement("button");
          optsBtn.type = "button";
          optsBtn.textContent = "Open Options";
          optsBtn.style.marginLeft = "6px";
          optsBtn.onclick = () =>
            sendExtensionMessage({ type: "OPEN_OPTIONS" }).catch((err) =>
              console.warn("[leetcode-bisect] open options failed", err?.message || err)
            );
          panel.appendChild(optsBtn);
        } else {
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.textContent = "Try again";
          retryBtn.style.marginTop = "8px";
          retryBtn.style.padding = "6px 12px";
          retryBtn.style.cursor = "pointer";
          retryBtn.onclick = () =>
            handleAnalyzeClick({ continueSequence, complexityOnly });
          panel.appendChild(retryBtn);
        }
      });
      if (response?.errorCode === "MISSING_API_KEY") {
        setMascotState("key", {
          disabled: false,
          title: "Add your free Gemini key to wake the cat",
        });
      } else {
        setMascotState("sad", { disabled: true, title: "Click to try again" });
      }
      finishAnalysis(token);
      if (response?.errorCode !== "MISSING_API_KEY") refreshMascotState();
      return;
    }

    const r = response.result;
    console.log("[leetcode-bisect] analysis", r);

    if (predatesRecording) {
      const record = ANALYZER.buildPredatesAnalysisRecord({
        session: target.session,
        verdict,
        result: r,
        mode,
        timestamp: Date.now(),
      });

      setMascotState("happy", {
        disabled: false,
        title: "Bug predates edit recording",
      });
      renderPanel((panel) => {
        const heading = document.createElement("p");
        heading.style.cssText = "margin:0 0 6px;font-weight:700;";
        heading.textContent = "Bug predates recording";
        panel.appendChild(heading);

        const note = document.createElement("p");
        note.style.cssText =
          "margin:0 0 8px;padding:8px;border-left:3px solid #f0b429;background:#2b2415;color:#fde68a;";
        note.textContent =
          "This bug was already present in the current code before edit recording began. The analysis below checks the current code directly against the failing case.";
        panel.appendChild(note);

        renderTextLine(panel, "Confidence", r.confidence);
        renderTextLine(panel, "Why it is wrong", r.why_it_is_wrong);
        renderTextLine(panel, "What to do instead", r.what_to_do_instead);
        if (r.optimal_complexity) {
          renderTextLine(panel, "Optimal approach", r.optimal_complexity);
        }
        if (response.fallbackFrom) {
          const fallback = document.createElement("p");
          fallback.style.cssText = "margin:4px 0;font-size:11px;color:#fcd34d;";
          fallback.textContent = `${response.fallbackFrom} was busy, so this answer used ${response.model}.`;
          panel.appendChild(fallback);
        }
        const coachingSlot = document.createElement("div");
        coachingSlot.id = "lc-bisect-coaching";
        panel.appendChild(coachingSlot);
      });

      finishAnalysis(token);
      saveAnalysisAndCoach(record, token);
      return;
    }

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
      setMascotState("happy", { disabled: false, title: "No further distinct error found" });
      renderPanel((panel) => {
        const msg = document.createElement("p");
        msg.textContent = "No further distinct error found in this timeline.";
        panel.appendChild(msg);
      });
      finishAnalysis(token);
      return;
    }

    setMascotState("happy", { disabled: false, title: "Click to see the answer" });
    const record = {
      sessionId: target.session.id,
      problemSlug: target.session.problemSlug || slug,
      verdictSnapshotIndex: verdict.snapshotIndex ?? null,
      firstBadSnapshotIndex: r.first_bad_snapshot_index,
      verdict: verdict.verdict,
      mode,
      why: r.why_it_is_wrong,
      what: r.what_to_do_instead,
      optimalComplexity: r.optimal_complexity || "",
      confidence: r.confidence,
      timestamp: Date.now(),
    };

    renderPanel((panel) => {
      renderTextLine(panel, "First bad snapshot", `#${r.first_bad_snapshot_index}`);
      renderTextLine(panel, "Confidence", r.confidence);
      renderTextLine(panel, "Why it is wrong", r.why_it_is_wrong);
      renderTextLine(panel, "What to do instead", r.what_to_do_instead);
      if (r.optimal_complexity) {
        renderTextLine(panel, "Optimal approach", r.optimal_complexity);
      }
      if (response.fallbackFrom) {
        const note = document.createElement("p");
        note.style.cssText = "margin:4px 0;font-size:11px;color:#fcd34d;";
        note.textContent = `${response.fallbackFrom} was busy, so this answer used ${response.model}.`;
        panel.appendChild(note);
      }
      const coachingSlot = document.createElement("div");
      coachingSlot.id = "lc-bisect-coaching";
      panel.appendChild(coachingSlot);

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
    finishAnalysis(token);
    saveAnalysisAndCoach(record, token);
  }

  async function saveAnalysisAndCoach(record, token) {
    try {
      const existing =
        typeof STORAGE.getAnalyses === "function" ? await STORAGE.getAnalyses() : [];
      const coaching = STATS.mistakeCoaching(existing, record, record.timestamp);
      if (coaching && token === analysisToken) {
        const slot = document.getElementById("lc-bisect-coaching");
        if (slot) {
          const p = document.createElement("p");
          p.style.cssText =
            "margin:8px 0;padding:6px 8px;border-left:3px solid #f0b429;background:#2a2a2a;";
          p.textContent = coaching.message;
          slot.appendChild(p);
        }
      }
    } catch {
      // Coaching is a nice-to-have; never block saving the analysis.
    }
    if (token !== analysisToken) return;
    if (erasedAt > 0 && ROUTER.isEventBeforeErase(record.timestamp, erasedAt)) return;
    if (typeof STORAGE.appendAnalysis === "function") {
      STORAGE.appendAnalysis(record).catch((err) =>
        console.warn("[leetcode-bisect] analysis save failed", err)
      );
    }
  }

  // ---------- Cat mascot ----------

  // Original hand-coded SVG cat (black cat peeking over an edge, big green
  // eyes) drawn for this extension — not the Adobe Stock preview asset.
  function mascotSvg(state) {
    const effectiveState = MASCOT_STATES.includes(state) ? state : "idle";
    const leftEar =
      effectiveState === "sad" || effectiveState === "sleeping"
        ? "13,37 16,23 29,31"
        : "13,36 17,15 30,30";
    const rightEar =
      effectiveState === "sad" || effectiveState === "sleeping"
        ? "51,37 48,23 35,31"
        : "51,36 47,15 34,30";

    let eyes;
    let mouth;
    let overlay = "";
    if (effectiveState === "happy") {
      eyes =
        '<path d="M17 44 q6 -6 12 0" fill="none" stroke="#9be15d" stroke-width="2.6" stroke-linecap="round"/><path d="M35 44 q6 -6 12 0" fill="none" stroke="#9be15d" stroke-width="2.6" stroke-linecap="round"/>';
      mouth =
        '<path d="M27 52 q2.5 2.5 5 0 q2.5 2.5 5 0" fill="none" stroke="#8896a3" stroke-width="1.8" stroke-linecap="round"/>';
    } else if (effectiveState === "sleeping") {
      eyes =
        '<path d="M17 44 q6 4 12 0" fill="none" stroke="#9be15d" stroke-width="2.2" stroke-linecap="round"/><path d="M35 44 q6 4 12 0" fill="none" stroke="#9be15d" stroke-width="2.2" stroke-linecap="round"/>';
      mouth =
        '<path d="M28 53 h8" fill="none" stroke="#8896a3" stroke-width="1.8" stroke-linecap="round"/>';
      overlay =
        '<path d="M45 22 l4 -4 l0 4 l4 0 l-4 4 l0 -4 z" fill="#8896a3" opacity="0.8"/>';
    } else {
      const pupilShift = {
        idle: [1, 1],
        thinking: [-1, -2],
        sad: [0, 2],
        key: [1, 0],
        slow: [0, 1],
      }[effectiveState] || [1, 1];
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
      if (effectiveState === "key") {
        overlay =
          '<circle cx="52" cy="53" r="5" fill="#f7c948" stroke="#14181d" stroke-width="1.4"/><rect x="56" y="51.8" width="6" height="2.4" fill="#f7c948" stroke="#14181d" stroke-width="0.8"/><rect x="58.5" y="54" width="1.8" height="3" fill="#f7c948"/><circle cx="51" cy="52.5" r="1.5" fill="#14181d"/>';
      } else if (effectiveState === "slow") {
        overlay = '<path d="M48 24 l3 4 l-2 3" fill="none" stroke="#f0b429" stroke-width="1.6" stroke-linecap="round"/>';
      }
    }

    return `<svg width="38" height="38" viewBox="0 0 64 64" role="img" aria-hidden="true"><rect x="3" y="3" width="58" height="58" rx="12" fill="#f7c948"/><polygon points="${leftEar}" fill="#14181d"/><polygon points="${rightEar}" fill="#14181d"/><ellipse cx="32" cy="45" rx="21" ry="17" fill="#14181d"/><path d="M27 30 l2.5 3 2.5-3 2.5 3 2.5-3" fill="none" stroke="#14181d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 47 L21 45 M10 52 L21 50 M55 47 L43 45 M54 52 L43 50" stroke="#14181d" stroke-width="1.3" stroke-linecap="round"/>${eyes}<path d="M29.5 48.5 h5 l-2.5 3 Z" fill="#3d4a59"/>${mouth}<path d="M6 58 H58" stroke="#14181d" stroke-width="1.6"/><ellipse cx="19" cy="58" rx="6" ry="4.2" fill="#14181d"/><ellipse cx="45" cy="58" rx="6" ry="4.2" fill="#14181d"/><path d="M16.5 55.5 v3 M21 55.5 v3 M42.5 55.5 v3 M47 55.5 v3" stroke="#f7c948" stroke-width="1.2" stroke-linecap="round"/>${overlay}</svg>`;
  }

  function setMascotState(state, opts = {}) {
    const btn = document.getElementById(BUTTON_ID);
    if (!btn) return;
    const effectiveState = MASCOT_STATES.includes(state) ? state : "idle";
    btn.dataset.mascotState = effectiveState;
    btn.innerHTML = mascotSvg(effectiveState);
    const disabled = opts.disabled !== undefined ? Boolean(opts.disabled) : false;
    btn.disabled = disabled;
    btn.setAttribute("aria-disabled", disabled ? "true" : "false");
    const title = opts.title || MASCOT_TITLES[effectiveState] || MASCOT_TITLES.idle;
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }

  function findSlowAcceptedVerdict(session) {
    if (!session || !Array.isArray(session.verdicts)) return null;
    for (let i = session.verdicts.length - 1; i >= 0; i -= 1) {
      const v = session.verdicts[i];
      if (!v || typeof v.verdict !== "string") continue;
      if (v.verdict === "Accepted" && v.source === "submit") {
        const feedback = STATS.acceptedPerformanceFeedback(v);
        return feedback && (feedback.slow || feedback.heavy) ? v : null;
      }
    }
    return null;
  }

  async function hasApiKey() {
    try {
      if (typeof chrome === "undefined" || !chrome.storage?.local?.get) return false;
      const data = await chrome.storage.local.get(API_KEY_STORAGE);
      return Boolean((data?.[API_KEY_STORAGE] || "").trim());
    } catch {
      return false;
    }
  }

  async function applyMascotStateFromInfo() {
    const info = mascotInfo;
    const seq = ++mascotApplySeq;
    const keyPresent = await hasApiKey();
    if (seq !== mascotApplySeq) return;
    if (analysisInFlight) return;

    if (!info.hasFailing && !info.slowAcceptedVerdict) {
      // P0: never clickable without a failing (or flagged slow-accepted) verdict.
      setMascotState("sleeping", {
        disabled: true,
        title: "Run a failing attempt first",
      });
    } else if (!keyPresent) {
      setMascotState("key", {
        disabled: false,
        title: "Add your free Gemini key to wake the cat",
      });
    } else if (!info.hasFailing && info.slowAcceptedVerdict) {
      setMascotState("idle", {
        disabled: false,
        title: "Accepted, but slow — click to see why",
      });
    } else {
      setMascotState("idle", {
        disabled: false,
        title: "Where did I go wrong?",
      });
    }
  }

  async function refreshMascotState() {
    if (suppressAutoStartAfterErase) {
      setMascotState("sleeping", {
        disabled: true,
        title: "Run a failing attempt first",
      });
      return;
    }
    const seq = ++mascotCheckSeq;
    const slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    if (!slug) return;

    const info = {
      checked: true,
      slug,
      hasFailing: false,
      slowAcceptedVerdict: null,
    };
    if (recorder) {
      const active = recorder.getSession();
      if (ANALYZER.findLatestFailingVerdict(active)) {
        info.hasFailing = true;
      } else {
        info.slowAcceptedVerdict = findSlowAcceptedVerdict(active);
      }
    }
    if (!info.hasFailing && !info.slowAcceptedVerdict) {
      try {
        const stored = await STORAGE.getProblemSessions(slug);
        for (let i = stored.length - 1; i >= 0; i -= 1) {
          if (ANALYZER.findLatestFailingVerdict(stored[i])) {
            info.hasFailing = true;
            break;
          }
          if (!info.slowAcceptedVerdict) {
            info.slowAcceptedVerdict = findSlowAcceptedVerdict(stored[i]);
          }
        }
      } catch (err) {
        console.warn("[leetcode-bisect] mascot availability check failed", err);
      }
    }
    if (seq !== mascotCheckSeq) return;
    mascotInfo = info;
    await applyMascotStateFromInfo();
  }

  async function handleMascotClick() {
    if (analysisInFlight) return;
    const slug = activeSlug || SELECTORS.extractProblemSlug(window.location.pathname);
    if (!slug) return;
    if (!mascotInfo.checked || mascotInfo.slug !== slug) {
      await refreshMascotState();
    }
    if (!mascotInfo.hasFailing && !mascotInfo.slowAcceptedVerdict) {
      setMascotState("sleeping", {
        disabled: true,
        title: "Run a failing attempt first",
      });
      return;
    }
    if (!(await hasApiKey())) {
      openByokPanel();
      return;
    }
    if (!mascotInfo.hasFailing && mascotInfo.slowAcceptedVerdict) {
      renderAcceptedFeedback(mascotInfo.slowAcceptedVerdict);
      return;
    }
    handleAnalyzeClick();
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
#${BUTTON_ID}[data-mascot-state="sleeping"]{animation:none;opacity:.45;filter:grayscale(.7);cursor:not-allowed}
#${BUTTON_ID}[data-mascot-state="key"]{animation:none}
#${BUTTON_ID}[data-mascot-state="slow"]{animation-duration:1.6s}
#${BUTTON_ID}:disabled{cursor:not-allowed}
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
      if (existing.dataset.slug !== slug) {
        placeMascot(existing, anchor, slug);
        mascotInfo = {
          checked: false,
          slug: null,
          hasFailing: false,
          slowAcceptedVerdict: null,
        };
        setMascotState("sleeping", {
          disabled: true,
          title: "Checking for a failed attempt...",
        });
        refreshMascotState();
      }
      return;
    }

    ensureMascotStyle();
    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.addEventListener("click", handleMascotClick);
    placeMascot(btn, anchor, slug);
    setMascotState("sleeping", {
      disabled: true,
      title: "Checking for a failed attempt...",
    });
    refreshMascotState();
  }

  // Scope the observer to the Submit button's container once it exists,
  // falling back to body only until the button mounts.
  let buttonObserver = null;
  let observedRoot = null;

  function observeForButton() {
    ensureAnalyzeButton();
    if (!document.body) return;
    const submitBtn = document.querySelector(SELECTORS.SUBMIT_BUTTON_SELECTOR);
    const anchor = submitBtn ? submitBtn.closest("[data-state]") || submitBtn : null;
    const root = anchor?.parentElement || document.body;
    if (buttonObserver && observedRoot === root) return;
    if (buttonObserver) buttonObserver.disconnect();
    observedRoot = root;
    buttonObserver = new MutationObserver(() => observeForButton());
    buttonObserver.observe(root, { childList: true, subtree: true });
  }

  function installButtonObserver() {
    observeForButton();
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
      enqueueCodeState(data);
      return;
    }

    if (data.type === "SUBMISSION_STARTED") {
      handleSubmissionStarted(data).catch((err) =>
        console.warn("[leetcode-bisect] submission handling failed", err)
      );
      return;
    }

    if (data.type === "VERDICT_EVENT") {
      handleVerdictEvent(data).catch((err) =>
        console.warn("[leetcode-bisect] verdict handling failed", err)
      );
    }
  });

  async function handleDataErased(message = {}) {
    const rawMarker = Number(message.erasedAt);
    const marker = Number.isFinite(rawMarker) && rawMarker > 0 ? rawMarker : Date.now();
    erasedAt = Math.max(erasedAt, marker);
    suppressAutoStartAfterErase = true;

    if (recorder) {
      try {
        // Drop pending debounce without committing/ending (endSession would persist).
        recorder.discard();
      } catch {
        // Best-effort teardown; recorder is dropped below regardless.
      }
      recorder = null;
    }
    activeSlug = null;
    resumeContext = null;
    clearContextCaptureRetry();

    if (pendingPersistTimer !== null) {
      clearTimeout(pendingPersistTimer);
      pendingPersistTimer = null;
    }
    pendingPersist = null;

    clearSlowTimer();
    analysisToken += 1;
    analysisInFlight = false;
    analysisSequence = null;
    lastAcceptedTarget = null;
    triggerRouter.clear();

    mascotCheckSeq += 1;
    mascotApplySeq += 1;
    mascotInfo = {
      checked: false,
      slug: null,
      hasFailing: false,
      slowAcceptedVerdict: null,
    };

    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.remove();
    setMascotState("sleeping", {
      disabled: true,
      title: "Run a failing attempt first",
    });

    // Wait for any write already in the storage queue so the background can
    // delete storage only after it has settled.
    try {
      if (typeof STORAGE.whenIdle === "function") await STORAGE.whenIdle();
    } catch {
      // Continue acknowledging: the storage erase-marker guard still applies.
    }
    return { ok: true };
  }

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || message.type !== "DATA_ERASED") return false;
      handleDataErased(message).then(
        (result) => sendResponse(result),
        () => sendResponse({ ok: false })
      );
      return true;
    });
  }

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged?.addListener) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      const change = changes?.[ERASE_MARKER_KEY];
      if (!change) return;
      const marker = Number(change.newValue);
      if (!Number.isFinite(marker) || marker <= 0 || marker <= erasedAt) return;
      // Tab missed or raced the DATA_ERASED broadcast (asleep/frozen/loading):
      // tear down local state and enter suppression mode on the marker itself.
      handleDataErased({ erasedAt: marker }).catch(() => {});
    });
  }

  window.addEventListener("pagehide", () => {
    endCurrentSession("leave");
  });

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

  function boot() {
    syncRoute(window.location.href);
    sendInit();
    installButtonObserver();
    refreshMascotState();
  }

  // Programmatic injection may run while the document is still loading.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
