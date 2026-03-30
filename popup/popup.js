const btnStart = document.getElementById("btn-start");
const btnStop = document.getElementById("btn-stop");
const statusEl = document.getElementById("status");
const stepCountEl = document.getElementById("step-count");

function setUI(recording, count) {
  btnStart.disabled = recording;
  btnStop.disabled = !recording;
  statusEl.textContent = recording ? "Recording in progress..." : "Ready";
  statusEl.className = "status " + (recording ? "recording" : "idle");
  stepCountEl.textContent = count > 0 ? `${count} steps recorded` : "";
}

// Query current state on open
chrome.runtime.sendMessage({ type: "GET_STATE" }, (res) => {
  if (res) setUI(res.recording, res.stepCount);
});

btnStart.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "START_RECORDING" }, (res) => {
    if (res?.ok) setUI(true, 0);
  });
});

btnStop.addEventListener("click", () => {
  btnStop.disabled = true;
  statusEl.textContent = "Creating image...";
  chrome.runtime.sendMessage({ type: "STOP_RECORDING" });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "STEP_ADDED") {
    stepCountEl.textContent = `${msg.count} steps recorded`;
  }
  if (msg.type === "RECORDING_DONE") {
    setUI(false, 0);
  }
});
