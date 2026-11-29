"""限制每位使用者呼叫 AI 的頻率，避免單一帳號耗盡額度。

計數存在單一程序的記憶體中：重新部署會歸零；若改成多個實例需換成共用儲存。

環境變數 AI_RATE_LIMIT_PER_MINUTE：每人每分鐘可呼叫次數，預設 10；設 0 可暫停 AI 呼叫。
"""

import os
import time
from collections import deque
from math import ceil
from threading import Lock

DEFAULT_PER_MINUTE = 10
WINDOW_SECONDS = 60.0

_calls: dict[int, deque[float]] = {}
_lock = Lock()


def per_minute_limit() -> int:
    try:
        return max(0, int(os.getenv("AI_RATE_LIMIT_PER_MINUTE") or DEFAULT_PER_MINUTE))
    except ValueError:
        return DEFAULT_PER_MINUTE


def acquire(user_id: int) -> int:
    """要求一次 AI 呼叫額度；允許時記錄並回傳 0，超過上限時回傳需等待的秒數。"""
    limit = per_minute_limit()
    now = time.monotonic()
    with _lock:
        calls = _calls.setdefault(user_id, deque())
        while calls and now - calls[0] >= WINDOW_SECONDS:
            calls.popleft()
        if len(calls) < limit:
            calls.append(now)
            return 0
        oldest = calls[0] if calls else now
        return max(1, ceil(WINDOW_SECONDS - (now - oldest)))


def reset() -> None:
    with _lock:
        _calls.clear()
