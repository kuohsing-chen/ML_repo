import io
import json
import unittest
from unittest.mock import patch

from marketplace_api import ai_client

AZURE_ENV = {
    "OPENAI_API_KEY": "test-key",
    "OPENAI_BASE_URL": "https://example.openai.azure.com/openai/v1/",
    "OPENAI_MODEL": "my-deployment",
}


def reply(content: str) -> io.BytesIO:
    return io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())


class AiClientTests(unittest.TestCase):
    def send(self, env: dict[str, str]) -> tuple[object, dict[str, object]]:
        with (
            patch.dict("os.environ", env, clear=True),
            patch.object(ai_client, "urlopen", return_value=reply('{"ok": true}')) as urlopen,
        ):
            result = ai_client.chat_json("請輸出 JSON", "hi", timeout=5)
        self.assertEqual(result, {"ok": True})
        request = urlopen.call_args.args[0]
        return request, json.loads(request.data)

    def test_uses_configured_endpoint_and_deployment(self) -> None:
        request, payload = self.send(AZURE_ENV)
        self.assertEqual(
            request.full_url,
            "https://example.openai.azure.com/openai/v1/chat/completions",
        )
        self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
        self.assertEqual(payload["model"], "my-deployment")
        self.assertNotIn("temperature", payload)
        self.assertNotIn("reasoning_effort", payload)

    def test_reasoning_effort_is_sent_only_when_set(self) -> None:
        _, payload = self.send({**AZURE_ENV, "OPENAI_REASONING_EFFORT": "low"})
        self.assertEqual(payload["reasoning_effort"], "low")

    def test_rejects_non_object_reply(self) -> None:
        for content in ("[1]", "not json"):
            with (
                patch.dict("os.environ", AZURE_ENV, clear=True),
                patch.object(ai_client, "urlopen", return_value=reply(content)),
                self.assertRaises(ValueError),
            ):
                ai_client.chat_json("請輸出 JSON", "hi", timeout=5)


if __name__ == "__main__":
    unittest.main()
