document.addEventListener("DOMContentLoaded", () => {
    const startBtn = document.getElementById("start-btn");

    if (startBtn) {
        startBtn.addEventListener("click", () => {
            // Opens the page in the same tab
            window.location.href = "builder.html";

            // Use this instead if you want it to open in a brand new tab:
            // window.open("builder.html", "_blank");
        });
    }
});