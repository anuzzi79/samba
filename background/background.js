let recording = false;
let steps = [];
let activeTabId = null;
let composedSteps = null; // stored for the editor to retrieve

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "GET_STATE") {
    sendResponse({ recording, stepCount: steps.length });
    return;
  }

  if (msg.type === "GET_STEPS") {
    sendResponse({ steps: composedSteps || [] });
    return;
  }

  if (msg.type === "START_RECORDING") {
    steps = [];
    composedSteps = null;
    recording = true;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) {
        console.error("Samba: no active tab found");
        sendResponse({ ok: false });
        return;
      }
      activeTabId = tabs[0].id;
      console.log("Samba: start recording on tab", activeTabId);
      chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        files: ["content/content.js"]
      }, () => {
        if (chrome.runtime.lastError) {
          console.error("Samba: inject error", chrome.runtime.lastError.message);
        } else {
          console.log("Samba: content script injected");
        }
        sendResponse({ ok: !chrome.runtime.lastError });
      });
    });
    return true;
  }

  if (msg.type === "CLICK_DETECTED" && recording) {
    console.log("Samba: click at", msg.x, msg.y, "-", msg.description);
    chrome.tabs.captureVisibleTab(null, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        console.error("Samba: capture error", chrome.runtime.lastError.message);
        return;
      }
      if (!dataUrl) {
        console.error("Samba: capture returned empty");
        return;
      }
      steps.push({
        screenshotDataUrl: dataUrl,
        clickX: msg.x,
        clickY: msg.y,
        viewportWidth: msg.viewportWidth,
        viewportHeight: msg.viewportHeight,
        description: msg.description
      });
      console.log("Samba: step added, total:", steps.length);
      try {
        chrome.runtime.sendMessage({ type: "STEP_ADDED", count: steps.length });
      } catch (e) { /* popup closed */ }
    });
    return;
  }

  if (msg.type === "STOP_RECORDING") {
    recording = false;
    console.log("Samba: stop recording, steps:", steps.length);
    if (steps.length === 0) {
      try { chrome.runtime.sendMessage({ type: "RECORDING_DONE" }); } catch (e) {}
      sendResponse({ ok: true, empty: true });
      return;
    }
    // Store steps for the editor to pick up
    composedSteps = [...steps];
    steps = [];
    // Open the editor in a new tab
    chrome.tabs.create({ url: chrome.runtime.getURL("editor/editor.html") }, () => {
      console.log("Samba: editor tab opened with", composedSteps.length, "steps");
    });
    try { chrome.runtime.sendMessage({ type: "RECORDING_DONE" }); } catch (e) {}
    sendResponse({ ok: true });
    return;
  }
});

// Re-inject content script on navigation during recording
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (recording && tabId === activeTabId && changeInfo.status === "complete") {
    chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      files: ["content/content.js"]
    }).catch(() => {});
  }
});
