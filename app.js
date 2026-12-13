document.addEventListener("DOMContentLoaded", () => {
    const backToHomeBtn = document.getElementById("back-to-home-btn");
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.assign("index.html");
        });
    }
});

document.addEventListener("DOMContentLoaded", () => {
  const plotBtn = document.querySelector("#plot-btn, button");
  const input = document.querySelector("#equation-input, input");

  if (!plotBtn || !input) return;

  plotBtn.addEventListener("click", (e) => {
    e.preventDefault();
    const equation = input.value.trim();
    if (!equation) return;

    try {
      window.updateArchitectureBase?.(equation);
    } catch (err) {
      console.error("Invalid equation:", err);
    }
  });
});