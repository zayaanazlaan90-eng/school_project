
document.addEventListener('DOMContentLoaded', () => {

    // ========================================
    // CURRENT YEAR
    // ========================================

    const yearElement = document.getElementById('currentYear');

    if (yearElement) {
        yearElement.textContent = new Date().getFullYear();
    }


    // ========================================
    // PRINT INSTRUCTIONS
    // ========================================

    const printBtn = document.getElementById('printBtn');

    if (printBtn) {
        printBtn.addEventListener('click', () => {
            window.print();
        });
    }


    // ========================================
    // SIDEBAR NAVIGATION
    // ========================================

    const sidebarLinks = document.querySelectorAll('.sidebar a');

    const sections = document.querySelectorAll(
        '.instruction-section'
    );


    // Smooth scrolling
    sidebarLinks.forEach(link => {

        link.addEventListener('click', event => {

            const targetId = link.getAttribute('href');

            const targetSection = document.querySelector(targetId);

            if (targetSection) {
                event.preventDefault();

                targetSection.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start'
                });

                history.replaceState(null, '', targetId);
            }

        });

    });


    // ========================================
    // ACTIVE SIDEBAR SECTION
    // ========================================

    const updateActiveLink = () => {

        let currentSection = '';

        sections.forEach(section => {

            const sectionTop = section.getBoundingClientRect().top;

            if (sectionTop <= 180) {
                currentSection = section.id;
            }

        });


        sidebarLinks.forEach(link => {

            link.classList.remove('active');

            if (link.getAttribute('href') === `#${currentSection}`) {
                link.classList.add('active');
            }

        });

    };


    window.addEventListener('scroll', updateActiveLink, {
        passive: true
    });

    updateActiveLink();

});
