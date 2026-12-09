const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("avfDesktop", {
  invoke: (action, input) => ipcRenderer.invoke("avf:portable", action, input),
  progress: (listener) => { ipcRenderer.on("avf:progress", (_event, message) => listener(message)); },
  dialog: (listener) => { ipcRenderer.once("avf:dialog-data", (_event, options) => listener(options)); },
  respond: (index) => { ipcRenderer.send("avf:dialog-response", index); },
});

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || event.repeat || document.fullscreenElement ||
      document.querySelector("dialog[open], [role='dialog'][aria-modal='true']") ||
      event.target?.closest?.("input, textarea, select, [contenteditable='true'], [aria-expanded='true']")) return;
  ipcRenderer.send("avf:escape");
});
