// app.js
document.addEventListener("DOMContentLoaded", () => {
    // Select all primary buttons ("Start Building" in navbar and hero)
    const startButtons = document.querySelectorAll(".btn-primary");

    startButtons.forEach((button) => {
        button.addEventListener("click", (event) => {
            event.preventDefault();
            // Redirect to the new plane/builder page
            window.location.href = "builder.html";
        });
    });

    // Optional: Handle "Explore Examples" button if needed
    const exploreBtn = document.querySelector(".btn-secondary");
    if (exploreBtn) {
        exploreBtn.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.href = "builder.html?mode=examples";
        });
    }
});