
function initNavigation() {
    const nav = document.querySelector("#nav");
    const toggle = document.querySelector(".menu-toggle");

    if (!nav || !toggle) return () => {};

    const closeNav = () => {
        nav.classList.remove("open");
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-label", "Open navigation");
    };

    toggle.addEventListener("click", () => {
        const open = nav.classList.toggle("open");

        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute(
            "aria-label",
            open ? "Close navigation" : "Open navigation"
        );
    });

    const links = document.querySelectorAll(".nav a");

    links.forEach(link => {
        link.addEventListener("click", closeNav);
    });

    function updateNav() {
        let section = "home";

        for (const id of ["features", "preview", "download"]) {
            const element = document.getElementById(id);

            if (
                element &&
                element.getBoundingClientRect().top < window.innerHeight * 0.38
            ) {
                section = id;
            }
        }

        links.forEach(link => {
            const active = link.getAttribute("href") === `#${section}`;
            link.classList.toggle("active", active);

            if (active) {
                link.setAttribute("aria-current", "location");
            } else {
                link.removeAttribute("aria-current");
            }
        });
    }

    window.addEventListener("scroll", updateNav, {
        passive: true
    });

    window.addEventListener("resize", updateNav);

    updateNav();

    return closeNav;
}