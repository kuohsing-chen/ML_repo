for (const toggle of document.querySelectorAll(".mobile-menu-toggle")) {
  const menuIds = (toggle.getAttribute("aria-controls") || "")
    .split(/\s+/)
    .filter(Boolean);
  const menus = menuIds
    .map((id) => document.getElementById(id))
    .filter((menu) => menu instanceof HTMLElement);

  if (!menus.length) continue;

  const setOpen = (open) => {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute(
      "aria-label",
      open ? "關閉導覽選單" : "開啟導覽選單",
    );
    const icon = toggle.querySelector("[aria-hidden='true']");
    if (icon) icon.textContent = open ? "×" : "☰";
    menus.forEach((menu) => menu.classList.toggle("is-open", open));
  };

  toggle.addEventListener("click", () => {
    setOpen(toggle.getAttribute("aria-expanded") !== "true");
  });

  menus.forEach((menu) => {
    menu.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("a")) {
        setOpen(false);
      }
    });
  });

  document.addEventListener("click", (event) => {
    if (
      event.target instanceof Node &&
      !toggle.contains(event.target) &&
      !menus.some((menu) => menu.contains(event.target))
    ) {
      setOpen(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      setOpen(false);
      toggle.focus();
    }
  });
}
