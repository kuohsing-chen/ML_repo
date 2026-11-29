const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const $ = (id) => document.getElementById(id);
const form = $("sellForm");
const button = $("sellButton");
const message = $("sellMessage");
const updateImageForm = $("updateImageForm");
const updateImageButton = $("updateImageButton");
const updateImageMessage = $("updateImageMessage");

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
      return true;
    } catch {
      return false;
    }
  },
};

function getApiUrl() {
  return $("apiUrl").value.trim().replace(/\/+$/, "");
}

function validateApiUrl() {
  const value = getApiUrl();
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error();
    }
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    throw new Error("請輸入有效的 FastAPI 服務網址（需以 http:// 或 https:// 開頭）。");
  }
}

function getAccessToken() {
  try {
    return sessionStorage.getItem("marketplace_access_token");
  } catch {
    return null;
  }
}

function getLoginUrl(formId) {
  const returnUrl = new URL(window.location.href);
  if (formId) returnUrl.hash = formId;

  const loginUrl = new URL("login.html", window.location.href);
  loginUrl.searchParams.set(
    "next",
    `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`,
  );
  return loginUrl.href;
}

function updateLoginLink(formId) {
  const loginLink = $("loginRequired").querySelector("a");
  if (loginLink) loginLink.href = getLoginUrl(formId);
}

function redirectToLogin(formId) {
  updateLoginLink(formId);
  window.location.assign(getLoginUrl(formId));
}

function setMessage(text, kind) {
  message.textContent = text;
  message.className = `form-message ${kind}`;
  message.hidden = false;
}

function setUpdateImageMessage(text, kind) {
  updateImageMessage.textContent = text;
  updateImageMessage.className = `form-message ${kind}`;
  updateImageMessage.hidden = false;
}

function formatApiError(response, payload) {
  if (response.status === 401) return "登入已失效，請重新登入後再刊登。";
  if (response.status === 403) return "你只能更換自己刊登商品的圖片。";
  if (response.status === 404) return "找不到這筆商品，請確認商品 ID。";
  if (response.status === 503) {
    return "目前無法寫入商品資料，請稍後再試。";
  }
  const detail =
    payload && typeof payload === "object" ? payload.detail : undefined;
  if (Array.isArray(detail)) {
    return detail.map((item) => item.msg || "欄位資料不正確").join("；");
  }
  if (typeof detail === "string") return detail;
  return `刊登失敗（HTTP ${response.status}），請稍後再試。`;
}

async function submitGood(event) {
  event.preventDefault();
  if (!form.reportValidity()) return;

  const token = getAccessToken();
  if (!token) {
    $("loginRequired").hidden = false;
    updateLoginLink(form.id);
    setMessage("請先登入後再刊登商品。", "error");
    return;
  }

  const formData = new FormData(form);
  const payload = {
    name: formData.get("name").trim(),
    description: formData.get("description").trim() || null,
    price: Number(formData.get("price")),
    quantity: Number(formData.get("quantity")),
    location: formData.get("location").trim(),
  };
  const tags = parseTags($("tagsInput").value);
  const image = formData.get("image");
  if (image.size > 8 * 1024 * 1024) {
    setMessage("圖片太大，請選擇 8 MB 以下的檔案。", "error");
    return;
  }

  button.disabled = true;
  button.textContent = "刊登中…";
  message.hidden = true;
  try {
    const apiUrl = validateApiUrl();
    const headers = { Authorization: `Bearer ${token}` };
    let response;
    if (image.size > 0) {
      const uploadData = new FormData();
      for (const [key, value] of Object.entries(payload)) {
        if (value !== null) uploadData.append(key, String(value));
      }
      uploadData.append("tags", tags.join(","));
      uploadData.append("image", image);
      response = await fetch(`${apiUrl}/goods/with-image`, {
        method: "POST",
        headers,
        body: uploadData,
      });
    } else {
      response = await fetch(`${apiUrl}/goods`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, tags }),
      });
    }
    let responseBody;
    try {
      responseBody = await response.json();
    } catch {
      throw new Error("伺服器回應格式錯誤，請稍後再試。");
    }
    if (!response.ok) {
      throw new Error(formatApiError(response, responseBody));
    }
    if (!responseBody || typeof responseBody.id !== "number") {
      throw new Error("刊登服務回應缺少商品編號，請確認刊登狀態。");
    }

    setMessage(`「${payload.name}」已上架，商品編號：${responseBody.id}。`, "success");
    form.reset();
    syncTagPicker();
    $("draftResult").hidden = true;
  } catch (error) {
    const detail =
      error instanceof TypeError
        ? "無法連線到 FastAPI，請確認服務狀態、網址與 CORS 設定。"
        : error instanceof Error
          ? error.message
          : "刊登失敗，請稍後再試。";
    setMessage(detail, "error");
  } finally {
    button.disabled = false;
    button.textContent = "刊登商品";
  }
}

async function submitImageUpdate(event) {
  event.preventDefault();
  if (!updateImageForm.reportValidity()) return;

  const token = getAccessToken();
  if (!token) {
    $("loginRequired").hidden = false;
    redirectToLogin(updateImageForm.id);
    return;
  }

  const formData = new FormData(updateImageForm);
  const goodId = formData.get("good_id");
  updateImageButton.disabled = true;
  updateImageButton.textContent = "更新中…";
  updateImageMessage.hidden = true;
  try {
    const apiUrl = validateApiUrl();
    const response = await fetch(`${apiUrl}/goods/${goodId}/image`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ image_url: formData.get("image_url").trim() }),
    });
    let responseBody;
    try {
      responseBody = await response.json();
    } catch {
      throw new Error("伺服器回應格式錯誤，請稍後再試。");
    }
    if (!response.ok) {
      throw new Error(formatApiError(response, responseBody));
    }
    if (!responseBody || responseBody.id !== Number(goodId)) {
      throw new Error("圖片更新服務回應不符，請確認商品狀態。");
    }
    setUpdateImageMessage(`商品 ID ${goodId} 的圖片已更新。`, "success");
  } catch (error) {
    const detail =
      error instanceof TypeError
        ? "無法連線到 FastAPI，請確認服務狀態、網址與 CORS 設定。"
        : error instanceof Error
          ? error.message
          : "圖片更新失敗，請稍後再試。";
    setUpdateImageMessage(detail, "error");
  } finally {
    updateImageButton.disabled = false;
    updateImageButton.textContent = "更新商品圖片";
  }
}

$("apiUrl").value = store.get("marketplace_api_url") || DEFAULT_API_URL;
updateLoginLink();
try {
  $("apiUrl").value = validateApiUrl();
} catch {
  $("apiUrl").value = DEFAULT_API_URL;
}
$("loginRequired").hidden = Boolean(getAccessToken());

$("apiUrl").addEventListener("change", () => {
  try {
    const apiUrl = validateApiUrl();
    if (!store.set("marketplace_api_url", apiUrl)) {
      setMessage("瀏覽器未允許儲存 API 設定；目前頁面仍可使用此網址。", "error");
      return;
    }
    $("apiUrl").value = apiUrl;
    setMessage("API 服務網址已儲存。", "success");
  } catch (error) {
    setMessage(error.message, "error");
  }
});
form.addEventListener("submit", submitGood);
form.addEventListener("input", () => {
  if (!message.hidden && message.classList.contains("error")) {
    message.hidden = true;
  }
});
updateImageForm.addEventListener("submit", submitImageUpdate);
updateImageForm.addEventListener("input", () => {
  if (!updateImageMessage.hidden && updateImageMessage.classList.contains("error")) {
    updateImageMessage.hidden = true;
  }
});

// ---------------------------------------------------------------------------
// 拍－說－上架：AI 草稿、標籤、宿舍清單、語音輸入
// ---------------------------------------------------------------------------
const QUICK_TAGS = ["甜甜價", "急售", "可立即取貨", "宿舍退宿", "租屋必備"];
let aiEnabled = false;

function parseTags(value) {
  const seen = [];
  for (const raw of value.split(/[,，、\s]+/)) {
    const tag = raw.replace(/^[#＃]+/, "").trim();
    if (tag && !seen.includes(tag)) seen.push(tag);
  }
  return seen.slice(0, 10);
}

function setTags(tags) {
  $("tagsInput").value = parseTags(tags.join(",")).join(", ");
  syncTagPicker();
}

function syncTagPicker() {
  const current = parseTags($("tagsInput").value);
  for (const button of $("tagPicker").querySelectorAll("button")) {
    const on = current.includes(button.dataset.tag);
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
  }
}

function buildTagPicker() {
  const picker = $("tagPicker");
  for (const tag of QUICK_TAGS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tag-chip";
    button.dataset.tag = tag;
    button.textContent = `#${tag}`;
    button.addEventListener("click", () => {
      const current = parseTags($("tagsInput").value);
      const next = current.includes(tag)
        ? current.filter((item) => item !== tag)
        : [...current, tag];
      setTags(next);
    });
    picker.append(button);
  }
  $("tagsInput").addEventListener("input", syncTagPicker);
}

function setDraftMessage(text, kind) {
  const node = $("draftMessage");
  node.textContent = text;
  node.className = `form-message ${kind}`;
  node.hidden = false;
}

// AI 區選的照片自動帶到刊登表單，不用選兩次；賣家另外挑的刊登圖片不會被覆蓋。
let carriedImage = null;

function carryDraftImage() {
  const target = form.elements.image;
  const current = target.files[0];
  if (current && current !== carriedImage) return;
  const transfer = new DataTransfer();
  const [file] = $("draftImage").files;
  if (file) transfer.items.add(file);
  target.files = transfer.files;
  carriedImage = target.files[0] ?? null;
}

function fillIfEmpty(name, value) {
  const field = form.elements[name];
  if (!field || value === null || value === undefined || value === "") return;
  field.value = value;
}

// 上一次草稿自動填入的售價；下一件商品沒有建議價時要清掉，避免沿用。
let draftedPrice = "";

function applyDraft(draft) {
  fillIfEmpty("name", draft.name);
  fillIfEmpty("description", draft.description);
  const priceField = form.elements.price;
  const price = draft.asking_price ?? draft.suggested_price;
  if (price !== null && price !== undefined) {
    priceField.value = price;
    draftedPrice = priceField.value;
  } else if (priceField.value === draftedPrice) {
    priceField.value = "";
  }
  setTags(draft.tags || []);

  const estimate = draft.price_estimate;
  const priceNode = $("draftPrice");
  const ownPrice =
    draft.asking_price !== null && draft.asking_price !== undefined
      ? `你填的價格是 NT$${draft.asking_price}。`
      : "";
  priceNode.textContent = estimate
    ? `💰 估算建議售價 NT$${estimate.low}–${estimate.high}` +
      `（以參考新品價 NT$${estimate.reference_new_price}、使用年數與狀況推估，僅供參考）。` +
      ownPrice
    : `💰 這類商品沒有參考價，${ownPrice || "請自行定價。"}`;
  const questions = $("draftQuestions");
  questions.replaceChildren();
  if (draft.follow_up_questions?.length) {
    const title = document.createElement("strong");
    title.textContent =
      draft.source === "ai" ? "AI 想再確認：" : "建議補充：";
    const list = document.createElement("ul");
    for (const text of draft.follow_up_questions) {
      const item = document.createElement("li");
      item.textContent = text;
      list.append(item);
    }
    const hint = document.createElement("small");
    hint.textContent =
      "把答案補進上方描述後再按一次「AI 幫我填寫」，" +
      (estimate ? "估價會更準。" : "內容會更完整。");
    questions.append(title, list, hint);
    questions.hidden = false;
  } else {
    questions.hidden = true;
  }
  $("draftResult").hidden = false;
}

async function requestDraft() {
  const token = getAccessToken();
  if (!token) {
    $("loginRequired").hidden = false;
    updateLoginLink("aiCard");
    setDraftMessage("請先登入後再使用 AI 上架助理。", "error");
    return;
  }
  const text = $("draftText").value.trim();
  const image = $("draftImage").files[0];
  const useAI = $("draftConsent").checked;
  if (!text && !image) {
    setDraftMessage("請至少拍一張照片或說一句描述。", "error");
    return;
  }
  if (image && !useAI && !text) {
    setDraftMessage("未同意使用 AI 時，請提供文字描述來產生草稿。", "error");
    return;
  }
  if (image && image.size > 8 * 1024 * 1024) {
    setDraftMessage("圖片太大，請選擇 8 MB 以下的檔案。", "error");
    return;
  }
  const body = new FormData();
  body.append("text", text);
  body.append("use_ai", String(useAI));
  if (image && useAI) body.append("image", image);

  const button = $("draftButton");
  button.disabled = true;
  button.textContent = "分析中…";
  $("draftMessage").hidden = true;
  try {
    const response = await fetch(`${validateApiUrl()}/seller/draft`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("伺服器回應格式錯誤，請稍後再試。");
    }
    if (!response.ok) throw new Error(formatApiError(response, payload));
    applyDraft(payload);
    const via = payload.source === "ai" ? "AI 已" : "已用規則式分析";
    setDraftMessage(
      `${via}把結果填入下方表單，請確認後再刊登。${payload.note ? " " + payload.note : ""}`,
      payload.ai_failed ? "error" : "success",
    );
  } catch (error) {
    setDraftMessage(
      error instanceof TypeError
        ? "無法連線到 FastAPI，請確認服務狀態、網址與 CORS 設定。"
        : error.message || "分析失敗，請稍後再試。",
      "error",
    );
  } finally {
    button.disabled = false;
    button.textContent = "AI 幫我填寫";
  }
}

async function loadSearchConfig() {
  try {
    const response = await fetch(`${validateApiUrl()}/search/config`);
    if (!response.ok) return;
    const config = await response.json();
    const list = $("dormList");
    for (const dorm of config.dorms || []) {
      const option = document.createElement("option");
      option.value = dorm;
      list.append(option);
    }
    aiEnabled = Boolean(config.aiEnabled);
    $("draftConsentRow").hidden = !aiEnabled;
  } catch {
    // 設定載入失敗不影響手動刊登。
  }
}

const SpeechRecognitionApi = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognitionApi) {
  const micButton = $("draftMic");
  micButton.hidden = false;
  let recognition = null;
  micButton.addEventListener("click", () => {
    if (recognition) {
      recognition.stop();
      return;
    }
    recognition = new SpeechRecognitionApi();
    recognition.lang = "zh-TW";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const spoken = [...event.results].map((result) => result[0].transcript).join("");
      const box = $("draftText");
      box.value = box.value ? `${box.value} ${spoken}` : spoken;
    };
    recognition.onerror = () => setDraftMessage("無法使用麥克風，請確認瀏覽器權限。", "error");
    recognition.onend = () => {
      recognition = null;
      micButton.classList.remove("recording");
    };
    recognition.start();
    micButton.classList.add("recording");
  });
}

buildTagPicker();
$("draftImage").addEventListener("change", carryDraftImage);
$("draftButton").addEventListener("click", requestDraft);
loadSearchConfig();
$("apiUrl").addEventListener("change", loadSearchConfig);
