document.addEventListener("DOMContentLoaded", () => {
    const backToHomeBtn = document.getElementById("back-to-home-btn");
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.assign("index.html");
        });
    }

    const input = document.getElementById("equation-input");
    const plotBtn = document.getElementById("plot-equation-btn");
    const form = document.getElementById("equation-form") || input?.closest("form");

    if (!input || !plotBtn) {
        console.warn("Missing #equation-input or #plot-equation-btn");
        return;
    }

    const normalizeEquation = (raw) =>
        String(raw || "")
            .trim()
            .replace(/^(y|f\(x\))\s*=\s*/i, "")
            .replace(/\^/g, "**")
            .replace(/(\d)\s*(x)/gi, "$1*$2")
            .replace(/\)\s*(x|\()/gi, ")*$1");

    const handlePlot = (e) => {
        if (e) e.preventDefault();
        const raw = input.value.trim();
        if (!raw) return;

        const cleaned = normalizeEquation(raw);
        if (typeof window.updateArchitectureBase === "function") {
            window.updateArchitectureBase(cleaned);
        } else {
            console.warn("window.updateArchitectureBase is not available yet");
        }
    };

    if (form) {
        form.addEventListener("submit", handlePlot);
    }
    plotBtn.addEventListener("click", handlePlot);
});
document.addEventListener("DOMContentLoaded", () => {
  if (typeof window.createWorkingRoof === "function") {
    const roof = window.createWorkingRoof({
      style: "gable",
      width: 10,
      depth: 8,
      height: 3,
    });
    console.log("Working roof initialized:", roof);
  } else {
    console.warn("createWorkingRoof is not available yet.");
  }
});