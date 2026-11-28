const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const state = { badges: new Set(), image: null, aiEnabled: false, seq: 0 };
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

function setApiError(payload, status) {
  if (typeof payload.detail === "string") return payload.detail;
  if (Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `搜尋失敗（HTTP ${status}）`;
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

  const body = element("div", "body");
  const row = element("div", "row1");
  row.append(element("h3", "name", good.name));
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
  article.append(cover, body);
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
});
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
