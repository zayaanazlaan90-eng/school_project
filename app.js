function initAppNavigation() {
    const backToHomeBtn = document.getElementById("back-to-home-btn");
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.assign("index.html");
        });
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAppNavigation, { once: true });
} else {
    initAppNavigation();
}