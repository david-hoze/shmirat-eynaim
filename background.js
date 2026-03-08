// background.js — Face detection + gender classification engine

let modelsLoaded = false;
let modelsLoading = false;
let blockingEnabled = true;
let whitelist = [];

// Per-session cache: URL → { containsWomen: boolean }
const analysisCache = new Map();

// --- State management ---

async function loadState() {
  const data = await browser.storage.local.get(["blockingEnabled", "whitelist"]);
  if (data.blockingEnabled !== undefined) {
    blockingEnabled = data.blockingEnabled;
  }
  if (data.whitelist) {
    whitelist = data.whitelist;
  }
}

async function saveState() {
  await browser.storage.local.set({ blockingEnabled, whitelist });
}

// --- Domain helpers ---

function getDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function isDomainWhitelisted(url) {
  const domain = getDomain(url);
  return whitelist.some(
    (d) => domain === d || domain.endsWith("." + d)
  );
}

// --- Model loading ---

async function loadModels() {
  if (modelsLoaded || modelsLoading) return modelsLoaded;
  modelsLoading = true;

  try {
    const modelPath = browser.runtime.getURL("models");
    await faceapi.nets.tinyFaceDetector.loadFromUri(modelPath);
    await faceapi.nets.ageGenderNet.loadFromUri(modelPath);
    modelsLoaded = true;
    console.log("[Shmirat Eynaim] Models loaded successfully");
  } catch (err) {
    console.error("[Shmirat Eynaim] Failed to load models:", err);
    modelsLoaded = false;
  }

  modelsLoading = false;
  return modelsLoaded;
}

// --- Image analysis ---

async function analyzeImageData(imageDataUrl) {
  // Check cache first
  if (analysisCache.has(imageDataUrl)) {
    return analysisCache.get(imageDataUrl);
  }

  // Ensure models are loaded
  if (!modelsLoaded) {
    const loaded = await loadModels();
    if (!loaded) {
      // Strict mode: if models can't load, hide the image
      return { containsWomen: true, error: "models_not_loaded" };
    }
  }

  try {
    // Create an image bitmap from the data URL
    const response = await fetch(imageDataUrl);
    const blob = await response.blob();
    const imageBitmap = await createImageBitmap(blob);

    // Draw to OffscreenCanvas for analysis
    const maxDim = 512;
    let width = imageBitmap.width;
    let height = imageBitmap.height;

    // Downscale large images
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(imageBitmap, 0, 0, width, height);
    imageBitmap.close();

    // Run face detection + gender classification
    const detections = await faceapi
      .detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions({ scoreThreshold: 0.3 }))
      .withAgeAndGender();

    let containsWomen = false;

    if (detections && detections.length > 0) {
      for (const det of detections) {
        // Hide if any face is female, or if male confidence is below threshold
        if (det.gender === "female") {
          containsWomen = true;
          break;
        }
        if (det.gender === "male" && det.genderProbability < 0.65) {
          // Uncertain — strict mode: hide
          containsWomen = true;
          break;
        }
      }
    }

    const result = { containsWomen, faceCount: detections ? detections.length : 0 };
    analysisCache.set(imageDataUrl, result);
    return result;
  } catch (err) {
    console.error("[Shmirat Eynaim] Analysis error:", err);
    // Strict mode: hide on error
    return { containsWomen: true, error: err.message };
  }
}

// --- CORS proxy: fetch image from background (bypasses CORS) ---

async function fetchImageAsDataUrl(url) {
  try {
    const response = await fetch(url, { mode: "cors" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch (err) {
    console.error("[Shmirat Eynaim] Failed to fetch image:", url, err);
    return null;
  }
}

// --- Badge / icon updates ---

function updateBadge() {
  const text = blockingEnabled ? "ON" : "OFF";
  const color = blockingEnabled ? "#2ecc71" : "#888";
  browser.browserAction.setBadgeText({ text });
  browser.browserAction.setBadgeBackgroundColor({ color });
}

// --- Message handling ---

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg.type) {
    case "getState":
      return Promise.resolve({
        blockingEnabled,
        whitelist,
        domain: msg.domain || "",
      });

    case "toggle": {
      blockingEnabled = !blockingEnabled;
      saveState();
      updateBadge();
      // Reload active tab so changes take effect
      return browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
        if (tab) browser.tabs.reload(tab.id);
        return { blockingEnabled, whitelist };
      });
    }

    case "addWhitelist": {
      const domain = msg.domain;
      if (domain && !whitelist.includes(domain)) {
        whitelist.push(domain);
        saveState();
        return browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
          if (tab) browser.tabs.reload(tab.id);
          return { blockingEnabled, whitelist };
        });
      }
      return Promise.resolve({ blockingEnabled, whitelist });
    }

    case "removeWhitelist": {
      whitelist = whitelist.filter((d) => d !== msg.domain);
      saveState();
      return browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
        if (tab) browser.tabs.reload(tab.id);
        return { blockingEnabled, whitelist };
      });
    }

    case "getBlockingState": {
      const url = sender.tab ? sender.tab.url : "";
      const whitelisted = isDomainWhitelisted(url);
      return Promise.resolve({ blockingEnabled, whitelisted });
    }

    case "analyzeImage": {
      // Content script sends image data URL for analysis
      return analyzeImageData(msg.imageDataUrl);
    }

    case "fetchImage": {
      // Content script requests CORS proxy fetch
      return fetchImageAsDataUrl(msg.url);
    }

    case "getStats": {
      // Popup requests page stats from content script
      // Forward to content script in the active tab
      return browser.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
        if (tab) {
          try {
            return await browser.tabs.sendMessage(tab.id, { type: "getStats" });
          } catch {
            return { scanned: 0, hidden: 0 };
          }
        }
        return { scanned: 0, hidden: 0 };
      });
    }

    default:
      return Promise.resolve({});
  }
});

// --- Init ---

(async () => {
  await loadState();
  updateBadge();
  await loadModels();
})();
