import unittest
from unittest.mock import patch

from marketplace_api import ai_limit


class AiLimitTests(unittest.TestCase):
    def setUp(self) -> None:
        ai_limit.reset()
        self.addCleanup(ai_limit.reset)

    def test_limits_each_user_within_a_rolling_minute(self) -> None:
        with (
            patch.dict("os.environ", {"AI_RATE_LIMIT_PER_MINUTE": "2"}),
            patch.object(ai_limit.time, "monotonic") as clock,
        ):
            clock.return_value = 100.0
            self.assertEqual(ai_limit.acquire(1), 0)
            clock.return_value = 130.0
            self.assertEqual(ai_limit.acquire(1), 0)
            self.assertEqual(ai_limit.acquire(1), 30)
            self.assertEqual(ai_limit.acquire(2), 0)
            clock.return_value = 160.0
            self.assertEqual(ai_limit.acquire(1), 0)

    def test_invalid_setting_uses_default_and_zero_blocks(self) -> None:
        with patch.dict("os.environ", {"AI_RATE_LIMIT_PER_MINUTE": "abc"}):
            self.assertEqual(ai_limit.per_minute_limit(), ai_limit.DEFAULT_PER_MINUTE)
        with patch.dict("os.environ", {"AI_RATE_LIMIT_PER_MINUTE": "0"}):
            self.assertEqual(ai_limit.acquire(1), 60)


if __name__ == "__main__":
    unittest.main()
