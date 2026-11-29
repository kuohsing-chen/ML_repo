"""Azure OpenAI（或其他 OpenAI 相容服務）的共用呼叫層。

環境變數：
- OPENAI_API_KEY：必填，沒有時所有 AI 功能退回規則式流程。
- OPENAI_BASE_URL：Azure 使用 https://<資源名稱>.openai.azure.com/openai/v1。
- OPENAI_MODEL：模型名稱；Azure 要填「部署名稱」。
- OPENAI_REASONING_EFFORT：選填，推理型模型可設 low 以縮短回應時間。
"""

import json
import logging
import os
from urllib.error import HTTPError
from urllib.request import Request, urlopen

DEFAULT_BASE_URL = "https://api.openai.com/v1"
DEFAULT_MODEL = "gpt-5-mini"

logger = logging.getLogger(__name__)


def ai_available() -> bool:
    return bool(os.getenv("OPENAI_API_KEY"))


def chat_json(system_prompt: str, content: object, *, timeout: float) -> dict[str, object]:
    """送出一次對話請求，並把回覆解析成 JSON 物件。

    失敗時拋出 OSError（連線、逾時、HTTP 錯誤）或 ValueError（回覆格式不符）。
    """
    api_key = os.environ["OPENAI_API_KEY"]
    base_url = (os.getenv("OPENAI_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
    # 不送 temperature：推理型模型只接受預設值。
    payload: dict[str, object] = {
        "model": os.getenv("OPENAI_MODEL") or DEFAULT_MODEL,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": content},
        ],
    }
    effort = os.getenv("OPENAI_REASONING_EFFORT")
    if effort:
        payload["reasoning_effort"] = effort
    request = Request(
        f"{base_url}/chat/completions",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read())
    except HTTPError as error:
        # 記下服務回傳的原因（例如部署名稱錯誤、額度不足），方便排查。
        detail = error.read(500).decode("utf-8", "replace") if error.fp else ""
        logger.error("AI request failed: HTTP %s %s", error.code, detail)
        raise

    choices = result.get("choices") if isinstance(result, dict) else None
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise ValueError("Invalid AI response")
    message = choices[0].get("message")
    if not isinstance(message, dict) or not isinstance(message.get("content"), str):
        raise ValueError("Invalid AI response")
    parsed = json.loads(message["content"])
    if not isinstance(parsed, dict):
        raise ValueError("Invalid AI response")
    return parsed
