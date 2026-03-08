// popup.js — Extension popup UI logic

const toggle = document.getElementById("toggle");
const domainEl = document.getElementById("domain");
const whitelistBtn = document.getElementById("whitelist-btn");
const whitelistList = document.getElementById("whitelist-list");
const emptyMsg = document.getElementById("empty-msg");
const statsEl = document.getElementById("stats");

let currentDomain = "";
let currentState = {};

// Get the active tab's domain
async function getActiveDomain() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.url) {
    try {
      return new URL(tab.url).hostname;
    } catch {
      return "";
    }
  }
  return "";
}

// Render the whitelist
function renderWhitelist(wl) {
  whitelistList.innerHTML = "";
  if (!wl || wl.length === 0) {
    emptyMsg.style.display = "block";
    return;
  }
  emptyMsg.style.display = "none";
  for (const domain of wl) {
    const li = document.createElement("li");
    const span = document.createElement("span");
    span.textContent = domain;
    const btn = document.createElement("button");
    btn.className = "btn remove";
    btn.textContent = "\u00d7";
    btn.title = "Remove from trusted sites";
    btn.addEventListener("click", async () => {
      const resp = await browser.runtime.sendMessage({
        type: "removeWhitelist",
        domain,
      });
      currentState = resp;
      render();
    });
    li.appendChild(span);
    li.appendChild(btn);
    whitelistList.appendChild(li);
  }
}

// Update whitelist button text
function updateWhitelistBtn() {
  const isWhitelisted =
    currentState.whitelist && currentState.whitelist.includes(currentDomain);
  whitelistBtn.textContent = isWhitelisted ? "Remove trust" : "Trust this site";
}

// Fetch and display stats from content script
async function updateStats() {
  try {
    const stats = await browser.runtime.sendMessage({ type: "getStats" });
    statsEl.textContent = `${stats.scanned} scanned, ${stats.hidden} hidden`;
  } catch {
    statsEl.textContent = "0 scanned, 0 hidden";
  }
}

function render() {
  toggle.checked = currentState.blockingEnabled;
  domainEl.textContent = currentDomain || "\u2014";
  renderWhitelist(currentState.whitelist);
  updateWhitelistBtn();
  updateStats();
}

// Init
(async () => {
  currentDomain = await getActiveDomain();
  currentState = await browser.runtime.sendMessage({
    type: "getState",
    domain: currentDomain,
  });
  render();
})();

// Toggle handler
toggle.addEventListener("change", async () => {
  const resp = await browser.runtime.sendMessage({ type: "toggle" });
  currentState = resp;
  render();
});

// Whitelist button handler
whitelistBtn.addEventListener("click", async () => {
  if (!currentDomain) return;
  const isWhitelisted =
    currentState.whitelist && currentState.whitelist.includes(currentDomain);
  const resp = await browser.runtime.sendMessage({
    type: isWhitelisted ? "removeWhitelist" : "addWhitelist",
    domain: currentDomain,
  });
  currentState = resp;
  render();
});
