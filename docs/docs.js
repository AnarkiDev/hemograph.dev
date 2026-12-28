const status = document.querySelector(".status");
for (const button of document.querySelectorAll(".codebox button")) {
  const label = button.textContent;
  let timer;
  button.addEventListener("click", async () => {
    const pre = button.closest(".codebox").querySelector("pre");
    try {
      await navigator.clipboard.writeText(pre.textContent);
      button.textContent = "Copied";
    } catch {
      window.getSelection().selectAllChildren(pre);
      button.textContent = "Copy manually";
    }
    status.textContent = button.textContent;
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = label;
      status.textContent = "";
    }, 2000);
  });
}
