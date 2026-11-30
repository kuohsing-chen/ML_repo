const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const PAGE_SIZE = 100;
const $ = (id) => document.getElementById(id);
let currentUserId = null;
let currentConversationId = null;
let currentConversation = null;
let activeGoodId = null;
let activeGoodName = "";
let conversations = [];
let inboxPage = 1;
let inboxHasNext = false;
let messages = [];
let messagePage = 1;
let messageRequest = 0;
let polling = false;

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
      setInboxError("瀏覽器未允許儲存 API 設定。");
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

function getLoginUrl() {
  const returnUrl = new URL(location.href);
  const loginUrl = new URL("login.html", location.href);
  loginUrl.searchParams.set(
    "next",
    `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`,
  );
  return loginUrl.href;
}

function setInboxError(message) {
  $("inboxError").textContent = message;
  $("inboxError").hidden = false;
}

function setThreadError(message) {
  $("threadError").textContent = message;
  $("threadError").hidden = false;
}

function setErrorText(payload, status) {
  if (payload && typeof payload.detail === "string") {
    return payload.detail;
  }
  if (payload && Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `訊息操作失敗（HTTP ${status}）。`;
}

async function apiRequest(path, options = {}) {
  const token = getAccessToken();
  if (!token) {
    location.replace(getLoginUrl());
    return null;
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    ...options.headers,
  };
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${getApiUrl()}${path}`, {
    ...options,
    headers,
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("伺服器回應格式錯誤，請稍後再試。");
  }

  if (response.status === 401) {
    try {
      sessionStorage.removeItem("marketplace_access_token");
    } catch {
      setThreadError("登入已失效，且瀏覽器未允許清除登入憑證。");
    }
    location.replace(getLoginUrl());
    return null;
  }
  if (!response.ok) {
    throw new Error(setErrorText(payload, response.status));
  }
  return payload;
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("zh-TW", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function renderInbox() {
  const list = $("conversationList");
  list.replaceChildren();
  for (const conversation of conversations) {
    const button = document.createElement("button");
    button.className = "conversation-item";
    button.type = "button";
    if (conversation.id === currentConversationId) {
      button.classList.add("selected");
      button.setAttribute("aria-current", "true");
    }

    const top = document.createElement("span");
    top.className = "conversation-item-top";
    const name = document.createElement("strong");
    name.textContent = conversation.other_username || "對方";
    const unread = Number(conversation.unread_count) || 0;
    if (unread > 0) {
      const badge = document.createElement("span");
      badge.className = "unread-count";
      badge.textContent = String(unread);
      top.append(name, badge);
    } else {
      top.append(name);
    }

    const goodName = document.createElement("span");
    goodName.className = "conversation-good-name";
    goodName.textContent = conversation.good_name;
    const latest = document.createElement("span");
    latest.className = "conversation-latest";
    latest.textContent = conversation.latest_message || "尚無訊息";
    button.append(top, goodName, latest);
    button.addEventListener("click", () => openConversation(conversation));
    list.append(button);
  }

  $("inboxEmpty").hidden = conversations.length > 0;
  $("loadMoreConversations").hidden = !inboxHasNext;
}

async function loadInbox(append = false) {
  const nextPage = append ? inboxPage + 1 : 1;
  $("inboxError").hidden = true;
  try {
    const data = await apiRequest(
      `/conversations?page=${nextPage}&page_size=${PAGE_SIZE}`,
    );
    if (!data) return null;
    if (!Array.isArray(data.items) || typeof data.has_next !== "boolean") {
      throw new Error("對話清單格式不正確。");
    }
    conversations = append ? [...conversations, ...data.items] : data.items;
    inboxPage = data.page;
    inboxHasNext = data.has_next;
    renderInbox();
    return data;
  } catch (error) {
    setInboxError(
      error instanceof Error ? error.message : "無法載入對話清單。",
    );
    return null;
  }
}

async function findConversation(predicate) {
  let conversation = conversations.find(predicate);
  while (!conversation && inboxHasNext) {
    const data = await loadInbox(true);
    if (!data) return null;
    conversation = conversations.find(predicate);
  }
  return conversation || null;
}

function updateConversationUrl(conversationId, replace = false) {
  const url = new URL(location.href);
  url.searchParams.delete("good_id");
  url.searchParams.delete("good_name");
  url.searchParams.delete("seller_id");
  if (conversationId) {
    url.searchParams.set("conversation_id", String(conversationId));
  } else {
    url.searchParams.delete("conversation_id");
  }
  const updateHistory = replace ? history.replaceState : history.pushState;
  updateHistory.call(history, null, "", `${url.pathname}${url.search}${url.hash}`);
}

function showEmptyChat() {
  currentConversation = null;
  currentConversationId = null;
  activeGoodId = null;
  $("chatHeader").hidden = true;
  $("messageList").hidden = true;
  $("messageForm").hidden = true;
  $("chatEmpty").hidden = false;
  renderInbox();
}

function showStarter(goodId, goodName) {
  currentConversation = null;
  currentConversationId = null;
  activeGoodId = goodId;
  activeGoodName = goodName || `商品 #${goodId}`;
  $("chatEmpty").hidden = true;
  $("chatHeader").hidden = false;
  $("chatTitle").textContent = activeGoodName;
  $("chatSubtitle").textContent = "傳送第一則訊息以開始對話";
  $("messageList").replaceChildren();
  $("messageList").hidden = false;
  $("messageForm").hidden = false;
  $("messageLabel").textContent = "傳送第一則訊息";
  $("messageInput").value = "";
  $("threadError").hidden = true;
}

async function openConversation(conversation, updateUrl = true, replace = false) {
  currentConversation = conversation;
  currentConversationId = conversation.id;
  activeGoodId = null;
  activeGoodName = "";
  if (updateUrl) updateConversationUrl(conversation.id, replace);
  $("chatEmpty").hidden = true;
  $("chatHeader").hidden = false;
  $("chatTitle").textContent = conversation.good_name;
  $("chatSubtitle").textContent =
    `${conversation.other_username || "對方"} · 商品 #${conversation.good_id}`;
  $("messageForm").hidden = false;
  $("messageLabel").textContent = "傳送訊息";
  $("messageInput").value = "";
  $("threadError").hidden = true;
  renderInbox();
  await refreshMessages(true);
}

function renderMessages() {
  const list = $("messageList");
  list.replaceChildren();
  for (const message of messages) {
    const ownMessage = message.sender_id === currentUserId;
    const row = document.createElement("div");
    row.className = `message-row ${ownMessage ? "own-message" : "other-message"}`;

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    const sender = document.createElement("span");
    sender.className = "message-sender";
    sender.textContent = ownMessage
      ? "我"
      : currentConversation?.other_username || "對方";
    const content = document.createElement("p");
    content.className = "message-content";
    content.textContent = message.content;
    const time = document.createElement("time");
    time.className = "message-time";
    time.dateTime = message.created_at;
    time.textContent = ownMessage   ? `${message.is_read ? "已讀" : "未讀"} · ${formatTime(message.created_at)}`   : formatTime(message.created_at);
    bubble.append(sender, content, time);
    row.append(bubble);
    list.append(row);
  }
  list.hidden = false;
}

function syncConversationSummary() {
  if (!currentConversation || !messages.length) return;
  const latest = messages[messages.length - 1];
  currentConversation.latest_message = latest.content;
  currentConversation.latest_message_at = latest.created_at;
  currentConversation.unread_count = 0;
  const inboxConversation = conversations.find(
    (item) => item.id === currentConversationId,
  );
  if (inboxConversation && inboxConversation !== currentConversation) {
    inboxConversation.latest_message = latest.content;
    inboxConversation.latest_message_at = latest.created_at;
    inboxConversation.unread_count = 0;
  }
  renderInbox();
}

async function refreshMessages(reset = false) {
  if (!currentConversationId) return;
  const conversationId = currentConversationId;
  const requestId = ++messageRequest;
  const list = $("messageList");
  const wasAtBottom =
    list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  if (reset) {
    messages = [];
    messagePage = 1;
  }

  $("threadError").hidden = true;
  try {
    let page = reset ? 1 : messagePage;
    let hasNext = true;
    while (hasNext) {
      const data = await apiRequest(
        `/conversations/${conversationId}/messages?page=${page}&page_size=${PAGE_SIZE}`,
      );
      if (!data || requestId !== messageRequest) return;
      for (const message of data.items) {
        const existingIndex = messages.findIndex(
  (item) => item.id === message.id
);

        if (existingIndex === -1) {
  messages.push(message);
} else {
  messages[existingIndex] = message;
}
      }
      hasNext = data.has_next;
      messagePage = page;
      page += 1;
    }
    if (requestId !== messageRequest) return;
    messages.sort((left, right) => left.id - right.id);
    renderMessages();
    syncConversationSummary();
    if (reset || wasAtBottom) list.scrollTop = list.scrollHeight;
  } catch (error) {
    if (requestId === messageRequest) {
      setThreadError(
        error instanceof Error ? error.message : "無法載入對話訊息。",
      );
    }
  }
}

async function submitMessage(event) {
  event.preventDefault();
  const form = $("messageForm");
  if (!form.reportValidity()) return;
  const content = $("messageInput").value.trim();
  if (!content) {
    setThreadError("訊息不可為空白。");
    return;
  }

  const button = $("sendMessageButton");
  button.disabled = true;
  button.textContent = "傳送中…";
  $("threadError").hidden = true;
  try {
    const endpoint = currentConversationId
      ? `/conversations/${currentConversationId}/messages`
      : "/conversations";
    const body = currentConversationId
      ? { content }
      : { good_id: activeGoodId, content };
    const result = await apiRequest(endpoint, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!result) return;
    $("messageInput").value = "";

    if (!currentConversationId) {
      const goodId = activeGoodId;
      currentConversationId = result.id;
      activeGoodId = null;
      $("messageLabel").textContent = "傳送訊息";
      updateConversationUrl(result.id, true);
      const inboxData = await loadInbox();
      const createdConversation = conversations.find(
        (item) => item.id === result.id,
      );
      if (createdConversation) {
        currentConversation = createdConversation;
        $("chatTitle").textContent = createdConversation.good_name;
        $("chatSubtitle").textContent =
          `${createdConversation.other_username || "對方"} · 商品 #${goodId}`;
      } else {
        currentConversation = {
          id: result.id,
          good_id: goodId,
          good_name: activeGoodName,
          other_username: "對方",
        };
        $("chatSubtitle").textContent = `對方 · 商品 #${goodId}`;
      }
      if (!inboxData) renderInbox();
    } else {
      await loadInbox();
    }
    await refreshMessages(true);
  } catch (error) {
    setThreadError(
      error instanceof Error ? error.message : "訊息傳送失敗，請稍後再試。",
    );
  } finally {
    button.disabled = false;
    button.textContent = "傳送";
  }
}

async function initializeView() {
  if (!getAccessToken()) {
    location.replace(getLoginUrl());
    return;
  }
  $("inboxError").hidden = true;
  const profile = await apiRequest("/users/me");
  if (!profile) return;
  currentUserId = profile.id;

  const firstPage = await loadInbox();
  if (!firstPage) return;
  const params = new URLSearchParams(location.search);
  const conversationId = Number(params.get("conversation_id"));
  const goodId = Number(params.get("good_id"));
  const sellerId = Number(params.get("seller_id"));
  if (Number.isInteger(conversationId) && conversationId > 0) {
    const conversation = await findConversation(
      (item) => item.id === conversationId,
    );
    if (!conversation) {
      showEmptyChat();
      setThreadError("找不到這則對話，或你沒有讀取權限。");
      return;
    }
    await openConversation(conversation, false);
    return;
  }
  if (Number.isInteger(goodId) && goodId > 0) {
    if (Number.isInteger(sellerId) && sellerId === currentUserId) {
      showEmptyChat();
      setThreadError("不能對自己刊登的商品發訊息。");
      return;
    }
    const conversation = await findConversation((item) => item.good_id === goodId);
    if (conversation) {
      await openConversation(conversation, true, true);
      return;
    }
    showStarter(goodId, params.get("good_name"));
    return;
  }
  showEmptyChat();
}

async function refreshInbox() {
  conversations = [];
  inboxPage = 1;
  inboxHasNext = false;
  await loadInbox();
}

function initializeSafely() {
  initializeView().catch((error) => {
    setInboxError(
      error instanceof Error ? error.message : "無法載入訊息中心。",
    );
  });
}

$("apiUrl").value =
  new URLSearchParams(location.search).get("api_url") ||
  store.get("marketplace_api_url") ||
  DEFAULT_API_URL;
if (new URLSearchParams(location.search).has("api_url")) {
  store.set("marketplace_api_url", $("apiUrl").value);
}
$("apiUrl").addEventListener("change", () => {
  store.set("marketplace_api_url", $("apiUrl").value.trim());
  conversations = [];
  inboxPage = 1;
  inboxHasNext = false;
  initializeSafely();
});
$("refreshInbox").addEventListener("click", refreshInbox);
$("refreshMessages").addEventListener("click", () => refreshMessages());
$("loadMoreConversations").addEventListener("click", () => loadInbox(true));
$("messageForm").addEventListener("submit", submitMessage);
window.addEventListener("popstate", initializeSafely);
// 快速訊息功能
const quickReplyBar = document.createElement("div");
quickReplyBar.className = "quick-reply-bar";
quickReplyBar.style.display = "flex";
quickReplyBar.style.flexWrap = "wrap";
quickReplyBar.style.gap = "8px";
quickReplyBar.style.marginBottom = "12px";

const quickReplies = [
  "請問商品還在嗎？",
  "價格可以討論嗎？",
  "方便約面交嗎？",
  "商品目前還在喔！",
  "可以約學校面交。",
  "好的，謝謝你！"
];

quickReplies.forEach((phrase) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chip";
  button.textContent = phrase;

  button.addEventListener("click", () => {
    $("messageInput").value = phrase;
    $("messageInput").focus();
  });

  quickReplyBar.appendChild(button);
});

$("messageInput").before(quickReplyBar);

initializeSafely();
window.setInterval(async () => {
  if (document.hidden || !currentConversationId || polling) return;
  polling = true;
  try {
    await refreshMessages();
  } finally {
    polling = false;
  }
}, 3000);
