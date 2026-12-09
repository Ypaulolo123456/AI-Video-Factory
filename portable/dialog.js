const bridge = window.avfDesktop;
bridge.dialog((options) => {
  document.title = options.title;
  document.getElementById("heading").textContent = options.message;
  document.getElementById("detail").textContent = options.detail ?? "";
  const footer = document.getElementById("buttons");
  for (const [index, label] of options.buttons.entries()) {
    const button = document.createElement("button");
    button.textContent = label;
    button.addEventListener("click", () => bridge.respond(index), { once: true });
    if (index === (options.defaultId ?? 0)) button.className = "primary";
    footer.append(button);
  }
  footer.children[options.defaultId ?? 0]?.focus();
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") bridge.respond(options.cancelId ?? 0);
  });
});
