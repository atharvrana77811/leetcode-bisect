const KEY_STORAGE = "lc_bisect_gemini_api_key";
const MODEL_STORAGE = "lc_bisect_gemini_model";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const PRESET_MODELS = new Set(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);

const apiKeyInput = document.getElementById("apiKey");
const modelPreset = document.getElementById("modelPreset");
const customModelInput = document.getElementById("customModel");
const saveBtn = document.getElementById("saveBtn");
const clearBtn = document.getElementById("clearBtn");
const exportBtn = document.getElementById("exportBtn");
const statusEl = document.getElementById("status");

function syncCustomVisibility() {
  customModelInput.style.display = modelPreset.value === "custom" ? "block" : "none";
}

function showStatus(msg) {
  statusEl.textContent = msg;
}

async function loadSettings() {
  const data = await chrome.storage.local.get([KEY_STORAGE, MODEL_STORAGE]);
  apiKeyInput.value = data[KEY_STORAGE] || "";
  const savedModel = data[MODEL_STORAGE] || DEFAULT_MODEL;
  if (PRESET_MODELS.has(savedModel)) {
    modelPreset.value = savedModel;
  } else {
    modelPreset.value = "custom";
    customModelInput.value = savedModel;
  }
  syncCustomVisibility();
}

modelPreset.addEventListener("change", syncCustomVisibility);

saveBtn.addEventListener("click", async () => {
  const apiKey = apiKeyInput.value.trim();
  const model =
    modelPreset.value === "custom"
      ? customModelInput.value.trim() || DEFAULT_MODEL
      : modelPreset.value;

  await chrome.storage.local.set({
    [KEY_STORAGE]: apiKey,
    [MODEL_STORAGE]: model,
  });
  showStatus(apiKey ? `Saved (model: ${model}).` : "Saved without API key.");
});

exportBtn.addEventListener("click", async () => {
  try {
    if (typeof LC_BISECT_STORAGE === "undefined") {
      showStatus("Export failed: session storage module not loaded.");
      return;
    }
    // getAllProblemSessions filters to lc_bisect_problem:* keys, so the API key is excluded.
    const all = await LC_BISECT_STORAGE.getAllProblemSessions();
    const count = Object.values(all).reduce(
      (n, sessions) => n + (Array.isArray(sessions) ? sessions.length : 0),
      0
    );
    if (count === 0) {
      showStatus("No sessions to export yet. Solve a problem on LeetCode first.");
      return;
    }
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `leetcode-bisect-sessions-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showStatus(`Exported ${count} session(s).`);
  } catch (err) {
    showStatus(`Export failed: ${err.message}`);
  }
});

clearBtn.addEventListener("click", async () => {
  apiKeyInput.value = "";
  await chrome.storage.local.remove(KEY_STORAGE);
  showStatus("API key cleared.");
});

loadSettings();
