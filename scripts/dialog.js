
function initDialogs(closeNav = () => {}) {
    function showDialog(id) {
        closeNav();

        const dialog = document.getElementById(id);

        if (dialog && !dialog.open) {
            dialog.showModal();
        }
    }

    document.querySelectorAll("[data-dialog]").forEach(button => {
        button.addEventListener("click", () => {
            showDialog(button.dataset.dialog);
        });
    });

    document.querySelectorAll("[data-close]").forEach(button => {
        button.addEventListener("click", () => {
            button.closest("dialog")?.close();
        });
    });

    document.querySelectorAll("dialog").forEach(dialog => {
        dialog.addEventListener("click", event => {
            if (event.target === dialog) {
                dialog.close();
            }
        });
    });

    document.querySelectorAll("[data-image]").forEach(button => {
        button.addEventListener("click", () => {
            const image = document.querySelector("#expanded-image");
            const caption = document.querySelector("#image-caption");

            if (!image || !caption) return;

            image.src = button.dataset.image;
            image.alt = button.querySelector("img")?.alt || "Preview";

            caption.textContent = button.dataset.caption;

            showDialog("lightbox");
        });
    });

    document.querySelector("[data-preview]")?.addEventListener("click", () => {
        document.querySelector("#download-info")?.close();

        document.querySelector("#preview")?.scrollIntoView({
            behavior: "smooth"
        });
    });
}
