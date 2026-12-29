/**
 * Runs in the page MAIN world so we can read window.monaco directly.
 * Uses model.getValue() because Monaco virtualizes DOM lines and omits off-screen text.
 */
(() => {
  if (window.__LC_BISECT_PAGE_BRIDGE__) return;
  window.__LC_BISECT_PAGE_BRIDGE__ = true;

  let config = null;
  let started = false;
  let activeModel = null;
  let activeContentSub = null;
  let activeLangSub = null;
  let globalHooksInstalled = false;

  function isCandidateModel(model) {
    if (!model || typeof model.getValue !== "function" || !config) return false;
    const lang = model.getLanguageId?.() ?? "";
    return !config.IGNORED_MODEL_LANGUAGES.includes(lang);
  }

  function pickSolutionModel() {
    const editorApi = window.monaco?.editor;
    if (!editorApi || typeof editorApi.getModels !== "function") return null;

    const candidates = editorApi.getModels().filter(isCandidateModel);
    if (candidates.length === 0) return null;

    // Prefer a model currently bound to a connected Monaco editor instance.
    if (typeof editorApi.getEditors === "function") {
      const editors = editorApi.getEditors();
      for (const editor of editors) {
        const model = editor.getModel?.();
        const domNode = editor.getDomNode?.();
        if (model && candidates.includes(model) && (!domNode || domNode.isConnected)) {
          return model;
        }
      }
    }

    // Fallback: pick the most recently created non-ignored model.
    return candidates[candidates.length - 1];
  }

  function postCodeState(model, reason) {
    if (!model || !config) return;
    window.postMessage(
      {
        source: config.MESSAGE_SOURCE_PAGE,
        type: "CODE_STATE",
        reason,
        code: model.getValue(),
        language: model.getLanguageId?.() ?? null,
        modelUri: model.uri?.toString?.() ?? null,
        url: window.location.href,
      },
      window.location.origin
    );
  }

  function clearModelSubscriptions() {
    activeContentSub?.dispose?.();
    activeLangSub?.dispose?.();
    activeContentSub = null;
    activeLangSub = null;
  }

  function attachToModel(model, reason) {
    if (!model || model === activeModel) return;

    clearModelSubscriptions();
    activeModel = model;

    if (typeof model.onDidChangeContent === "function") {
      activeContentSub = model.onDidChangeContent(() => {
        postCodeState(activeModel, "change");
      });
    }

    if (typeof model.onDidChangeLanguage === "function") {
      activeLangSub = model.onDidChangeLanguage(() => {
        if (!isCandidateModel(activeModel)) {
          activeModel = null;
          clearModelSubscriptions();
          syncModel("language-change");
          return;
        }
        postCodeState(activeModel, "language-change");
      });
    }

    postCodeState(model, reason);
  }

  function syncModel(reason) {
    const candidate = pickSolutionModel();
    if (!candidate) {
      // Do not keep subscriptions to a stale/unmounted model: it would keep
      // posting old code under a new SPA URL.
      if (activeModel) {
        clearModelSubscriptions();
        activeModel = null;
      }
      return false;
    }
    if (candidate !== activeModel) {
      attachToModel(candidate, reason);
    }
    return true;
  }

  function installMonacoHooks() {
    if (globalHooksInstalled) return;
    const editorApi = window.monaco?.editor;
    if (!editorApi) return;

    globalHooksInstalled = true;

    if (typeof editorApi.onDidCreateModel === "function") {
      editorApi.onDidCreateModel(() => {
        // Defer one tick so the newly created model has its language/editor bound.
        setTimeout(() => syncModel("model-created"), 0);
      });
    }

    if (typeof editorApi.onWillDisposeModel === "function") {
      editorApi.onWillDisposeModel((disposed) => {
        if (disposed === activeModel) {
          clearModelSubscriptions();
          activeModel = null;
          setTimeout(() => syncModel("model-disposed"), 0);
        }
      });
    }
  }

  function installHistoryHooks() {
    let lastUrl = window.location.href;
    const notifyIfChanged = () => {
      const nextUrl = window.location.href;
      if (nextUrl === lastUrl) return;
      lastUrl = nextUrl;
      if (config) {
        window.postMessage(
          { source: config.MESSAGE_SOURCE_PAGE, type: "URL_CHANGE", url: nextUrl },
          window.location.origin
        );
      }
      // Re-sync Monaco model after SPA route transitions settle.
      setTimeout(() => syncModel("url-change"), 200);
    };

    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      if (typeof original === "function") {
        history[method] = function (...args) {
          const result = original.apply(this, args);
          notifyIfChanged();
          return result;
        };
      }
    }
    window.addEventListener("popstate", notifyIfChanged);
  }

  const seenCheckIds = new Set();
  const submissionTriggerById = new Map();
  const triggersById = new Map();
  let triggerCounter = 0;
  let lastTrigger = null;
  let lastTriggerSource = "unknown";

  function resolveRequestUrl(urlLike) {
    let raw = "";
    if (typeof urlLike === "string") raw = urlLike;
    else if (urlLike && typeof urlLike.url === "string") raw = urlLike.url;
    if (!raw) return "";
    try {
      return new URL(raw, window.location.href).href;
    } catch {
      return raw;
    }
  }

  function extractSlugFromUrl(url) {
    if (!url) return null;
    try {
      const pathname = new URL(url, window.location.href).pathname;
      const match = /\/problems\/([^/]+)/.exec(pathname);
      return match ? match[1] : null;
    } catch {
      const match = /\/problems\/([^/]+)/.exec(String(url));
      return match ? match[1] : null;
    }
  }

  function extractCheckId(url) {
    const match = url.match(/\/submissions\/detail\/([^/]+)\//);
    return match ? match[1] : null;
  }

  function isCheckUrl(url) {
    const endpoints = config?.VERDICT_ENDPOINTS;
    if (!endpoints || typeof url !== "string") return false;
    return (
      url.includes(endpoints.CHECK_PATH_MARKER) &&
      url.includes(endpoints.CHECK_PATH_SUFFIX)
    );
  }

  function rememberTrigger(trigger) {
    triggersById.set(trigger.triggerId, trigger);
    while (triggersById.size > 80) {
      const oldestKey = triggersById.keys().next().value;
      triggersById.delete(oldestKey);
    }
    lastTrigger = trigger;
  }

  // Called at submit/run request START (before the network response). Carries the
  // origin problem/page so the eventual verdict can be routed and cut off at the
  // snapshot state the user actually submitted, even after SPA navigation or
  // typing while the check polls.
  function beginSubmissionTrigger(kind, requestUrl) {
    const trigger = {
      triggerId: `trg_${Date.now().toString(36)}_${++triggerCounter}`,
      kind,
      requestUrl,
      slug: extractSlugFromUrl(requestUrl),
      pageUrl: window.location.href,
      startedAt: Date.now(),
    };
    rememberTrigger(trigger);
    lastTriggerSource = kind;
    if (config) {
      try {
        window.postMessage(
          {
            source: config.MESSAGE_SOURCE_PAGE,
            type: "SUBMISSION_STARTED",
            triggerId: trigger.triggerId,
            kind,
            url: requestUrl,
            slug: trigger.slug,
            pageUrl: trigger.pageUrl,
            startedAt: trigger.startedAt,
          },
          window.location.origin
        );
      } catch {
        // Never disrupt LeetCode's request.
      }
    }
    return trigger;
  }

  function bindSubmissionId(trigger, id) {
    if (id === undefined || id === null) return;
    const record = trigger || lastTrigger;
    if (!record) return;
    submissionTriggerById.set(String(id), record);
    while (submissionTriggerById.size > 200) {
      const oldestKey = submissionTriggerById.keys().next().value;
      submissionTriggerById.delete(oldestKey);
    }
  }

  function handleSubmissionPayload(kind, data, trigger) {
    if (!data || typeof data !== "object") return;
    const idField = kind === "submit" ? "submission_id" : "interpret_id";
    if (data[idField] === undefined || data[idField] === null) return;
    const activeTrigger = trigger || beginSubmissionTrigger(kind, window.location.href);
    bindSubmissionId(activeTrigger, data[idField]);
  }

  function handleCheckPayload(url, payload) {
    if (!config) return;
    if (!payload || (payload.finished !== true && payload.state !== "SUCCESS")) {
      return;
    }
    const payloadId =
      payload.submission_id !== undefined && payload.submission_id !== null
        ? String(payload.submission_id)
        : null;
    const urlCheckId = extractCheckId(url);
    const checkId = payloadId ?? urlCheckId;
    const dedupeKey = checkId ? `${checkId}:${payload.status_code ?? ""}` : url;
    if (seenCheckIds.has(dedupeKey)) return;
    seenCheckIds.add(dedupeKey);
    while (seenCheckIds.size > 500) {
      const oldestKey = seenCheckIds.values().next().value;
      seenCheckIds.delete(oldestKey);
    }

    let trigger = null;
    if (payloadId) trigger = submissionTriggerById.get(payloadId) || null;
    if (!trigger && urlCheckId) trigger = submissionTriggerById.get(urlCheckId) || null;
    if (!trigger && lastTrigger) {
      const inferredRun = Boolean(urlCheckId && urlCheckId.startsWith("runcode_"));
      if (
        (inferredRun && lastTrigger.kind === "run") ||
        (!inferredRun && lastTrigger.kind === "submit")
      ) {
        trigger = lastTrigger;
      }
    }

    const sourceType =
      trigger?.kind ||
      (checkId && checkId.startsWith("runcode_") ? "run" : lastTriggerSource);
    const originPageUrl = trigger?.pageUrl || window.location.href;
    const originSlug = trigger?.slug || extractSlugFromUrl(originPageUrl);

    window.postMessage(
      {
        source: config.MESSAGE_SOURCE_PAGE,
        type: "VERDICT_EVENT",
        url: originPageUrl,
        originUrl: originPageUrl,
        originSlug,
        triggerId: trigger?.triggerId || null,
        triggeredAt: trigger?.startedAt || null,
        checkUrl: url,
        checkId,
        sourceType,
        payload,
      },
      window.location.origin
    );
  }

  function getFetchMethod(args) {
    const explicit = args[1]?.method;
    if (explicit) return String(explicit).toUpperCase();
    const fromRequest = args[0] && typeof args[0] === "object" ? args[0].method : null;
    return String(fromRequest || "GET").toUpperCase();
  }

  function installFetchHook() {
    if (window.__LC_BISECT_FETCH_HOOKED__ || typeof window.fetch !== "function") return;
    window.__LC_BISECT_FETCH_HOOKED__ = true;

    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      let url = "";
      let trigger = null;
      let triggerKind = null;
      try {
        url = resolveRequestUrl(args[0]);
        const method = getFetchMethod(args);
        const endpoints = config?.VERDICT_ENDPOINTS;
        if (endpoints && url && method === "POST" && !isCheckUrl(url)) {
          if (url.includes(endpoints.SUBMIT_PATH_MARKER)) {
            triggerKind = "submit";
            trigger = beginSubmissionTrigger("submit", url);
          } else if (url.includes(endpoints.RUN_PATH_MARKER)) {
            triggerKind = "run";
            trigger = beginSubmissionTrigger("run", url);
          }
        }
      } catch {
        // Never disrupt LeetCode's own fetch pipeline.
      }

      const response = await origFetch.apply(this, args);
      try {
        const endpoints = config?.VERDICT_ENDPOINTS;
        if (!endpoints || !url) return response;
        if (trigger) {
          if (response.ok) {
            response
              .clone()
              .json()
              .then((data) => handleSubmissionPayload(triggerKind, data, trigger))
              .catch(() => {});
          }
        } else if (isCheckUrl(url) && response.ok) {
          response
            .clone()
            .json()
            .then((payload) => handleCheckPayload(url, payload))
            .catch(() => {});
        }
      } catch {
        // Never disrupt LeetCode's own fetch pipeline.
      }
      return response;
    };
  }

  // Some LeetCode flows still use XMLHttpRequest; wrap it too and share the
  // same endpoint/dedupe handler as fetch so verdict capture is transport-agnostic.
  function installXhrHook() {
    if (window.__LC_BISECT_XHR_HOOKED__ || typeof XMLHttpRequest === "undefined") return;
    window.__LC_BISECT_XHR_HOOKED__ = true;
    const proto = XMLHttpRequest.prototype;
    const origOpen = proto.open;
    const origSend = proto.send;

    proto.open = function (method, url) {
      try {
        this.__lcBisectUrl = resolveRequestUrl(typeof url === "string" ? url : String(url || ""));
        this.__lcBisectMethod = String(method || "GET").toUpperCase();
      } catch {
        this.__lcBisectUrl = "";
        this.__lcBisectMethod = "GET";
      }
      return origOpen.apply(this, arguments);
    };

    proto.send = function () {
      const xhr = this;
      const url = xhr.__lcBisectUrl || "";
      const method = xhr.__lcBisectMethod || "GET";
      const endpoints = config?.VERDICT_ENDPOINTS;
      if (endpoints && url) {
        let trigger = null;
        if (method === "POST" && !isCheckUrl(url)) {
          if (url.includes(endpoints.SUBMIT_PATH_MARKER)) {
            trigger = beginSubmissionTrigger("submit", url);
          } else if (url.includes(endpoints.RUN_PATH_MARKER)) {
            trigger = beginSubmissionTrigger("run", url);
          }
        }
        const isCheck = !trigger && isCheckUrl(url);
        if (trigger || isCheck) {
          xhr.addEventListener(
            "load",
            () => {
              try {
                if (xhr.status < 200 || xhr.status >= 300) return;
                let payload = null;
                if (xhr.responseType === "json" && xhr.response && typeof xhr.response === "object") {
                  payload = xhr.response;
                } else {
                  payload = JSON.parse(xhr.responseText);
                }
                if (trigger) {
                  handleSubmissionPayload(trigger.kind, payload, trigger);
                } else if (isCheck) {
                  handleCheckPayload(url, payload);
                }
              } catch {
                // Ignore non-JSON/partial responses.
              }
            },
            { once: true }
          );
        }
      }
      return origSend.apply(this, arguments);
    };
  }

  function startWatching() {
    if (started) return;
    started = true;
    installHistoryHooks();
    installFetchHook();
    installXhrHook();

    // Monaco mounts asynchronously after document_idle; poll briefly until ready.
    const MAX_POLLS = 80;
    let polls = 0;
    const pollTimer = setInterval(() => {
      polls += 1;
      if (window.monaco?.editor) {
        installMonacoHooks();
        if (syncModel("init")) {
          clearInterval(pollTimer);
          return;
        }
      }
      if (polls >= MAX_POLLS) {
        clearInterval(pollTimer);
      }
    }, 250);
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data) return;

    if (data.type === "LC_BISECT_INIT" && data.config) {
      config = data.config;
      startWatching();
      return;
    }

    if (config && data.source === config.MESSAGE_SOURCE_CONTENT && data.type === "READ_CODE") {
      const reason = typeof data.reason === "string" && data.reason ? data.reason : "on-demand";
      const prevModel = activeModel;
      const ok = syncModel(reason);
      if (ok && activeModel && activeModel === prevModel) {
        postCodeState(activeModel, reason);
      }
    }
  });

  window.postMessage({ type: "LC_BISECT_BRIDGE_READY" }, window.location.origin);
})();
