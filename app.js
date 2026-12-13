document.addEventListener("DOMContentLoaded", () => {
    const backToHomeBtn = document.getElementById("back-to-home-btn");
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.assign("index.html");
        });
    }

    const input =
        document.getElementById("equation-input") ||
        document.querySelector('input[type="text"], input');

    const buttons = Array.from(document.querySelectorAll("button"));
    const plotBtn =
        document.getElementById("plot-btn") ||
        buttons.find((btn) => /plot/i.test(btn.textContent || "")) ||
        document.querySelector("button");

    if (!plotBtn || !input) return;

    const form = input.closest("form") || plotBtn.closest("form");
    if (form) {
        form.addEventListener("submit", (e) => e.preventDefault());
    }

    const normalizeEquation = (raw) =>
        raw
            .trim()
            .replace(/^(y|f\(x\))\s*=\s*/i, "")
            .replace(/\^/g, "**")
            .replace(/(\d)\s*(x)/gi, "$1*$2")
            .replace(/\)\s*(x|\()/gi, ")*$1");

    plotBtn.addEventListener("click", (e) => {
        e.preventDefault();
        const rawEquation = input.value.trim();
        if (!rawEquation) return;

        const cleaned = normalizeEquation(rawEquation);

        try {
            window.updateArchitectureBase?.(cleaned);
        } catch (err) {
            console.error("Invalid equation:", err);
        }
    });
});