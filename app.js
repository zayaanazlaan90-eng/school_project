// app.js
document.addEventListener("DOMContentLoaded", () => {
    const startButtons = document.querySelectorAll(".btn-primary");
    startButtons.forEach((button) => {
        button.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.href = "builder.html";
        });
    });

    const exploreButtons = document.querySelectorAll(".btn-secondary");
    exploreButtons.forEach((button) => {
        button.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.href = "builder.html?mode=examples";
        });
    });
});