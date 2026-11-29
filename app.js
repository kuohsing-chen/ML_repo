const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const state = { badges: new Set(), image: null, aiEnabled: false, seq: 0 };
const $ = (id) => document.getElementById(id);
let currentUser = null;

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2600);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BADGE_LABEL = {
  sweet: "🍬 甜甜價",
  urgent: "⏰ 急售",
  immediate: "⚡ 可立即取貨",
};
const ICONS = [
  [/風扇|電扇|循環扇/, "🌀"],
  [/除濕|乾燥|防潮/, "💧"],
  [/課本|教科書|原文書|書/, "📚"],
  [/燈/, "💡"],
  [/吹風機/, "💨"],
  [/收納|置物|櫃|架/, "🗄️"],
  [/電鍋|快煮壺|熱水壺/, "🍲"],
  [/冰箱/, "🧊"],
  [/被|枕|床/, "🛏️"],
  [/椅/, "🪑"],
  [/桌/, "🪵"],
  [/延長線|插座/, "🔌"],
  [/腳踏車|單車/, "🚲"],
  [/螢幕|電腦|筆電/, "🖥️"],
  [/傘/, "☂️"],
  [/瑜珈|運動/, "🧘"],
];
const iconFor = (name) =>
  ICONS.find(([pattern]) => pattern.test(name))?.[1] || "📦";
const hueFor = (id) => (id * 47) % 360;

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
      toast("瀏覽器未允許儲存設定。");
    }
  },
};

function getApiUrl() {
  return $("apiUrl").value.trim().replace(/\/+$/, "");
}

function getAccessToken() {
  try {
    return sessionStorage.getItem("marketplace_access_token");
  } catch {
    return null;
  }
}

function getLoginUrl(returnTarget = location.href) {
  const returnUrl = new URL(returnTarget, location.href);
  const loginUrl = new URL("login.html", location.href);
  loginUrl.searchParams.set(
    "next",
    `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`,
  );
  return loginUrl.href;
}

function setApiError(payload, status) {
  if (typeof payload.detail === "string") return payload.detail;
  if (Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `搜尋失敗（HTTP ${status}）`;
}

function getApiError(payload, status) {
  return payload && typeof payload === "object"
    ? setApiError(payload, status)
    : `API 請求失敗（HTTP ${status}）`;
}

async function addFavorite(goodId, button) {
  const token = getAccessToken();
  if (!token) {
    location.assign(getLoginUrl());
    return;
  }

  button.disabled = true;
  button.textContent = "收藏中…";
  try {
    const response = await fetch(`${getApiUrl()}/favorites/${goodId}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const result = await response.json();
    if (response.status === 401) {
      endSession();
      location.assign(getLoginUrl());
      return;
    }
    if (response.status === 409) {
      button.textContent = "已收藏";
      button.classList.add("is-saved");
      toast("這項商品已在收藏中。");
      return;
    }
    if (!response.ok) {
      throw new Error(getApiError(result, response.status));
    }
    button.textContent = "已收藏";
    button.classList.add("is-saved");
    toast("已加入收藏。");
  } catch (error) {
    button.disabled = false;
    button.textContent = "♡ 收藏";
    toast(`加入收藏失敗：${error.message}`);
  }
}

function startConversation(good) {
  const conversationUrl = new URL("messages.html", location.href);
  conversationUrl.searchParams.set("good_id", String(good.id));
  conversationUrl.searchParams.set("good_name", good.name);
  conversationUrl.searchParams.set("seller_id", String(good.seller_id));
  if (!getAccessToken()) {
    location.assign(getLoginUrl(conversationUrl.href));
    return;
  }
  if (currentUser?.id === good.seller_id) {
    toast("不能對自己刊登的商品發訊息。");
    return;
  }
  location.assign(conversationUrl.href);
}

function startPurchase(good) {
  const purchaseUrl = new URL("purchase.html", location.href);
  purchaseUrl.searchParams.set("good_id", String(good.id));
  if (!getAccessToken()) {
    location.assign(getLoginUrl(purchaseUrl.href));
    return;
  }
  if (currentUser?.id === good.seller_id) {
    toast("不能購買自己刊登的商品。");
    return;
  }
  location.assign(purchaseUrl.href);
}

function goodDetailsUrl(goodId) {
  const detailUrl = new URL("good.html", location.href);
  detailUrl.searchParams.set("good_id", String(goodId));
  detailUrl.searchParams.set(
    "return_to",
    `${location.pathname}${location.search}${location.hash}`,
  );
  return detailUrl.href;
}

function renderSignedOut() {
  currentUser = null;
  $("signedOutActions").hidden = false;
  $("signedInActions").hidden = true;
  $("accountDropdown").hidden = true;
  $("accountToggle").setAttribute("aria-expanded", "false");
}

function renderSignedIn(profile) {
  currentUser = profile;
  $("signedOutActions").hidden = true;
  $("signedInActions").hidden = false;
  $("accountName").textContent = profile.username;
  $("accountToggle").setAttribute(
    "aria-label",
    `帳號選單：${profile.username}`,
  );
  $("accountInitial").textContent =
    Array.from(profile.username.trim())[0] || "用";

  const avatar = $("accountAvatar");
  avatar.onerror = () => {
    avatar.hidden = true;
    $("accountInitial").hidden = false;
  };
  if (profile.avatar_url) {
    avatar.src = profile.avatar_url;
    avatar.hidden = false;
    $("accountInitial").hidden = true;
  } else {
    avatar.removeAttribute("src");
    avatar.hidden = true;
    $("accountInitial").hidden = false;
  }
}

function endSession(message) {
  try {
    sessionStorage.removeItem("marketplace_access_token");
  } catch {
    toast("瀏覽器未允許清除登入憑證。");
    return;
  }
  renderSignedOut();
  if (message) toast(message);
}

async function loadCurrentUser() {
  let token;
  try {
    token = sessionStorage.getItem("marketplace_access_token");
  } catch {
    renderSignedOut();
    toast("無法讀取登入狀態，請重新登入。");
    return;
  }
  if (!token) {
    renderSignedOut();
    return;
  }

  renderSignedIn({ username: "使用者", avatar_url: null });
  try {
    const response = await fetch(`${getApiUrl()}/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const profile = await response.json();
    if (response.status === 401) {
      endSession("登入狀態已失效，請重新登入。");
      return;
    }
    if (!response.ok) {
      throw new Error(getApiError(profile, response.status));
    }
    if (
      !profile ||
      typeof profile.username !== "string" ||
      (profile.avatar_url !== null &&
        typeof profile.avatar_url !== "string")
    ) {
      throw new Error("帳號資料格式不正確。");
    }
    renderSignedIn(profile);
  } catch (error) {
    toast(`無法載入帳號資訊：${error.message}`);
  }
}

async function uploadAvatar(file) {
  if (file.size > 8 * 1024 * 1024) {
    toast("圖片太大（上限 8MB）");
    return;
  }
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
    toast("只能上傳 JPG、PNG、WebP 或 GIF 圖片");
    return;
  }

  let token;
  try {
    token = sessionStorage.getItem("marketplace_access_token");
  } catch {
    toast("無法讀取登入憑證，請重新登入。");
    return;
  }
  if (!token) {
    renderSignedOut();
    toast("請先登入再更換頭像。");
    return;
  }

  const formData = new FormData();
  formData.append("image", file);
  try {
    const response = await fetch(`${getApiUrl()}/users/me/avatar`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    const result = await response.json();
    if (response.status === 401) {
      endSession("登入狀態已失效，請重新登入。");
      return;
    }
    if (!response.ok) {
      throw new Error(getApiError(result, response.status));
    }
    if (typeof result.avatar_url !== "string") {
      throw new Error("頭像更新回應格式不正確。");
    }
    renderSignedIn({ ...currentUser, avatar_url: result.avatar_url });
    toast("頭像已更新。");
  } catch (error) {
    toast(`頭像更新失敗：${error.message}`);
  }
}

async function init() {
  const params = new URLSearchParams(location.search);
  $("apiUrl").value =
    params.get("api_url") ||
    store.get("marketplace_api_url") ||
    DEFAULT_API_URL;
  if (params.has("api_url")) {
    store.set("marketplace_api_url", $("apiUrl").value);
  }

  $("location").replaceChildren(new Option("不指定", ""));
  state.aiEnabled = false;
  $("aiConsent").checked = false;
  $("aiConsentRow").hidden = true;
  $("camBtn").hidden = true;
  try {
    const response = await fetch(`${getApiUrl()}/search/config`);
    const config = await response.json();
    if (!response.ok) throw new Error(setApiError(config, response.status));
    state.aiEnabled = Boolean(config.aiEnabled);
    for (const dorm of config.dorms) {
      $("location").add(new Option(dorm, dorm));
    }
    $("aiConsentRow").hidden = !state.aiEnabled;
    syncAiControls();
  } catch (error) {
    toast(`無法讀取搜尋設定：${error.message}`);
  }

  $("location").value =
    params.get("location") || store.get("sd_location") || "";
  $("sort").value = params.get("sort") || "smart";
  $("maxPrice").value = params.get("max_price") || "";
  $("q").value = params.get("q") || "";
  (params.get("badge") || "")
    .split(",")
    .filter(Boolean)
    .forEach((badge) => state.badges.add(badge));
  syncChips();
  search();
}

function syncChips() {
  document
    .querySelectorAll("#filters .chip")
    .forEach((chip) =>
      chip.classList.toggle("on", state.badges.has(chip.dataset.badge)),
    );
}

function params() {
  const searchParams = new URLSearchParams();
  const query = $("q").value.trim();
  if (query && !state.image) searchParams.set("q", query);
  if ($("location").value) {
    searchParams.set("location", $("location").value);
  }
  searchParams.set("sort", $("sort").value);
  if ($("maxPrice").value !== "") {
    searchParams.set("max_price", $("maxPrice").value);
  }
  if (state.aiEnabled && $("aiConsent").checked) {
    searchParams.set("use_ai", "true");
  }
  if (state.badges.size) {
    searchParams.set("badge", [...state.badges].join(","));
  }
  return searchParams;
}

async function search() {
  if (!getApiUrl()) {
    toast("請先設定 FastAPI 服務網址。");
    return;
  }
  const searchParams = params();
  history.replaceState(
    null,
    "",
    searchParams.toString() ? `?${searchParams}` : location.pathname,
  );
  const sequence = ++state.seq;
  $("empty").hidden = true;
  $("count").textContent = "搜尋中…";
  const results = $("results");
  results.replaceChildren(
    element("div", "skeleton"),
    element("div", "skeleton"),
    element("div", "skeleton"),
  );

  try {
    let response;
    if (state.image) {
      const formData = new FormData();
      formData.append("image", state.image);
      if ($("q").value.trim()) formData.append("text", $("q").value.trim());
      for (const [key, value] of searchParams) {
        if (key !== "q") formData.append(key, value);
      }
      response = await fetch(`${getApiUrl()}/search/image`, {
        method: "POST",
        body: formData,
      });
    } else {
      response = await fetch(`${getApiUrl()}/search?${searchParams}`);
    }
    const data = await response.json();
    if (sequence !== state.seq) return;
    if (!response.ok) throw new Error(setApiError(data, response.status));
    render(data);
  } catch (error) {
    if (sequence !== state.seq) return;
    results.replaceChildren();
    $("count").textContent = "";
    showEmpty("😵", error.message || "搜尋失敗，請稍後再試。");
  }
}

function renderIntent(intent, query) {
  const box = $("intent");
  box.replaceChildren();
  const hasInfo =
    intent.terms.length > 0 ||
    intent.maxPrice !== null ||
    intent.minPrice !== null ||
    intent.summary;
  if (!hasInfo || (!query && !state.image)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.append(element("b", "", "🤖 我理解你想找："));
  if (intent.summary) box.append(document.createTextNode(intent.summary));

  const tags = element("div", "tags");
  intent.terms.forEach((term) => tags.append(element("span", "tag", term)));
  if (intent.minPrice !== null && intent.maxPrice !== null) {
    tags.append(
      element("span", "tag", `NT$${intent.minPrice}～${intent.maxPrice}`),
    );
  } else if (intent.maxPrice !== null) {
    tags.append(
      element(
        "span",
        "tag",
        intent.maxPrice === 0 ? "免費" : `NT$${intent.maxPrice} 以內`,
      ),
    );
  } else if (intent.minPrice !== null) {
    tags.append(element("span", "tag", `NT$${intent.minPrice} 以上`));
  }
  const preferences = {
    cheap: "偏好便宜",
    nearby: "偏好附近",
    immediate: "想盡快取貨",
  };
  Object.entries(intent.prefer)
    .filter(([, enabled]) => enabled)
    .forEach(([key]) =>
      tags.append(element("span", "tag", preferences[key])),
    );
  box.append(tags);
  if (intent.synonyms?.length) {
    box.append(
      element("div", "src", `也一併搜尋相近的：${intent.synonyms.join("、")}`),
    );
  }
}

const PART_LABEL = {
  relevance: "相關度",
  price: "價格",
  distance: "距離",
  condition: "商品狀況",
  urgency: "急售／優惠",
  freshness: "上架新鮮度",
};

// 推薦分數明細：讓使用者看到這個排名是怎麼算出來的。
function scoreBreakdown(good) {
  const details = element("details", "score-details");
  details.append(element("summary", "", "查看推薦分數明細"));
  const hasLocation = Boolean($("location").value);
  const hasQuery = Boolean($("q").value.trim()) || Boolean(state.image);
  for (const [key, label] of Object.entries(PART_LABEL)) {
    if (key === "distance" && !hasLocation) continue;
    if (key === "relevance" && !hasQuery) continue;
    const value = Math.max(0, Math.min(1, Number(good.match.parts?.[key] ?? 0)));
    const row = element("div", "part-row");
    row.append(element("span", "part-label", label));
    const track = element("div", "part-track");
    const fill = element("div", "part-fill");
    fill.style.width = `${Math.round(value * 100)}%`;
    track.append(fill);
    row.append(track, element("span", "part-value", `${Math.round(value * 100)}`));
    details.append(row);
  }
  if (!hasLocation) {
    details.append(element("p", "part-note", "選擇「我的宿舍」後，會加入距離分數。"));
  }
  return details;
}

function card(good) {
  const article = element("article", "card");
  const cover = element("div", "cover");
  if (good.image_urls?.[0]) {
    const image = element("img");
    image.src = good.image_urls[0];
    image.alt = good.name;
    image.loading = "lazy";
    cover.append(image);
  } else {
    cover.style.background = `hsl(${hueFor(good.id)} 55% 90%)`;
    cover.textContent = iconFor(good.name);
  }
  const imageLink = element("a", "good-card-image-link");
  imageLink.href = goodDetailsUrl(good.id);
  imageLink.setAttribute("aria-label", `查看商品詳情：${good.name}`);
  imageLink.append(cover);

  const body = element("div", "body");
  const row = element("div", "row1");
  const nameLink = element("a", "good-card-name-link");
  nameLink.href = goodDetailsUrl(good.id);
  nameLink.append(element("h3", "name", good.name));
  row.append(nameLink);
  if ($("sort").value === "smart") {
    row.append(element("span", "score", `${good.match.score}% 推薦`));
  }
  body.append(row);

  const price = Number(good.price);
  body.append(
    element(
      "div",
      price === 0 ? "price free" : "price",
      price === 0 ? "免費" : `NT$ ${price.toLocaleString()}`,
    ),
  );

  const where = [
    good.location,
    good.match.distance.label && good.match.distance.tier !== 2
      ? good.match.distance.label
      : null,
  ].filter(Boolean);
  body.append(
    element(
      "div",
      "meta",
      `📍 ${where.join(" · ")}${good.quantity > 1 ? ` · 剩 ${good.quantity} 件` : ""}`,
    ),
  );

  const badges = element("div", "badges");
  good.match.badges.forEach((badge) =>
    badges.append(
      element("span", `badge ${badge}`, BADGE_LABEL[badge] || badge),
    ),
  );
  if (good.match.condition) {
    badges.append(element("span", "badge", good.match.condition));
  }
  if (badges.children.length) body.append(badges);

  if (good.match.reasons.length) {
    const why = element("p", "why");
    why.append(
      element("b", "", "為什麼推薦："),
      document.createTextNode(good.match.reasons.join("、")),
    );
    body.append(why);
  }
  if ($("sort").value === "smart") body.append(scoreBreakdown(good));
  const favoriteButton = element("button", "favorite-button", "♡ 收藏");
  favoriteButton.type = "button";
  favoriteButton.setAttribute("aria-label", `收藏商品：${good.name}`);
  favoriteButton.addEventListener("click", () =>
    addFavorite(good.id, favoriteButton),
  );
  body.append(favoriteButton);
  const contactButton = element("button", "contact-button", "聯絡賣家");
  contactButton.type = "button";
  contactButton.addEventListener("click", () => startConversation(good));
  body.append(contactButton);
  if (good.status === "available" && good.quantity > 0) {
    const purchaseButton = element("button", "purchase-button", "立即購買");
    purchaseButton.type = "button";
    purchaseButton.addEventListener("click", () => startPurchase(good));
    body.append(purchaseButton);
  }
  article.append(imageLink, body);
  return article;
}

function render(data) {
  renderIntent(data.intent, data.query);
  const results = $("results");
  results.replaceChildren();
  if (!data.total) {
    $("count").textContent = "";
    showEmpty("🔍", "找不到符合的商品", ["免費", "除濕機", "課本", "檯燈"]);
    return;
  }
  $("count").textContent =
    `找到 ${data.total} 件商品` +
    (data.results.length < data.total ? `（顯示前 ${data.results.length} 件）` : "");
  data.results.forEach((good) => results.append(card(good)));
}

function showEmpty(icon, message, suggestions = []) {
  const empty = $("empty");
  empty.replaceChildren(element("div", "big", icon), element("p", "", message));
  if (suggestions.length) {
    empty.append(element("p", "", "試試看："));
    suggestions.forEach((suggestion) => {
      const button = element("button", "", suggestion);
      button.type = "button";
      button.onclick = () => runText(suggestion);
      empty.append(button);
    });
  }
  empty.hidden = false;
}

function runText(text) {
  clearImage(false);
  $("q").value = text;
  search();
}

function clearImage(rerun = true) {
  if (!state.image) return;
  state.image = null;
  $("imgChip").hidden = true;
  URL.revokeObjectURL($("imgThumb").src);
  if (rerun) search();
}

$("searchForm").addEventListener("submit", (event) => {
  event.preventDefault();
  search();
});
$("examples").addEventListener("click", (event) => {
  if (event.target instanceof HTMLButtonElement) {
    runText(event.target.textContent);
  }
});
$("sort").addEventListener("change", search);
$("maxPrice").addEventListener("change", search);
$("location").addEventListener("change", () => {
  store.set("sd_location", $("location").value);
  search();
});
$("filters").addEventListener("click", (event) => {
  const button = event.target.closest(".chip");
  if (!button) return;
  const badge = button.dataset.badge;
  if (state.badges.has(badge)) state.badges.delete(badge);
  else state.badges.add(badge);
  syncChips();
  search();
});
$("apiUrl").addEventListener("change", () => {
  store.set("marketplace_api_url", getApiUrl());
  init();
  loadCurrentUser();
});
$("accountToggle").addEventListener("click", () => {
  const menu = $("accountDropdown");
  menu.hidden = !menu.hidden;
  $("accountToggle").setAttribute(
    "aria-expanded",
    String(!menu.hidden),
  );
});
$("accountArea").addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    $("accountDropdown").hidden = true;
    $("accountToggle").setAttribute("aria-expanded", "false");
    $("accountToggle").focus();
  }
});
document.addEventListener("click", (event) => {
  if (!$("accountArea").contains(event.target)) {
    $("accountDropdown").hidden = true;
    $("accountToggle").setAttribute("aria-expanded", "false");
  }
});
$("chooseAvatarButton").addEventListener("click", () => $("avatarInput").click());
$("avatarInput").addEventListener("change", (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) uploadAvatar(file);
});
$("logoutButton").addEventListener("click", () => endSession("已登出。"));
$("aiConsent").addEventListener("change", () => {
  syncAiControls();
  if (!$("aiConsent").checked) clearImage(false);
  search();
});

$("camBtn").addEventListener("click", () => $("imgInput").click());
$("imgInput").addEventListener("change", (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) {
    toast("圖片太大（上限 8MB）");
    return;
  }
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
    toast("只能上傳 JPG、PNG、WebP 或 GIF 圖片");
    return;
  }
  if (state.image) URL.revokeObjectURL($("imgThumb").src);
  state.image = file;
  $("imgThumb").src = URL.createObjectURL(file);
  $("imgChip").hidden = false;
  search();
});
$("imgClear").addEventListener("click", () => clearImage(true));

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognition) {
  const button = $("micBtn");
  button.hidden = false;
  let recognition = null;
  button.addEventListener("click", () => {
    if (recognition) {
      recognition.stop();
      return;
    }
    recognition = new SpeechRecognition();
    recognition.lang = "zh-TW";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      $("q").value = [...event.results]
        .map((result) => result[0].transcript)
        .join("");
      runText($("q").value);
    };
    recognition.onerror = () => toast("無法使用麥克風，請確認權限");
    recognition.onend = () => {
      recognition = null;
      button.classList.remove("recording");
    };
    recognition.start();
    button.classList.add("recording");
  });
}

function syncAiControls() {
  $("camBtn").hidden = !state.aiEnabled || !$("aiConsent").checked;
}

init();
loadCurrentUser();
