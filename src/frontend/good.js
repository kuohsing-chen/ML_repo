const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const goodId = Number(params.get("good_id"));
let currentGood = null;
let currentUser = null;

const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      showError("瀏覽器未允許儲存 API 設定。");
    }
  },
};

function getApiUrl() {
  const value = $("apiUrl").value.trim();
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error();
    }
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    throw new Error("請輸入有效的 FastAPI 服務網址。");
  }
}

function getAccessToken() {
  try {
    return sessionStorage.getItem("marketplace_access_token");
  } catch {
    return null;
  }
}

function showError(message) {
  $("goodError").textContent = message;
  $("goodError").hidden = false;
}

function apiError(payload, status) {
  if (status === 404) {
    return "找不到這項商品，可能已下架或不存在。";
  }
  if (payload && typeof payload.detail === "string") {
    return payload.detail;
  }
  if (payload && Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `API 請求失敗（HTTP ${status}）。`;
}

async function request(path, options = {}) {
  const response = await fetch(`${getApiUrl()}${path}`, options);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("伺服器回應格式錯誤，請稍後再試。");
  }
  if (!response.ok) {
    const error = new Error(apiError(payload, response.status));
    error.status = response.status;
    throw error;
  }
  return payload;
}

function formatPrice(value) {
  const price = Number(value);
  return price === 0
    ? "免費"
    : `NT$ ${price.toLocaleString("zh-TW", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })}`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "未提供"
    : date.toLocaleString("zh-TW");
}

function loginUrl(nextUrl = location.href) {
  const url = new URL("login.html", location.href);
  url.searchParams.set("next", new URL(nextUrl, location.href).href);
  return url.href;
}

function detailActionUrl(page) {
  const url = new URL(page, location.href);
  url.searchParams.set("good_id", String(currentGood.id));
  return url;
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function renderThumbnails(images) {
  const thumbnails = $("goodThumbnails");
  thumbnails.replaceChildren();
  if (images.length < 2) {
    thumbnails.hidden = true;
    return;
  }
  thumbnails.hidden = false;

  images.forEach((url, index) => {
    const button = document.createElement("button");
    button.className = "good-thumbnail";
    button.type = "button";
    button.setAttribute("aria-label", `查看第 ${index + 1} 張商品圖片`);
    button.setAttribute("aria-pressed", String(index === 0));
    const image = document.createElement("img");
    image.src = url;
    image.alt = "";
    image.loading = "lazy";
    button.append(image);
    button.addEventListener("click", () => {
      $("goodImage").src = url;
      $("goodImage").hidden = false;
      $("goodImageFrame").classList.remove("is-empty");
      thumbnails.querySelectorAll("button").forEach((item, itemIndex) => {
        item.setAttribute("aria-pressed", String(itemIndex === index));
      });
    });
    thumbnails.append(button);
  });
}

function renderGood(good) {
  currentGood = good;
  $("goodDetail").hidden = false;
  $("goodStatus").textContent = "";
  $("goodName").textContent = good.name;
  $("goodPrice").textContent = formatPrice(good.price);
  $("goodLocation").textContent = good.location;
  $("goodQuantity").textContent = `${good.quantity} 件`;
  $("goodId").textContent = `#${good.id}`;
  $("goodCreated").textContent = formatDate(good.created_at);
  $("goodSeller").textContent = `#${good.seller_id}`;
  $("goodAvailability").textContent =
    good.status === "available" ? "上架中" : good.status;

  const description = $("goodDescription");
  description.textContent = good.description || "";
  description.hidden = !good.description;

  const images = Array.isArray(good.image_urls) ? good.image_urls : [];
  const image = $("goodImage");
  image.onerror = () => {
    image.hidden = true;
    $("goodImageFrame").classList.add("is-empty");
    $("goodImageFrame").setAttribute("aria-label", "商品圖片無法載入");
  };
  if (images.length) {
    image.src = images[0];
    image.alt = good.name;
    image.hidden = false;
    $("goodImageFrame").classList.remove("is-empty");
  } else {
    image.removeAttribute("src");
    image.hidden = true;
    $("goodImageFrame").classList.add("is-empty");
    $("goodImageFrame").setAttribute("aria-label", "此商品沒有圖片");
  }
  renderThumbnails(images);

  const isSeller = currentUser?.id === good.seller_id;
  $("contactButton").disabled = isSeller;
  $("contactButton").textContent = isSeller ? "這是你的商品" : "聯絡賣家";
  $("purchaseButton").disabled = isSeller;
  $("purchaseButton").textContent = isSeller ? "這是你的商品" : "立即購買";
  $("purchaseButton").hidden = good.status !== "available" || good.quantity < 1;
  $("favoriteButton").hidden = good.status !== "available";
}

async function addFavorite(button) {
  const token = getAccessToken();
  if (!token) {
    location.assign(loginUrl());
    return;
  }

  button.disabled = true;
  button.textContent = "收藏中…";
  try {
    const response = await fetch(
      `${getApiUrl()}/favorites/${currentGood.id}`,
      { method: "POST", headers: { Authorization: `Bearer ${token}` } },
    );
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("伺服器回應格式錯誤，請稍後再試。");
    }
    if (response.status === 401) {
      sessionStorage.removeItem("marketplace_access_token");
      location.assign(loginUrl());
      return;
    }
    if (response.status === 409) {
      button.textContent = "已收藏";
      button.classList.add("is-saved");
      showToast("這項商品已在收藏中。");
      return;
    }
    if (!response.ok) {
      throw new Error(apiError(payload, response.status));
    }
    button.textContent = "已收藏";
    button.classList.add("is-saved");
    showToast("已加入收藏。");
  } catch (error) {
    button.textContent = "♡ 收藏商品";
    showError(error instanceof Error ? error.message : "收藏失敗，請稍後再試。");
  } finally {
    button.disabled = false;
  }
}

function contactSeller() {
  if (currentUser?.id === currentGood.seller_id) return;
  const url = detailActionUrl("messages.html");
  url.searchParams.set("good_name", currentGood.name);
  url.searchParams.set("seller_id", String(currentGood.seller_id));
  if (!getAccessToken()) {
    location.assign(loginUrl(url.href));
    return;
  }
  location.assign(url.href);
}

function purchaseGood() {
  if (!getAccessToken()) {
    location.assign(loginUrl(detailActionUrl("purchase.html").href));
    return;
  }
  location.assign(detailActionUrl("purchase.html").href);
}

async function loadGood() {
  if (!Number.isInteger(goodId) || goodId < 1) {
    $("goodStatus").textContent = "";
    showError("商品連結缺少有效的商品編號。");
    return;
  }

  const token = getAccessToken();
  const requests = [request(`/goods/${goodId}`)];
  if (token) {
    requests.push(
      request("/users/me", {
        headers: { Authorization: `Bearer ${token}` },
      }).catch((error) => {
        if (error?.status === 401) {
          try {
            sessionStorage.removeItem("marketplace_access_token");
          } catch {
            showError("登入已失效，且瀏覽器未允許清除登入憑證。");
            return null;
          }
          return null;
        }
        showError(`無法確認登入狀態：${error.message}`);
        return null;
      }),
    );
  }

  try {
    const [good, profile] = await Promise.all(requests);
    currentUser = profile;
    renderGood(good);
  } catch (error) {
    $("goodStatus").textContent = "";
    showError(error instanceof Error ? error.message : "無法載入商品資料。");
  }
}

const returnTo = params.get("return_to");
if (returnTo) {
  try {
    const target = new URL(returnTo, location.href);
    if (target.origin === location.origin) {
      $("backLink").href = target.href;
    }
  } catch {
    showError("返回連結無效，請使用下方導覽返回商品列表。");
  }
}

$("apiUrl").value =
  params.get("api_url") ||
  store.get("marketplace_api_url") ||
  DEFAULT_API_URL;
if (params.has("api_url")) {
  store.set("marketplace_api_url", $("apiUrl").value);
}
$("apiUrl").addEventListener("change", () => {
  store.set("marketplace_api_url", $("apiUrl").value.trim());
  $("goodError").hidden = true;
  loadGood();
});
$("favoriteButton").addEventListener("click", () =>
  addFavorite($("favoriteButton")),
);
$("contactButton").addEventListener("click", contactSeller);
$("purchaseButton").addEventListener("click", purchaseGood);
loadGood();
