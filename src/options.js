const KEY_STORAGE = "lc_bisect_gemini_api_key";
const MODEL_STORAGE = "lc_bisect_gemini_model";
const DEFAULT_MODEL = "gemini-3.8-flash";
const PRESET_MODELS = new Set(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);

const apiKeyInput = document.getElementById("apiKey");
const modelPreset = document.getElementById("modelPreset");
const customModelInput = document.getElementById("customModel");
const saveBtn = document.getElementById("saveBtn");
const clearBtn = document.getElementById("clearBtn");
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

clearBtn.addEventListener("click", async () => {
  apiKeyInput.value = "";
  await chrome.storage.local.remove(KEY_STORAGE);
  showStatus("API key cleared.");
});

loadSettings();
