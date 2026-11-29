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
        body: JSON.stringify(payload),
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
