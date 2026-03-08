# Prompt: Build "shmirat-eynaim" — a Firefox Extension That Hides Images of Women

Build a complete Firefox WebExtension (Manifest V2) called **"Shmirat Eynaim"** (repo name: `shmirat-eynaim`) that automatically detects and hides images containing women on any website, while leaving all other images (icons, emojis, UI elements, landscapes, images with only men) visible.

This is for religious/modesty filtering. The guiding principle is **strict mode**: when in doubt, hide the image. False positives (hiding an image that doesn't contain women) are acceptable. False negatives (showing an image that does contain women) are not.

## Core Approach: Detect → Classify → Hide

Unlike a simple image blocker, this extension must:
1. **Allow all images to load** (no network-level blocking)
2. **Analyze each image** using client-side ML to detect faces and classify gender
3. **Hide images** where a female face is detected (or suspected)

## ML Pipeline

Use **TensorFlow.js** running in the extension's **background script** (via an offscreen-like approach or within the content script if performance allows).

### Step 1: Face Detection — BlazeFace
- Use `@tensorflow-models/blazeface` for fast, lightweight face detection
- If no face is detected → image is safe, show it
- If a face is detected → proceed to gender classification

### Step 2: Gender Classification
Use one of these approaches (in order of preference):

**Option A — Preferred:** Use a lightweight MobileNet-based gender classifier. There are pre-trained models available (e.g., from the `face-api.js` library which bundles age/gender/expression recognition). `face-api.js` is ideal because it combines face detection + gender classification in one library. Use its SSD MobileNet v1 or Tiny Face Detector + gender classification net.

**Option B — Fallback:** If face-api.js doesn't work well in the extension context, use BlazeFace for detection, then crop the face region, resize to 224x224, and pass it through a small MobileNet gender classifier loaded from a TFLite or TFJS model.

### Decision Logic
```
For each image on the page:
  1. Skip if image is < 40x40 pixels (likely an icon/emoji)
  2. Skip if image is an SVG or from a known icon domain (e.g., fonts.googleapis.com, cdnjs)
  3. Draw image to an OffscreenCanvas
  4. Run face detection
  5. If no faces → SHOW (safe)
  6. If faces found → run gender classification on each face
  7. If ANY face is classified as female OR uncertain (confidence < 0.65 for male) → HIDE
  8. If ALL faces are confidently male → SHOW
```

**Strict mode means**: the threshold for "male" must be HIGH (e.g., > 0.65 confidence that the face is male). Anything below that → hide. This ensures uncertain cases are hidden.

## Content Script (`content.js`)

Inject at `document_end` on all pages (`<all_urls>`, `all_frames: true`).

### Image Discovery
- On page load, find all `<img>` elements, `<picture>` elements, and elements with CSS `background-image`
- Set up a **MutationObserver** to catch dynamically added images (infinite scroll, lazy loading, SPAs)
- Also observe attribute changes (e.g., `src` changing on an existing `<img>`)

### Processing Flow
1. **Immediately** add a CSS class `shmirat-eynaim-pending` to all discovered images, which applies: `opacity: 0 !important; transition: opacity 0.2s;`
2. Queue images for analysis (prioritize images in the viewport using `IntersectionObserver`)
3. After analysis:
   - If safe → remove the `shmirat-eynaim-pending` class, set `opacity: 1` (smooth fade-in)
   - If contains women → replace class with `shmirat-eynaim-blocked` which applies: `display: none !important;`

This way images start invisible and only appear once confirmed safe — no flash of unwanted content.

### CORS Handling
Many images are cross-origin and can't be drawn to canvas directly. To handle this:
- Try drawing to canvas with `crossOrigin = "anonymous"` first
- If that fails (tainted canvas), send the image URL to the **background script** via `browser.runtime.sendMessage`
- The background script fetches the image via `fetch()` (which isn't subject to CORS in the background context), converts to a blob/data URL, and sends it back
- The content script then draws the proxied image to canvas for analysis

### Performance Optimizations
- **Size threshold**: Skip images smaller than 40x40px (icons, emojis, bullets)
- **Viewport priority**: Use `IntersectionObserver` to analyze visible images first
- **Caching**: Cache analysis results by image URL in a `Map` (so the same image URL isn't analyzed twice on the same page)
- **Concurrency**: Process max 3 images simultaneously to avoid janking the page
- **Downscale**: Before analysis, resize large images to max 512px on the longest side (face detection doesn't need full resolution)
- **Debounce**: Debounce the MutationObserver callback (batch new images, process every 200ms)

## Background Script (`background.js`)

Responsibilities:
- Load and initialize the face-api.js models (or TF.js + BlazeFace + gender model) once at extension startup
- Receive image URLs from content scripts, fetch them (bypassing CORS), analyze them, and return results
- Alternatively: receive image data (as data URLs) from content scripts for analysis
- Store per-session cache of analyzed URLs and their results
- Handle the on/off toggle state and whitelist via `browser.storage.local`

### Model Loading
- Bundle the model files (face-api.js model weights) in the extension under a `models/` directory
- Load models from `browser.runtime.getURL('models/...')`
- Models should load once when the extension starts and stay in memory

## Toggle & Whitelist

Same as before:
- **Toolbar button** toggles ON/OFF globally
- **Popup** shows current domain + whitelist controls
- When OFF: content script doesn't hide anything, all images show normally
- Whitelisted domains: skip all analysis, show all images
- Persist state in `browser.storage.local`

## Popup UI (`popup/`)

Clean, minimal popup (~300px wide, dark theme):
- Large ON/OFF toggle switch
- Current site domain
- "Trust this site" / "Remove trust" button
- Scrollable list of trusted (whitelisted) domains
- Small stats line: "X images scanned, Y hidden on this page" (content script sends these counts to popup via messaging)

## File Structure

```
shmirat-eynaim/
├── manifest.json
├── background.js
├── content.js
├── content.css
├── popup/
│   ├── popup.html
│   ├── popup.js
│   └── popup.css
├── models/
│   ├── (face-api.js model weight files)
│   └── (tiny_face_detector / ssd_mobilenetv1 + gender_model weights)
├── lib/
│   ├── face-api.min.js          (or tensorflow.js + blazeface)
│   └── (any other bundled libs)
└── icons/
    ├── icon-16.png
    ├── icon-32.png
    ├── icon-48.png
    └── icon-128.png
```

## manifest.json Requirements

- `manifest_version`: 2
- Permissions: `"<all_urls>"`, `"storage"`, `"tabs"`, `"activeTab"`
- `content_scripts`: inject `content.js` and `content.css` at `document_end` on `<all_urls>`, `all_frames: true`
- `background`: `background.js`
- `browser_action` with popup and icons
- `web_accessible_resources`: the `models/` directory and `lib/` files (so they can be loaded from the background/content context)

## Icons

Generate simple icons (an eye with a line through it, or a silhouette-hide icon) as SVGs converted to PNGs at 16, 32, 48, 128px.

## Edge Cases

- **`<video>` thumbnails / poster images**: Analyze the `poster` attribute image. Do NOT analyze video frames (too expensive).
- **CSS `background-image`**: Extract the URL, analyze it the same way. If it contains a person, set `background-image: none !important` on that element.
- **`<canvas>` elements**: Skip — too expensive and unusual to contain photos.
- **`data:image/...` URIs**: These can be drawn to canvas directly (no CORS issue). Analyze them normally.
- **Lazy-loaded images**: The MutationObserver catches when `src` or `data-src` attributes change. Queue the new URL for analysis.
- **Google-specific elements**: `<g-img>` tags, Google News cards — the MutationObserver should catch these as they're just wrappers around `<img>`.
- **Favicons**: Never block. Ignore `<link rel="icon">` and similar.
- **SVG images**: Skip analysis (almost never photographs of people).
- **Broken/unreachable images**: If an image fails to load or analyze, hide it (strict mode).

## face-api.js Specifics

If using face-api.js (preferred):
- Use the **Tiny Face Detector** model (fastest) for face detection
- Use the **Gender Recognition** model for classification
- Load models with: `faceapi.nets.tinyFaceDetector.loadFromUri(modelPath)` and `faceapi.nets.genderNet.loadFromUri(modelPath)`
- For detection + classification: `faceapi.detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions()).withAgeAndGender()`
- Each result contains `.gender` ("male" or "female") and `.genderProbability` (0-1)
- Hide if any face has `gender === "female"` OR `genderProbability < 0.65` when `gender === "male"`

Download the required model weight files from the face-api.js GitHub repo (https://github.com/justadudewhohacks/face-api.js/tree/master/weights) and bundle them in the `models/` directory. The needed models are:
- `tiny_face_detector_model-weights_manifest.json` + shard files
- `gender_recognition_model-weights_manifest.json` + shard files

## Testing Instructions

After building, tell me:
1. How to load it in Firefox via `about:debugging`
2. Suggest test pages:
   - Google Search for a public figure
   - A news site homepage (CNN, BBC)
   - Wikipedia article with photos
   - YouTube homepage
   - A page with only icons/illustrations (should show everything)

## Quality Requirements

- No console errors
- Images should NOT flash before being hidden (start hidden, fade in only if safe)
- Page load should not feel noticeably slower on typical pages (< 30 images)
- All JS well-commented, async/await throughout
- The extension should gracefully handle model loading failures (fall back to hiding all images if models can't load — strict mode)
- Bundle size should be reasonable (face-api.js + models ≈ 5-10MB total is fine)

Build the entire extension, include all model files, and package it into `shmirat-eynaim.zip` ready to install.
