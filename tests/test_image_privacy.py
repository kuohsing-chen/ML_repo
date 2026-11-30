import io
import unittest
from unittest.mock import patch

from PIL import Image, ImageCms
from PIL.PngImagePlugin import PngInfo

from marketplace_api import image_privacy
from marketplace_api.image_privacy import InvalidImageError, strip_metadata

SECRET = b"SECRET-LOCATION"


def encode(image: Image.Image, image_format: str, **options) -> bytes:
    output = io.BytesIO()
    image.save(output, format=image_format, **options)
    return output.getvalue()


def private_exif(orientation: int = 1) -> bytes:
    exif = Image.Exif()
    exif[0x0112] = orientation
    exif[0x010F] = SECRET.decode()  # 相機廠牌
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (24.0, 58.0, 5.0)
    return exif.tobytes()


class StripMetadataTests(unittest.TestCase):
    def assert_clean(self, data: bytes) -> Image.Image:
        self.assertNotIn(SECRET, data)
        image = Image.open(io.BytesIO(data))
        image.load()
        self.assertEqual(dict(image.getexif()), {})
        for key in ("exif", "xmp", "comment", "XML:com.adobe.xmp"):
            self.assertFalse(image.info.get(key), key)
        return image

    def test_jpeg_loses_gps_comment_and_xmp(self) -> None:
        original = encode(
            Image.new("RGB", (40, 20), "red"),
            "JPEG",
            exif=private_exif(),
            comment=SECRET,
            xmp=b"<x>" + SECRET + b"</x>",
        )
        self.assertIn(SECRET, original)

        result = self.assert_clean(strip_metadata(original))

        self.assertEqual(result.format, "JPEG")
        self.assertEqual(result.size, (40, 20))

    def test_rotated_phone_photo_stays_upright(self) -> None:
        # 左半紅、右半藍；方向 6 代表顯示時要順時針轉 90 度。
        picture = Image.new("RGB", (40, 20), "red")
        picture.paste("blue", (20, 0, 40, 20))
        original = encode(picture, "JPEG", exif=private_exif(orientation=6))

        result = self.assert_clean(strip_metadata(original))

        self.assertEqual(result.size, (20, 40))
        top, bottom = result.getpixel((10, 5)), result.getpixel((10, 35))
        self.assertGreater(top[0], top[2])
        self.assertGreater(bottom[2], bottom[0])

    def test_png_loses_text_and_exif_but_keeps_transparency(self) -> None:
        text = PngInfo()
        text.add_text("Comment", SECRET.decode())
        original = encode(
            Image.new("RGBA", (10, 10), (255, 0, 0, 0)),
            "PNG",
            pnginfo=text,
            exif=private_exif(),
        )

        result = self.assert_clean(strip_metadata(original))

        self.assertEqual(result.format, "PNG")
        self.assertEqual(result.getpixel((0, 0))[3], 0)
        self.assertNotIn("Comment", result.info)

    def test_color_profile_is_kept(self) -> None:
        profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        original = encode(
            Image.new("RGB", (10, 10)), "JPEG", icc_profile=profile, exif=private_exif()
        )

        result = self.assert_clean(strip_metadata(original))

        self.assertEqual(result.info.get("icc_profile"), profile)

    def test_webp_loses_exif_and_xmp(self) -> None:
        for lossless in (False, True):
            with self.subTest(lossless=lossless):
                original = encode(
                    Image.new("RGB", (10, 10), "green"),
                    "WEBP",
                    exif=private_exif(),
                    xmp=SECRET,
                    lossless=lossless,
                )
                self.assertIn(SECRET, original)

                result = self.assert_clean(strip_metadata(original))

                self.assertEqual(result.format, "WEBP")

    def test_animations_keep_every_frame(self) -> None:
        frames = [Image.new("RGB", (10, 10), color) for color in ("red", "green", "blue")]
        for image_format, extra in (
            ("GIF", {"comment": SECRET}),
            ("WEBP", {"exif": private_exif()}),
            ("PNG", {"exif": private_exif()}),
        ):
            with self.subTest(image_format=image_format):
                original = encode(
                    frames[0],
                    image_format,
                    save_all=True,
                    append_images=frames[1:],
                    duration=120,
                    loop=0,
                    **extra,
                )
                self.assertIn(SECRET, original)

                result = self.assert_clean(strip_metadata(original))

                self.assertEqual(result.n_frames, 3)
                self.assertEqual(result.info.get("loop"), 0)
                self.assertEqual(result.info.get("duration"), 120)

    def test_data_appended_after_the_picture_is_dropped(self) -> None:
        # 部分手機的動態照片會在圖片後面接一段影片。
        original = encode(Image.new("RGB", (10, 10)), "JPEG") + b"ftypmp4" + SECRET

        self.assert_clean(strip_metadata(original))

    def test_rejects_damaged_or_unsupported_content(self) -> None:
        for data in (
            b"\x89PNG\r\n\x1a\nbroken",
            b"\xff\xd8\xff",
            encode(Image.new("RGB", (10, 10)), "BMP"),
        ):
            with self.subTest(data=data[:8]), self.assertRaises(InvalidImageError):
                strip_metadata(data)

    def test_rejects_oversized_picture(self) -> None:
        original = encode(Image.new("RGB", (20, 20)), "PNG")
        with (
            patch.object(image_privacy, "MAX_TOTAL_PIXELS", 399),
            self.assertRaisesRegex(InvalidImageError, "尺寸太大"),
        ):
            strip_metadata(original)


if __name__ == "__main__":
    unittest.main()
