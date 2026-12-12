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

  function startWatching() {
    if (started) return;
    started = true;
    installHistoryHooks();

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
