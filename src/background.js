/**
 * MV3 background service worker.
 * Performs Gemini API calls only on explicit user click so keys stay out of page contexts.
 */
importScripts("analyzer.js");

const KEY_STORAGE = "lc_bisect_gemini_api_key";
const MODEL_STORAGE = "lc_bisect_gemini_model";

async function analyzeWithGemini({ promptText, validIndices }) {
  const settings = await chrome.storage.local.get([KEY_STORAGE, MODEL_STORAGE]);
  const apiKey = (settings[KEY_STORAGE] || "").trim();
  const model = (settings[MODEL_STORAGE] || LC_BISECT_ANALYZER.DEFAULT_MODEL).trim();

  if (!apiKey) {
    return {
      ok: false,
      errorCode: "MISSING_API_KEY",
      error: "No Gemini API key configured. Open Extension Options to add your key.",
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;
  const requestBody = LC_BISECT_ANALYZER.buildGeminiRequestBody(promptText);

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(requestBody),
    });
  } catch (err) {
    return { ok: false, error: `Network error calling Gemini API: ${err.message}` };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return { ok: false, error: `Gemini returned HTTP ${response.status} (non-JSON).` };
  }

  if (!response.ok) {
    const apiMsg = data?.error?.message || `HTTP ${response.status}`;
    return { ok: false, error: `Gemini API error (${model}): ${apiMsg}` };
  }

  const rawText = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p?.text || "")
    .join("");

  const validation = LC_BISECT_ANALYZER.parseAndValidateAnalysis(rawText, validIndices);
  if (!validation.ok) {
    return {
      ok: false,
      error: validation.error,
      rawText: rawText.slice(0, 500),
    };
  }

  return {
    ok: true,
    model,
    result: validation.result,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;

  if (message.type === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "ANALYZE_SESSION") {
    analyzeWithGemini(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
