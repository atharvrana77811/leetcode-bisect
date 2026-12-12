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
    if (!candidate) return false;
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
  const submissionSourceById = new Map();
  let lastTriggerSource = "unknown";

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

  function installFetchHook() {
    if (window.__LC_BISECT_FETCH_HOOKED__ || typeof window.fetch !== "function") return;
    window.__LC_BISECT_FETCH_HOOKED__ = true;

    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      const response = await origFetch.apply(this, args);
      try {
        const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        const endpoints = config?.VERDICT_ENDPOINTS;
        if (!endpoints || !url) return response;

        if (url.includes(endpoints.SUBMIT_PATH_MARKER)) {
          lastTriggerSource = "submit";
          if (response.ok) {
            response
              .clone()
              .json()
              .then((data) => {
                if (data?.submission_id !== undefined) {
                  submissionSourceById.set(String(data.submission_id), "submit");
                }
              })
              .catch(() => {});
          }
        } else if (url.includes(endpoints.RUN_PATH_MARKER)) {
          lastTriggerSource = "run";
          if (response.ok) {
            response
              .clone()
              .json()
              .then((data) => {
                if (data?.interpret_id !== undefined) {
                  submissionSourceById.set(String(data.interpret_id), "run");
                }
              })
              .catch(() => {});
          }
        } else if (isCheckUrl(url) && response.ok) {
          response
            .clone()
            .json()
            .then((payload) => {
              if (!payload || (payload.finished !== true && payload.state !== "SUCCESS")) {
                return;
              }
              const checkId =
                payload.submission_id !== undefined && payload.submission_id !== null
                  ? String(payload.submission_id)
                  : extractCheckId(url);
              const dedupeKey = checkId ? `${checkId}:${payload.status_code ?? ""}` : url;
              if (seenCheckIds.has(dedupeKey)) return;
              seenCheckIds.add(dedupeKey);

              const sourceType =
                (checkId && submissionSourceById.get(checkId)) ||
                (checkId && checkId.startsWith("runcode_") ? "run" : lastTriggerSource);

              window.postMessage(
                {
                  source: config.MESSAGE_SOURCE_PAGE,
                  type: "VERDICT_EVENT",
                  url: window.location.href,
                  checkUrl: url,
                  checkId,
                  sourceType,
                  payload,
                },
                window.location.origin
              );
            })
            .catch(() => {});
        }
      } catch {
        // Never disrupt LeetCode's own fetch pipeline.
      }
      return response;
    };
  }

  function startWatching() {
    if (started) return;
    started = true;
    installHistoryHooks();
    installFetchHook();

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
      const prevModel = activeModel;
      syncModel("on-demand");
      if (activeModel && activeModel === prevModel) {
        postCodeState(activeModel, "on-demand");
      }
    }
  });

  window.postMessage({ type: "LC_BISECT_BRIDGE_READY" }, window.location.origin);
})();
