async function loadSections() {
    const sections = document.querySelectorAll("[data-section]");

    await Promise.all(
        Array.from(sections).map(async (element) => {
            const name = element.dataset.section;

            try {
                const response = await fetch(
                    `./sections/${name}.html`,
                    { cache: "no-cache" }
                );

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                element.innerHTML = await response.text();
                console.log(`Loaded: ${name}`);

            } catch (error) {
                console.error(`Failed to load ${name}:`, error);

                if (!element.innerHTML.trim()) {
                    element.textContent = `Failed to load ${name}`;
                }
            }
        })
    );
}

document.addEventListener("DOMContentLoaded", async () => {
    await loadSections();

    try {
        const closeNav = initNavigation();
        initDialogs(closeNav);
    } catch (error) {
        console.error("Initialization error:", error);
    }
});