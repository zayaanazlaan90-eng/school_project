document.addEventListener("DOMContentLoaded", () => {
    const backToHomeBtn = document.getElementById("back-to-home-btn");
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener("click", (event) => {
            event.preventDefault();
            window.location.assign("index.html");
        });
    }
});