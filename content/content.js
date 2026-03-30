if (!window.__sambaInjected) {
  window.__sambaInjected = true;

  document.addEventListener("click", (e) => {
    const description = describeElement(e.target);
    chrome.runtime.sendMessage({
      type: "CLICK_DETECTED",
      x: e.clientX,
      y: e.clientY,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      description
    });
  }, true);

  function describeElement(el) {
    const tag = el.tagName.toLowerCase();
    const label =
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      el.getAttribute("alt") ||
      (el.innerText || "").trim().substring(0, 50) ||
      el.getAttribute("placeholder") ||
      el.getAttribute("name") ||
      el.id ||
      "";

    let action;
    const role = el.getAttribute("role");
    if (tag === "a") action = "Click on link";
    else if (tag === "button" || role === "button") action = "Click on button";
    else if (tag === "input" && el.type === "checkbox") action = "Toggle checkbox";
    else if (tag === "input" || tag === "textarea") action = "Click on field";
    else if (tag === "select") action = "Click on menu";
    else action = "Click on element";

    return label ? `${action} "${label}"` : `${action} <${tag}>`;
  }
}
