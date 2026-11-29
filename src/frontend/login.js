const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const $ = (id) => document.getElementById(id);
const form = $("loginForm");
const button = $("loginButton");
const message = $("loginMessage");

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

function setMessage(text, kind) {
  message.textContent = text;
  message.className = `form-message ${kind}`;
  message.hidden = false;
}

function formatApiError(response, payload) {
  if (response.status === 401) return "帳號或密碼錯誤，請重新確認。";
  if (response.status === 503) {
    return "登入服務目前無法使用，請稍後再試或聯絡管理員。";
  }
  const detail =
    payload && typeof payload === "object" ? payload.detail : undefined;
  if (Array.isArray(detail)) {
    return detail.map((item) => item.msg || "資料格式不正確").join("；");
  }
  if (typeof detail === "string") return detail;
  return `登入失敗（HTTP ${response.status}），請稍後再試。`;
}

function getPostLoginUrl() {
  const fallback = new URL("index.html", window.location.href);
  const requestedUrl = new URLSearchParams(window.location.search).get("next");
  if (!requestedUrl) return fallback.href;

  try {
    const target = new URL(requestedUrl, window.location.href);
    const loginPage = new URL("login.html", window.location.href);
    if (
      target.origin !== window.location.origin ||
      target.username ||
      target.password ||
      target.pathname === loginPage.pathname
    ) {
      return fallback.href;
    }
    return target.href;
  } catch {
    return fallback.href;
  }
}

async function submitLogin(event) {
  event.preventDefault();
  if (!form.reportValidity()) return;

  const formData = new FormData(form);
  const payload = {
    identifier: formData.get("identifier").trim(),
    password: formData.get("password"),
  };

  button.disabled = true;
  button.textContent = "登入中…";
  message.hidden = true;
  try {
    const apiUrl = validateApiUrl();
    const response = await fetch(`${apiUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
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
    if (
      !responseBody ||
      typeof responseBody !== "object" ||
      typeof responseBody.access_token !== "string" ||
      responseBody.access_token.length === 0 ||
      typeof responseBody.user_id !== "number"
    ) {
      throw new Error("登入服務回應缺少必要資料，請稍後再試。");
    }

    let tokenSaved = false;
    try {
      sessionStorage.setItem("marketplace_access_token", responseBody.access_token);
      tokenSaved = true;
    } catch {
      tokenSaved = false;
    }
    if (!tokenSaved) {
      setMessage(
        "登入成功，但瀏覽器未允許儲存登入憑證；需要登入的功能目前無法使用。",
        "error",
      );
      return;
    }
    form.reset();
    window.location.replace(getPostLoginUrl());
  } catch (error) {
    const detail =
      error instanceof TypeError
        ? "無法連線到 FastAPI，請確認服務狀態、網址與 CORS 設定。"
        : error instanceof Error
          ? error.message
          : "登入失敗，請稍後再試。";
    setMessage(detail, "error");
  } finally {
    button.disabled = false;
    button.textContent = "登入";
  }
}

$("apiUrl").value = store.get("marketplace_api_url") || DEFAULT_API_URL;
try {
  $("apiUrl").value = validateApiUrl();
} catch {
  $("apiUrl").value = DEFAULT_API_URL;
}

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
form.addEventListener("submit", submitLogin);
form.addEventListener("input", () => {
  if (!message.hidden && message.classList.contains("error")) {
    message.hidden = true;
  }
});
