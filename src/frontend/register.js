const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const $ = (id) => document.getElementById(id);
const form = $("registerForm");
const button = $("registerButton");
const message = $("registerMessage");
const password = $("password");
const confirmPassword = $("confirmPassword");

const FIELD_LABELS = {
  student_id: "學號",
  college: "學院",
  grade: "年級",
  username: "帳號",
  email: "Email",
  password: "密碼",
};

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

function setMessage(text, kind) {
  message.textContent = text;
  message.className = `form-message ${kind}`;
  message.hidden = false;
}

function formatApiError(response, payload) {
  if (response.status === 409) {
    return "此學號、帳號或 Email 已註冊，請確認資料或改用其他值。";
  }
  if (response.status === 503) {
    return "目前無法連線或寫入資料庫，請稍後再試。";
  }
  const detail =
    payload && typeof payload === "object" ? payload.detail : undefined;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        const field = item.loc?.at(-1);
        const label = FIELD_LABELS[field];
        const description = item.msg || "資料格式不正確";
        return label ? `${label}：${description}` : description;
      })
      .join("；");
  }
  if (typeof detail === "string") return detail;
  return `註冊失敗（HTTP ${response.status}），請稍後再試。`;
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

function validatePasswordMatch() {
  confirmPassword.setCustomValidity(
    confirmPassword.value && confirmPassword.value !== password.value
      ? "兩次輸入的密碼不一致。"
      : "",
  );
}

async function submitRegistration(event) {
  event.preventDefault();
  validatePasswordMatch();
  if (!form.reportValidity()) return;

  const formData = new FormData(form);
  const payload = {
    student_id: formData.get("student_id").trim(),
    college: formData.get("college").trim(),
    grade: formData.get("grade").trim(),
    username: formData.get("username").trim(),
    email: formData.get("email").trim(),
    password: formData.get("password"),
  };

  button.disabled = true;
  button.textContent = "建立中…";
  message.hidden = true;
  try {
    const apiUrl = validateApiUrl();
    const response = await fetch(`${apiUrl}/users/register`, {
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

    const apiUrlSaved = store.set("marketplace_api_url", apiUrl);
    const persistenceNote = apiUrlSaved
      ? ""
      : " API 網址未能儲存到此瀏覽器。";
    form.reset();
    setMessage(
      `帳號「${responseBody.username}」已建立（ID：${responseBody.id}）。註冊不會自動登入。${persistenceNote}`,
      "success",
    );
  } catch (error) {
    const detail =
      error instanceof TypeError
        ? "無法連線到 FastAPI，請確認服務狀態、網址與 CORS 設定。"
        : error instanceof Error
          ? error.message
          : "註冊失敗，請稍後再試。";
    setMessage(detail, "error");
  } finally {
    button.disabled = false;
    button.textContent = "建立帳號";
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
password.addEventListener("input", validatePasswordMatch);
confirmPassword.addEventListener("input", validatePasswordMatch);
form.addEventListener("submit", submitRegistration);
form.addEventListener("input", () => {
  if (!message.hidden && message.classList.contains("error")) {
    message.hidden = true;
  }
});
