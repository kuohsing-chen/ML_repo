const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
// 後端一次最多回傳 100 件；前端每捲到底部再顯示下一批。
const SEARCH_LIMIT = 100;
const PAGE_SIZE = 12;
const state = {
  badges: new Set(),
  image: null,
  aiEnabled: false,
  seq: 0,
  results: [],
  total: 0,
  shown: 0,
  view: { sort: "smart", hasLocation: false, hasQuery: false },
};
const $ = (id) => document.getElementById(id);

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
      window.siteHeader?.endSession();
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
  if (window.siteHeader?.user?.id === good.seller_id) {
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
  if (window.siteHeader?.user?.id === good.seller_id) {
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
  syncAiControls();
  try {
    const response = await fetch(`${getApiUrl()}/search/config`);
    const config = await response.json();
    if (!response.ok) throw new Error(setApiError(config, response.status));
    state.aiEnabled = Boolean(config.aiEnabled);
    for (const dorm of config.dorms) {
      $("location").add(new Option(dorm, dorm));
    }
    syncAiControls();
  } catch (error) {
    toast(`無法讀取搜尋設定：${error.message}`);
  }

  $("location").value =
    params.get("location") || store.get("sd_location") || "";
  $("sort").value = params.get("sort") || "smart";
  if (!$("sort").value) $("sort").value = "smart";
  syncSortMenu();
  $("maxPrice").value = params.get("max_price") || "";
  $("compareMode").checked = params.get("compare") === "1";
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
  if (state.aiEnabled && getAccessToken() && $("aiConsent").checked) {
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
  const comparing = $("compareMode").checked && !state.image;
  const pageParams = new URLSearchParams(searchParams);
  if (comparing) pageParams.set("compare", "1");
  history.replaceState(
    null,
    "",
    pageParams.toString() ? `?${pageParams}` : location.pathname,
  );
  showCompare(comparing);
  if (comparing) {
    compareSearch(searchParams);
    return;
  }
  const sequence = ++state.seq;
  $("empty").hidden = true;
  $("count").textContent = "搜尋中…";
  const results = $("results");
  clearFeed();
  results.replaceChildren(...Array.from({ length: 3 }, skeletonCard));
  setLoading(true);

  try {
    // AI 搜尋需要登入；一般搜尋不附帶登入憑證。
    const headers = searchParams.has("use_ai")
      ? { Authorization: `Bearer ${getAccessToken()}` }
      : {};
    let response;
    if (state.image) {
      const formData = new FormData();
      formData.append("image", state.image);
      if ($("q").value.trim()) formData.append("text", $("q").value.trim());
      for (const [key, value] of searchParams) {
        if (key !== "q") formData.append(key, value);
      }
      formData.append("limit", String(SEARCH_LIMIT));
      response = await fetch(`${getApiUrl()}/search/image`, {
        method: "POST",
        headers,
        body: formData,
      });
    } else {
      const query = new URLSearchParams(searchParams);
      query.set("limit", String(SEARCH_LIMIT));
      response = await fetch(`${getApiUrl()}/search?${query}`, { headers });
    }
    const data = await response.json();
    if (sequence !== state.seq) return;
    if (response.status === 401 && headers.Authorization) {
      // 結束登入狀態會觸發 session-ended，改用一般搜尋重新查詢。
      window.siteHeader?.endSession("登入狀態已失效，AI 搜尋已關閉。");
      return;
    }
    if (!response.ok) throw new Error(setApiError(data, response.status));
    render(data);
    if (data.notice) toast(data.notice);
  } catch (error) {
    if (sequence !== state.seq) return;
    results.replaceChildren();
    $("count").textContent = "";
    showEmpty("😵", error.message || "搜尋失敗，請稍後再試。");
  } finally {
    if (sequence === state.seq) setLoading(false);
  }
}

// ---- 並排比較：同一句查詢分別用一般、加強（n-gram）、AI 三種方式搜尋 ----
const COMPARE_SHOWN = 5;

function showCompare(active) {
  $("compare").hidden = !active;
  $("recommendHeader").hidden = active;
  $("results").hidden = active;
  $("scrollSentinel").hidden = active;
  if (active) {
    $("intent").hidden = true;
    $("empty").hidden = true;
    clearFeed();
    $("results").replaceChildren();
    $("count").textContent = "";
  }
}

function compareAiBlocker() {
  if (!state.aiEnabled) return "伺服器沒有啟用 AI，無法比較這一欄。";
  if (!getAccessToken()) return "登入後即可比較 AI 搜尋。";
  if (!$("aiConsent").checked) return "勾選上方的 AI 同意選項後即可比較。";
  return null;
}

function fillCompareColumn(column, { data = null, message = "", loading = false }) {
  const count = column.querySelector(".compare-count");
  const terms = column.querySelector(".compare-terms");
  const list = column.querySelector(".compare-list");
  column.classList.toggle("is-loading", loading);
  column.classList.toggle("is-empty", Boolean(data && !data.total));
  terms.replaceChildren();
  list.replaceChildren();
  if (loading) {
    count.textContent = "搜尋中…";
    return;
  }
  if (!data) {
    count.textContent = message;
    return;
  }
  count.textContent = data.total ? `找到 ${data.total} 件` : "沒有名稱相符的商品";
  const intent = data.intent;
  if (intent.summary) terms.append(element("p", "compare-summary", `🤖 ${intent.summary}`));
  const words = [...intent.terms, ...(intent.synonyms || [])];
  if (words.length) {
    terms.append(element("span", "compare-terms-label", "搜尋詞："));
    words.forEach((word) => terms.append(element("span", "tag", word)));
  }
  if (data.notice) terms.append(element("p", "compare-summary", data.notice));
  data.results.slice(0, COMPARE_SHOWN).forEach((good) => {
    const item = element("li", "compare-item");
    const link = element("a", "compare-item-link");
    link.href = goodDetailsUrl(good.id);
    link.append(
      element("span", "compare-icon", iconFor(good.name)),
      element("span", "compare-name", good.name),
      element(
        "span",
        "compare-price",
        Number(good.price) === 0 ? "免費" : `NT$ ${Number(good.price).toLocaleString()}`,
      ),
    );
    item.append(link);
    if (good.match.reasons[0]) {
      item.append(element("span", "compare-why", good.match.reasons[0]));
    }
    list.append(item);
  });
  if (data.total > COMPARE_SHOWN) {
    list.append(element("li", "compare-more", `還有 ${data.total - COMPARE_SHOWN} 件`));
  }
}

async function compareSearch(searchParams) {
  const sequence = ++state.seq;
  const columns = [...document.querySelectorAll("#compare .compare-col")];
  if (!$("q").value.trim()) {
    columns.forEach((column) =>
      fillCompareColumn(column, { message: "輸入想找的東西，再按「搜尋」。" }),
    );
    return;
  }
  setLoading(true);
  await Promise.all(
    columns.map(async (column) => {
      const method = column.dataset.method;
      const query = new URLSearchParams(searchParams);
      query.delete("use_ai");
      query.set("limit", "20");
      const headers = {};
      if (method === "ai") {
        const blocker = compareAiBlocker();
        if (blocker) {
          fillCompareColumn(column, { message: blocker });
          return;
        }
        query.set("use_ai", "true");
        headers.Authorization = `Bearer ${getAccessToken()}`;
      } else {
        query.set("method", method);
      }
      fillCompareColumn(column, { loading: true });
      try {
        const response = await fetch(`${getApiUrl()}/search?${query}`, { headers });
        const data = await response.json();
        if (sequence !== state.seq) return;
        if (response.status === 401 && headers.Authorization) {
          fillCompareColumn(column, { message: "登入已過期，請重新登入。" });
          // 結束登入狀態會觸發 session-ended，重新整理這三欄。
          window.siteHeader?.endSession("登入已過期（每次登入可用 60 分鐘），請重新登入。");
          return;
        }
        if (!response.ok) throw new Error(getApiError(data, response.status));
        fillCompareColumn(column, { data });
      } catch (error) {
        if (sequence !== state.seq) return;
        fillCompareColumn(column, { message: error.message || "搜尋失敗，請稍後再試。" });
      }
    }),
  );
  if (sequence === state.seq) setLoading(false);
}

$("compareMode").addEventListener("change", search);

function setLoading(active) {
  $("loadingBar").classList.toggle("is-active", active);
  $("searchButton").classList.toggle("is-loading", active);
}

function skeletonCard() {
  const node = element("div", "skeleton-card");
  const body = element("div", "skeleton-body");
  for (const kind of ["title", "price", "short"]) {
    body.append(element("div", `skeleton skeleton-line ${kind}`));
  }
  node.append(element("div", "skeleton skeleton-media"), body);
  return node;
}

function renderIntent(intent, query, notice) {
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
  // 只有 AI 解讀的結果才標示機器人，規則式搜尋如實呈現。
  const fromAi = intent.source === "ai" || intent.source === "ai-image";
  box.append(
    element("b", "", fromAi ? "🤖 我理解你想找：" : "🔎 搜尋條件："),
  );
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
  // 提示訊息很快消失，搜尋摘要也保留一份。
  if (notice) box.append(element("div", "src", notice));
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
  const { hasLocation, hasQuery } = state.view;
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
  if (state.view.sort === "smart") {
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
  if (state.view.sort === "smart") body.append(scoreBreakdown(good));
  const favoriteButton = element("button", "favorite-button", "♡ 收藏");
  favoriteButton.type = "button";
  favoriteButton.setAttribute("aria-label", `收藏商品：${good.name}`);
  favoriteButton.addEventListener("click", () =>
    addFavorite(good.id, favoriteButton),
  );
  const actions = element("div", "good-card-actions");
  actions.append(favoriteButton);
  const contactButton = element("button", "contact-button", "聯絡賣家");
  contactButton.type = "button";
  contactButton.addEventListener("click", () => startConversation(good));
  actions.append(contactButton);
  if (good.status === "available" && good.quantity > 0) {
    const purchaseButton = element("button", "purchase-button", "立即購買");
    purchaseButton.type = "button";
    purchaseButton.addEventListener("click", () => startPurchase(good));
    actions.append(purchaseButton);
  }
  body.append(actions);
  article.append(imageLink, body);
  return article;
}

function render(data) {
  renderIntent(data.intent, data.query, data.notice);
  $("results").replaceChildren();
  if (!data.total) {
    $("count").textContent = "";
    showEmpty("🔍", "找不到符合的商品", ["免費", "除濕機", "課本", "檯燈"]);
    return;
  }
  $("count").textContent =
    `找到 ${data.total} 件商品` +
    (data.results.length < data.total ? `（顯示前 ${data.results.length} 件）` : "");
  // 記下這次搜尋的條件，之後捲動載入的卡片沿用同一組條件。
  state.view = {
    sort: $("sort").value,
    hasLocation: Boolean($("location").value),
    hasQuery: Boolean($("q").value.trim()) || Boolean(state.image),
  };
  state.results = data.results;
  state.total = data.total;
  showMore();
}

function clearFeed() {
  state.results = [];
  state.total = 0;
  state.shown = 0;
  $("scrollSentinel").replaceChildren();
}

function showMore() {
  const end = canAutoLoad ? state.shown + PAGE_SIZE : state.results.length;
  $("results").append(...state.results.slice(state.shown, end).map(card));
  state.shown = Math.min(end, state.results.length);
  updateSentinel();
}

function updateSentinel() {
  const sentinel = $("scrollSentinel");
  sentinel.replaceChildren();
  if (!state.shown) return;
  if (state.shown < state.results.length) {
    const status = element("div", "feed-status");
    const dots = element("span", "loading-dots");
    dots.setAttribute("aria-hidden", "true");
    dots.append(element("span"), element("span"), element("span"));
    status.append(dots, element("span", "", "載入更多商品中…"));
    sentinel.append(status);
    // 重新觀察：若底部仍在畫面內，會接著載入下一批。
    feedObserver.unobserve(sentinel);
    feedObserver.observe(sentinel);
    return;
  }
  const rest = state.total - state.shown;
  sentinel.append(
    element(
      "div",
      "feed-end",
      rest > 0
        ? `已顯示前 ${state.shown} 件 · 輸入關鍵字或條件可找到其他 ${rest} 件`
        : `已經滑到底了 · 共顯示 ${state.shown} 件商品`,
    ),
  );
}

const canAutoLoad = "IntersectionObserver" in window;
const feedObserver = canAutoLoad
  ? new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && state.shown < state.results.length) showMore();
      },
      { rootMargin: "220px 0px" },
    )
  : null;

// 排序下拉選單：外觀自訂，實際值仍存在隱藏的 <select id="sort">。
function buildSortMenu() {
  for (const option of $("sort").options) {
    const button = element("button", "sort-option", option.textContent);
    button.type = "button";
    button.dataset.value = option.value;
    button.setAttribute("role", "option");
    button.addEventListener("click", () => {
      setSortOpen(false);
      $("sortTrigger").focus();
      if ($("sort").value === option.value) return;
      $("sort").value = option.value;
      syncSortMenu();
      $("sort").dispatchEvent(new Event("change"));
    });
    $("sortMenu").append(button);
  }
  $("sortTrigger").addEventListener("click", () => {
    setSortOpen($("sortMenu").hidden);
    if (!$("sortMenu").hidden) $("sortMenu").querySelector('[aria-selected="true"]')?.focus();
  });
  $("sortDropdown").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setSortOpen(false);
      $("sortTrigger").focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    setSortOpen(true);
    const options = [...$("sortMenu").children];
    const step = event.key === "ArrowDown" ? 1 : -1;
    const from = options.indexOf(document.activeElement);
    const next = from < 0 ? $("sort").selectedIndex : (from + step + options.length) % options.length;
    options[next].focus();
  });
  document.addEventListener("click", (event) => {
    if (!$("sortDropdown").contains(event.target)) setSortOpen(false);
  });
  $("sortDropdown").addEventListener("focusout", (event) => {
    if (event.relatedTarget && !$("sortDropdown").contains(event.relatedTarget)) {
      setSortOpen(false);
    }
  });
}

function setSortOpen(open) {
  $("sortMenu").hidden = !open;
  $("sortTrigger").setAttribute("aria-expanded", String(open));
}

function syncSortMenu() {
  $("sortLabel").textContent = $("sort").selectedOptions[0].textContent;
  for (const button of $("sortMenu").children) {
    button.setAttribute("aria-selected", String(button.dataset.value === $("sort").value));
  }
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
});
$("aiConsent").addEventListener("change", () => {
  syncAiControls();
  if (!$("aiConsent").checked) clearImage(false);
  search();
});

document.addEventListener("session-ended", () => {
  const usedAI = $("aiConsent").checked;
  $("aiConsent").checked = false;
  syncAiControls();
  clearImage(false);
  if (usedAI) search();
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
  const signedIn = Boolean(getAccessToken());
  $("aiConsentRow").hidden = !state.aiEnabled || !signedIn;
  $("aiLoginHint").hidden = !state.aiEnabled || signedIn;
  $("aiLoginLink").href = getLoginUrl();
  $("camBtn").hidden = !state.aiEnabled || !signedIn || !$("aiConsent").checked;
}

buildSortMenu();
init();
