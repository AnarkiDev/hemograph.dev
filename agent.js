async function bindAgentCopy() {
  const button = document.querySelector("[data-copy-agent]");
  const toast = document.querySelector("#toast");
  const snippet = document.querySelector("#agent-prompt");
  let timer;
  function announce(message) {
    clearTimeout(timer);
    toast.textContent = message;
    timer = setTimeout(() => {
      button.classList.remove("copied");
      toast.textContent = "";
    }, 3000);
  }
  function selectPrompt() {
    if (!snippet) {
      location.assign("/docs/#agent-prompt");
      return;
    }
    snippet.scrollIntoView({ block: "center" });
    window.getSelection().selectAllChildren(snippet);
    announce("Prompt selected. Copy it with Ctrl+C or ⌘C.");
  }
  if (snippet && location.hash === "#agent-prompt") selectPrompt();

  // Resolve the shared instructions before the click to retain clipboard activation.
  let prompt = snippet?.textContent.trim();
  if (!prompt) {
    try {
      const response = await fetch("/docs/");
      if (response.ok) {
        const guide = new DOMParser().parseFromString(await response.text(), "text/html");
        prompt = guide.getElementById("agent-prompt")?.textContent.trim();
      }
    } catch {
      // The guide link remains usable when the background request fails.
    }
  }
  if (!prompt) {
    button.setAttribute("aria-label", "Open agent instructions in Docs");
    button.title = "Open agent instructions in Docs";
  }
  button.addEventListener("click", async () => {
    if (!prompt) return selectPrompt();
    try {
      await navigator.clipboard.writeText(prompt);
      button.classList.add("copied");
      announce("Agent prompt copied");
    } catch {
      selectPrompt();
    }
  });
  button.disabled = false;
}
bindAgentCopy();
