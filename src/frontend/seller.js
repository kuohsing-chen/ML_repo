const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const $ = (id) => document.getElementById(id);
const STATUS_LABEL = { available: "上架中", removed: "已下架", sold: "已售出" };
const state = { goods: [], filter: "all" };

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function storeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function apiUrl() {
  const value = $("apiUrl").value.trim().replace(/\/+$/, "");
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("API 網址需以 http:// 或 https:// 開頭。");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function token() {
  try {
    return sessionStorage.getItem("marketplace_access_token");
  } catch {
    return null;
  }
}

function loginUrl() {
  const target = new URL("login.html", location.href);
  target.searchParams.set("next", `${location.pathname}${location.search}`);
  return target.href;
}

function setMessage(text, kind) {
  const node = $("sellerMessage");
  node.textContent = text;
  node.className = `form-message ${kind}`;
  node.hidden = false;
}

async function api(path, options = {}) {
  const response = await fetch(`${apiUrl()}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token()}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // 沒有 JSON 內容時維持 null。
  }
  if (response.status === 401) {
    $("loginRequired").hidden = false;
    $("loginRequired").querySelector("a").href = loginUrl();
    throw new Error("登入已失效，請重新登入。");
  }
  if (!response.ok) {
    const detail = payload && payload.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((item) => item.msg).join("；")
          : `操作失敗（HTTP ${response.status}）`,
    );
  }
  return payload;
}

function describeError(error) {
  return error instanceof TypeError
    ? "無法連線到 FastAPI，請確認服務狀態、網址與 CORS 設定。"
    : error.message || "操作失敗，請稍後再試。";
}

async function patchGood(id, body, doneText) {
  try {
    await api(`/seller/goods/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    setMessage(doneText, "success");
    await loadGoods();
  } catch (error) {
    setMessage(describeError(error), "error");
  }
}

function card(good) {
  const article = element("article", "card seller-card");
  const cover = element("div", "cover");
  if (good.image_urls?.[0]) {
    const image = element("img");
    image.src = good.image_urls[0];
    image.alt = good.name;
    image.loading = "lazy";
    cover.append(image);
  } else {
    cover.textContent = "📦";
  }

  const body = element("div", "body");
  const row = element("div", "row1");
  row.append(element("h3", "name", good.name));
  row.append(
    element("span", `status-pill ${good.status}`, STATUS_LABEL[good.status] || good.status),
  );
  body.append(row);
  body.append(element("div", "price", `NT$ ${Number(good.price).toLocaleString()}`));
  body.append(
    element(
      "div",
      "meta",
      `📍 ${good.location} · 剩 ${good.quantity} 件 · 已上架 ${good.days_listed} 天`,
    ),
  );

  const tags = element("div", "badges");
  for (const tag of good.tags) tags.append(element("span", "badge", `#${tag}`));
  if (tags.children.length) body.append(tags);

  if (good.markdown_suggestion) {
    const tip = element("p", "why markdown-tip");
    tip.append(element("b", "", "💡 AI 建議："), document.createTextNode(good.markdown_suggestion.message));
    body.append(tip);
  }

  if (good.status !== "sold") {
    const actions = element("div", "seller-actions");
    if (good.status === "available") {
      if (good.markdown_suggestion) {
        const apply = element(
          "button",
          "seller-primary",
          `降價至 NT$${good.markdown_suggestion.suggested_price}` +
            (good.markdown_suggestion.enable_urgent ? "＋急售" : ""),
        );
        apply.type = "button";
        apply.addEventListener("click", () =>
          patchGood(
            good.id,
            {
              price: good.markdown_suggestion.suggested_price,
              ...(good.markdown_suggestion.enable_urgent ? { urgent: true } : {}),
            },
            `「${good.name}」已依建議調整。`,
          ),
        );
        actions.append(apply);
      }
      const urgent = good.tags.includes("急售");
      const urgentButton = element(
        "button",
        "seller-secondary",
        urgent ? "取消急售" : "⏰ 切換急售",
      );
      urgentButton.type = "button";
      urgentButton.addEventListener("click", () =>
        patchGood(
          good.id,
          { urgent: !urgent },
          urgent ? "已取消急售標籤。" : "已加上急售標籤，買家端會優先推薦。",
        ),
      );
      const priceButton = element("button", "seller-secondary", "改價格");
      priceButton.type = "button";
      priceButton.addEventListener("click", () => {
        const input = window.prompt("新的售價（元）", String(good.price));
        if (input === null) return;
        const value = Number(input);
        if (!Number.isFinite(value) || value <= 0) {
          setMessage("請輸入大於 0 的價格。", "error");
          return;
        }
        patchGood(good.id, { price: value }, `「${good.name}」售價已更新為 NT$${value}。`);
      });
      const removeButton = element("button", "seller-secondary", "下架");
      removeButton.type = "button";
      removeButton.addEventListener("click", () => {
        if (!window.confirm(`確定要下架「${good.name}」嗎？`)) return;
        patchGood(good.id, { status: "removed" }, `「${good.name}」已下架。`);
      });
      actions.append(urgentButton, priceButton, removeButton);
    } else {
      const restore = element("button", "seller-primary", "重新上架");
      restore.type = "button";
      restore.addEventListener("click", () =>
        patchGood(good.id, { status: "available" }, `「${good.name}」已重新上架。`),
      );
      actions.append(restore);
    }
    body.append(actions);
  }
  article.append(cover, body);
  return article;
}

function render() {
  const list = $("sellerList");
  list.replaceChildren();
  const shown = state.goods.filter(
    (good) => state.filter === "all" || good.status === state.filter,
  );
  $("sellerCount").textContent = shown.length ? `共 ${shown.length} 件商品` : "";
  $("sellerEmpty").hidden = shown.length > 0;
  if (!shown.length) {
    $("sellerEmpty").textContent = state.goods.length
      ? "這個狀態下沒有商品。"
      : "你還沒有刊登商品，先到「上架」拍一張照片試試看。";
  }
  shown.forEach((good) => list.append(card(good)));
}

async function loadImpact() {
  try {
    const impact = await api("/seller/impact");
    $("impactItems").textContent = impact.circulated_items;
    $("impactOrders").textContent = impact.completed_orders;
    $("impactCo2").textContent = impact.estimated_co2_kg;
    $("impactNote").textContent = impact.co2_factor_note;
    $("impact").hidden = false;
  } catch (error) {
    $("impactItems").textContent = "—";
    $("impactOrders").textContent = "—";
    $("impactCo2").textContent = "—";
    $("impactNote").textContent = `無法載入成效資料：${describeError(error)}`;
    $("impact").hidden = false;
  }
}

async function loadGoods() {
  if (!token()) {
    $("loginRequired").hidden = false;
    $("loginRequired").querySelector("a").href = loginUrl();
    return;
  }
  try {
    state.goods = await api("/seller/goods");
    render();
    loadImpact();
  } catch (error) {
    setMessage(describeError(error), "error");
  }
}

$("apiUrl").value = storeGet("marketplace_api_url") || DEFAULT_API_URL;
$("apiUrl").addEventListener("change", () => {
  try {
    localStorage.setItem("marketplace_api_url", apiUrl());
  } catch {
    setMessage("瀏覽器未允許儲存 API 網址；目前頁面仍可使用此網址。", "error");
  }
  loadGoods();
});
for (const button of document.querySelectorAll("[data-filter]")) {
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    document
      .querySelectorAll("[data-filter]")
      .forEach((item) => item.classList.toggle("on", item === button));
    render();
  });
}
loadGoods();
