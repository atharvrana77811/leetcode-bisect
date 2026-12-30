/**
 * MV3 background service worker.
 * - Injects content scripts only on LeetCode problem pages (lower page-load cost).
 * - Performs Gemini API calls only on explicit user click so keys stay out of page contexts.
 */
importScripts("analyzer.js");

const KEY_STORAGE = "lc_bisect_gemini_api_key";
const MODEL_STORAGE = "lc_bisect_gemini_model";
const AI_STUDIO_URL = "https://aistudio.google.com/apikey";
const PROBLEM_KEY_PREFIX = "lc_bisect_problem:";
const ACTIVE_CACHE_PREFIX = "lc_bisect_active:";
const ANALYSES_KEY = "lc_bisect_analyses";
const ERASE_MARKER_KEY = "lc_bisect_erased_at";

const PROBLEM_URL_PATTERN = /^https:\/\/leetcode\.com\/problems\/[^/?#]+/;
const PAGE_SCRIPTS = ["src/page-bridge.js"];
const CONTENT_SCRIPTS = [
  "src/selectors.js",
  "src/diff.js",
  "src/verdict.js",
  "src/session.js",
  "src/storage.js",
  "src/analyzer.js",
  "src/stats.js",
  "src/trigger-router.js",
  "src/content.js",
];

function isProblemUrl(url) {
  return typeof url === "string" && PROBLEM_URL_PATTERN.test(url);
}

async function injectIntoTab(tabId, url) {
  if (!isProblemUrl(url) || !chrome.scripting?.executeScript) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      files: PAGE_SCRIPTS,
    });
    // Static content scripts may already be present; avoid re-injecting them.
    const [{ result: alreadyLoaded } = {}] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      func: () => Boolean(window.__LC_BISECT_CONTENT_LOADED__),
    });
    if (alreadyLoaded) return;
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      files: CONTENT_SCRIPTS,
    });
  } catch (err) {
    // Tab closed/navigated away or restricted page: nothing to inject.
    console.warn("[leetcode-bisect] injection skipped", err?.message || err);
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    injectIntoTab(tabId, changeInfo.url);
    return;
  }
  if (changeInfo.status === "complete" && isProblemUrl(tab?.url)) {
    injectIntoTab(tabId, tab.url);
  }
});

function injectExistingProblemTabs() {
  if (!chrome.tabs?.query) return;
  chrome.tabs
    .query({ url: "https://leetcode.com/problems/*" })
    .then((tabs) => {
      for (const tab of tabs) {
        if (tab?.id !== undefined && isProblemUrl(tab.url)) injectIntoTab(tab.id, tab.url);
      }
    })
    .catch(() => {});
}

chrome.runtime.onInstalled.addListener(injectExistingProblemTabs);
chrome.runtime.onStartup.addListener(injectExistingProblemTabs);

// Allow content scripts to write the memory-backed active-session cache.
function configureSessionCache() {
  try {
    const pending = chrome.storage.session?.setAccessLevel?.({
      accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS",
    });
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    // Older Chromium without setAccessLevel: cache writes fail harmlessly.
  }
}
configureSessionCache();
chrome.runtime.onInstalled.addListener(configureSessionCache);
chrome.runtime.onStartup.addListener(configureSessionCache);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestGeminiModel(model, apiKey, body) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return {
      ok: false,
      model,
      status: 0,
      transient: false,
      error: `Network error calling Gemini API: ${err.message}`,
    };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return {
      ok: false,
      model,
      status: response.status,
      transient: LC_BISECT_ANALYZER.isTransientGeminiFailure(response.status, null),
      error: `Gemini returned HTTP ${response.status} (non-JSON).`,
    };
  }

  if (!response.ok) {
    const apiMsg = data?.error?.message || `HTTP ${response.status}`;
    return {
      ok: false,
      model,
      status: response.status,
      transient: LC_BISECT_ANALYZER.isTransientGeminiFailure(response.status, data),
      error: `Gemini API error (${model}): ${apiMsg}`,
    };
  }

  const rawText = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p?.text || "")
    .join("");
  return { ok: true, model, rawText };
}

// Retries the primary model once for temporary capacity spikes, then falls back
// to the other preset model for this request only (saved preference is unchanged).
async function generateWithFallback({ model, apiKey, body, retryDelayMs = 800 }) {
  const order = LC_BISECT_ANALYZER.getModelAttemptOrder(model);
  const primary = order[0];
  let last = null;

  for (let i = 0; i < order.length; i += 1) {
    const candidate = order[i];
    const attempts = i === 0 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const res = await requestGeminiModel(candidate, apiKey, body);
      if (res.ok) {
        return {
          ...res,
          fallbackFrom: candidate === primary ? null : primary,
        };
      }
      last = res;
      if (!res.transient) {
        return {
          ...res,
          errorCode: res.status === 0 ? "NETWORK_ERROR" : "GEMINI_ERROR",
        };
      }
      if (attempt < attempts - 1) await sleep(retryDelayMs);
    }
  }

  return {
    ...last,
    errorCode: "MODEL_BUSY",
    triedModels: order,
  };
}

async function analyzeWithGemini({ promptText, validIndices }) {
  const settings = await chrome.storage.local.get([KEY_STORAGE, MODEL_STORAGE]);
  const apiKey = (settings[KEY_STORAGE] || "").trim();
  const model =
    (settings[MODEL_STORAGE] || LC_BISECT_ANALYZER.DEFAULT_MODEL).trim() ||
    LC_BISECT_ANALYZER.DEFAULT_MODEL;

  if (!apiKey) {
    return {
      ok: false,
      errorCode: "MISSING_API_KEY",
      error: "No Gemini API key configured. Add your key in the cat panel or Extension Options.",
    };
  }

  const requestBody = LC_BISECT_ANALYZER.buildGeminiRequestBody(promptText);
  const generated = await generateWithFallback({ model, apiKey, body: requestBody });
  if (!generated.ok) {
    const busyHint =
      generated.errorCode === "MODEL_BUSY"
        ? ` Both Gemini models are busy right now (${generated.triedModels.join(
            ", "
          )}). Please try again in a moment.`
        : "";
    return {
      ok: false,
      errorCode: generated.errorCode,
      error: `${generated.error}${busyHint}`,
    };
  }

  const validation = LC_BISECT_ANALYZER.parseAndValidateAnalysis(
    generated.rawText,
    validIndices
  );
  if (!validation.ok) {
    return {
      ok: false,
      error: validation.error,
      rawText: generated.rawText.slice(0, 500),
    };
  }

  return {
    ok: true,
    model: generated.model,
    fallbackFrom: generated.fallbackFrom,
    result: validation.result,
  };
}

// Inline BYOK: tests a pasted key against the real endpoint and only saves it
// when Gemini answers OK, so the UI can show a green check immediately.
async function setupApiKey({ apiKey, model }) {
  const key = String(apiKey || "").trim();
  if (!key) return { ok: false, error: "Paste a Gemini API key first." };

  const settings = await chrome.storage.local.get([MODEL_STORAGE]);
  const chosenModel =
    String(model || settings[MODEL_STORAGE] || LC_BISECT_ANALYZER.DEFAULT_MODEL).trim() ||
    LC_BISECT_ANALYZER.DEFAULT_MODEL;

  const generated = await generateWithFallback({
    model: chosenModel,
    apiKey: key,
    retryDelayMs: 500,
    body: {
      contents: [{ parts: [{ text: "Reply with OK" }] }],
      generationConfig: { maxOutputTokens: 8 },
    },
  });

  if (!generated.ok) {
    if (generated.errorCode === "MODEL_BUSY") {
      return {
        ok: false,
        error:
          "Key could not be tested because both Gemini models are busy right now. Please try again in a moment.",
      };
    }
    return {
      ok: false,
      error: `Key test failed (${generated.error}). Check the key and try again.`,
    };
  }

  await chrome.storage.local.set({
    [KEY_STORAGE]: key,
    [MODEL_STORAGE]: chosenModel,
  });
  return { ok: true, model: chosenModel, testedWith: generated.model };
}

function sendMessageToTab(tabId, message, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => done({ timeout: true }), timeoutMs);
    try {
      const pending = chrome.tabs.sendMessage(tabId, message);
      if (pending && typeof pending.then === "function") {
        pending.then(done, () => done({ error: true }));
      } else {
        done({ unknown: true });
      }
    } catch {
      done({ error: true });
    }
  });
}

async function eraseAllData() {
  const erasedAt = Date.now();
  // 0) Stamp the erase marker FIRST. The storage layer rejects any write whose
  //    session/analysis started before this timestamp, closing the window for
  //    tabs that are asleep/frozen/loading and miss the broadcast below.
  await chrome.storage.local.set({ [ERASE_MARKER_KEY]: erasedAt });

  let problemTabs = [];
  try {
    const tabs = await chrome.tabs.query({});
    problemTabs = tabs.filter((tab) => tab && tab.id !== undefined && isProblemUrl(tab.url));
  } catch {
    problemTabs = [];
  }

  // 1) Ask every open problem tab to discard its in-memory recorder/timers and
  //    let in-flight writes settle BEFORE we delete storage, so stale state
  //    cannot resurrect erased sessions after this returns.
  const tabResults = await Promise.all(
    problemTabs.map((tab) =>
      sendMessageToTab(tab.id, { type: "DATA_ERASED", reason: "erase-all", erasedAt })
    )
  );

  const all = (await chrome.storage.local.get(null)) || {};
  const problemKeys = Object.keys(all).filter((key) => key.startsWith(PROBLEM_KEY_PREFIX));
  const sessionCount = problemKeys.reduce(
    (count, key) => count + (Array.isArray(all[key]) ? all[key].length : 0),
    0
  );
  const analysisCount = Array.isArray(all[ANALYSES_KEY]) ? all[ANALYSES_KEY].length : 0;
  const removeKeys = [...problemKeys, KEY_STORAGE, ANALYSES_KEY].filter(
    (key) => key in all
  );
  if (removeKeys.length > 0) await chrome.storage.local.remove(removeKeys);

  if (chrome.storage.session?.get) {
    try {
      const sessionAll = await chrome.storage.session.get(null);
      const cacheKeys = Object.keys(sessionAll || {}).filter((key) =>
        key.startsWith(ACTIVE_CACHE_PREFIX)
      );
      if (cacheKeys.length > 0) await chrome.storage.session.remove(cacheKeys);
    } catch {
      // Session cache is best-effort.
    }
  }

  return {
    ok: true,
    sessions: sessionCount,
    analyses: analysisCount,
    tabsNotified: problemTabs.length,
    tabsAcked: tabResults.filter((result) => result && result.ok).length,
    erasedAt,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;

  if (message.type === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "OPEN_AI_STUDIO") {
    chrome.tabs
      .create({ url: AI_STUDIO_URL })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "SETUP_API_KEY" || message.type === "TEST_AND_SAVE_API_KEY") {
    setupApiKey(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "SET_MODEL") {
    const model = String(message.model || "").trim();
    if (!model) {
      sendResponse({ ok: false, error: "Model id is required." });
      return false;
    }
    chrome.storage.local
      .set({ [MODEL_STORAGE]: model })
      .then(() => sendResponse({ ok: true, model }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "ANALYZE_SESSION") {
    analyzeWithGemini(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "ERASE_ALL_DATA") {
    eraseAllData()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
