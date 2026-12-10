// 全站共用頁首：品牌、右上角頭像選單、登入狀態、更換頭像與登出。
// 需在各頁面的程式之前載入，頁面需提供 <header id="siteHeader">。
(() => {
  const DEFAULT_API_URL =
    "https://marketplace-api-production-153a0a25.up.railway.app";
  const TOKEN_KEY = "marketplace_access_token";
  const header = document.getElementById("siteHeader");
  if (!header) return;

  const currentPage = location.pathname.split("/").pop() || "index.html";
  // [網址, 圖示, 名稱, 何時顯示]
  const MENU = [
    ["login.html", "👤", "登入", "guest"],
    ["register.html", "✎", "建立帳號", "guest"],
    ["sell.html", "＋", "刊登商品"],
    ["seller.html", "▦", "賣家中心"],
    ["favorites.html", "★", "收藏紀錄"],
    ["messages.html", "💬", "買賣家對話"],
    ["purchase.html", "✓", "交易管理"],
    ["experiments.html", "📊", "實驗結果"],
  ];

  header.innerHTML = `
    <a class="brand-home" href="index.html" aria-label="返回商品推薦主畫面">
      <span class="brand-mark" aria-hidden="true">M</span>
      <span>NCU Marketplace</span>
    </a>
    <div id="accountArea" class="account-menu-anchor">
      <button id="accountToggle" class="avatar-trigger" type="button"
              aria-controls="accountDropdown" aria-expanded="false">
        <span class="avatar-circle" data-avatar aria-hidden="true"></span>
        <span id="accountLabel" class="avatar-label"></span>
      </button>
      <div id="accountDropdown" class="account-popover" hidden>
        <div class="account-popover-profile">
          <span class="avatar-circle" data-avatar aria-hidden="true"></span>
          <div>
            <p id="accountName" class="account-profile-name"></p>
            <p id="accountSub" class="account-profile-sub"></p>
          </div>
        </div>
        <nav class="account-menu-list" aria-label="功能導覽"></nav>
        <div id="signedInMenu" hidden>
          <div class="account-menu-divider"></div>
          <button id="chooseAvatarButton" class="account-menu-item" type="button">
            <span class="account-menu-icon" aria-hidden="true">🖼</span>更換頭像
          </button>
          <input id="avatarInput" type="file"
                 accept="image/jpeg,image/png,image/webp,image/gif" hidden>
          <button id="logoutButton" class="account-menu-item" type="button">
            <span class="account-menu-icon" aria-hidden="true">↪</span>登出
          </button>
        </div>
      </div>
    </div>`;

  const byId = (id) => document.getElementById(id);
  const menuList = header.querySelector(".account-menu-list");
  const links = MENU.map(([href, icon, label, audience]) => {
    const link = document.createElement("a");
    link.className = "account-menu-item";
    link.href = href;
    if (href === currentPage) link.setAttribute("aria-current", "page");
    const mark = document.createElement("span");
    mark.className = "account-menu-icon";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = icon;
    link.append(mark, label);
    link.dataset.audience = audience || "all";
    menuList.append(link);
    return link;
  });

  let user = null;

  function readToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  }

  function apiUrl() {
    let saved = null;
    try {
      saved = localStorage.getItem("marketplace_api_url");
    } catch {
      // 無法讀取時使用頁面上的值或預設值。
    }
    const value = byId("apiUrl")?.value.trim() || saved || DEFAULT_API_URL;
    return value.replace(/\/+$/, "");
  }

  function notify(message) {
    let node = byId("toast");
    if (!node) {
      node = document.createElement("div");
      node.id = "toast";
      node.className = "toast";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      document.body.append(node);
    }
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => node.classList.remove("show"), 2600);
  }

  function setOpen(open) {
    byId("accountDropdown").hidden = !open;
    byId("accountToggle").setAttribute("aria-expanded", String(open));
  }

  function renderAvatar(signedIn, name, avatarUrl) {
    const initial = signedIn ? Array.from(name.trim())[0] || "用" : "登";
    for (const circle of header.querySelectorAll("[data-avatar]")) {
      circle.classList.toggle("is-guest", !signedIn);
      circle.textContent = initial;
      if (!avatarUrl) continue;
      const image = document.createElement("img");
      image.alt = "";
      image.onerror = () => {
        circle.textContent = initial;
      };
      image.src = avatarUrl;
      circle.replaceChildren(image);
    }
  }

  function render(profile) {
    user = profile;
    const signedIn = Boolean(profile);
    const name = profile?.username || "訪客模式";
    byId("accountLabel").textContent = signedIn ? name : "登入";
    byId("accountName").textContent = name;
    byId("accountSub").textContent = signedIn
      ? "已登入"
      : "登入以刊登、收藏與聯絡賣家";
    byId("accountToggle").setAttribute(
      "aria-label",
      signedIn ? `帳號選單：${name}` : "帳號選單：尚未登入",
    );
    renderAvatar(signedIn, name, profile?.avatar_url);
    byId("signedInMenu").hidden = !signedIn;
    for (const link of links) {
      link.hidden = signedIn && link.dataset.audience === "guest";
    }
  }

  function endSession(message) {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      notify("瀏覽器未允許清除登入憑證。");
      return false;
    }
    render(null);
    setOpen(false);
    if (message) notify(message);
    document.dispatchEvent(new CustomEvent("session-ended"));
    return true;
  }

  function errorText(payload, status) {
    return typeof payload?.detail === "string"
      ? payload.detail
      : `API 請求失敗（HTTP ${status}）`;
  }

  async function refresh() {
    const token = readToken();
    if (!token) {
      render(null);
      return;
    }
    render({ username: "使用者", avatar_url: null });
    try {
      const response = await fetch(`${apiUrl()}/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const profile = await response.json();
      if (response.status === 401) {
        endSession("登入狀態已失效，請重新登入。");
        return;
      }
      if (!response.ok) throw new Error(errorText(profile, response.status));
      if (typeof profile?.username !== "string") {
        throw new Error("帳號資料格式不正確。");
      }
      render(profile);
    } catch (error) {
      notify(`無法載入帳號資訊：${error.message}`);
    }
  }

  async function uploadAvatar(file) {
    if (file.size > 8 * 1024 * 1024) {
      notify("圖片太大（上限 8MB）");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      notify("只能上傳 JPG、PNG、WebP 或 GIF 圖片");
      return;
    }
    const token = readToken();
    if (!token) {
      render(null);
      notify("請先登入再更換頭像。");
      return;
    }
    const formData = new FormData();
    formData.append("image", file);
    try {
      const response = await fetch(`${apiUrl()}/users/me/avatar`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const result = await response.json();
      if (response.status === 401) {
        endSession("登入狀態已失效，請重新登入。");
        return;
      }
      if (!response.ok) throw new Error(errorText(result, response.status));
      if (typeof result.avatar_url !== "string") {
        throw new Error("頭像更新回應格式不正確。");
      }
      render({ ...user, avatar_url: result.avatar_url });
      notify("頭像已更新。");
    } catch (error) {
      notify(`頭像更新失敗：${error.message}`);
    }
  }

  byId("accountToggle").addEventListener("click", () =>
    setOpen(byId("accountDropdown").hidden),
  );
  document.addEventListener("click", (event) => {
    if (!byId("accountArea").contains(event.target)) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !byId("accountDropdown").hidden) {
      setOpen(false);
      byId("accountToggle").focus();
    }
  });
  byId("chooseAvatarButton").addEventListener("click", () =>
    byId("avatarInput").click(),
  );
  byId("avatarInput").addEventListener("change", (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) uploadAvatar(file);
  });
  byId("logoutButton").addEventListener("click", () => {
    const onHome = currentPage === "index.html";
    if (!endSession(onHome ? "已登出。" : "")) return;
    if (!onHome) location.replace("index.html");
  });

  window.siteHeader = {
    get user() {
      return user;
    },
    endSession,
    refresh,
  };

  render(readToken() ? { username: "使用者", avatar_url: null } : null);
  // 等頁面程式填好 API 網址後再讀取帳號資料。
  document.addEventListener("DOMContentLoaded", () => {
    byId("apiUrl")?.addEventListener("change", () => setTimeout(refresh));
    refresh();
  });
})();
