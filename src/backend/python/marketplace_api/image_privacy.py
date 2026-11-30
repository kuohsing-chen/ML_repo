"""公開圖片前移除拍攝資訊（EXIF、GPS、XMP、註解等）。

做法是重新編碼圖片，只保留畫面、色彩描述檔、透明度與動畫時間。
手機照片靠 EXIF 記錄方向，所以移除前要先把畫面轉正。
"""

import io

from PIL import Image, ImageOps

# 寬 × 高 × 影格數的上限，避免很小的檔案解開後耗盡記憶體。
MAX_TOTAL_PIXELS = 60_000_000
_ORIENTATION_TAG = 0x0112


class InvalidImageError(ValueError):
    """圖片損壞、格式不支援或尺寸過大。"""


def strip_metadata(data: bytes) -> bytes:
    """回傳同格式、不含拍攝資訊的圖片內容。"""
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "GIF", "WEBP")) as source:
            # MPO 是手機的多畫面 JPEG，只保留主畫面。
            is_jpeg = source.format in ("JPEG", "MPO")
            frames = 1 if is_jpeg else getattr(source, "n_frames", 1)
            if source.width * source.height * frames > MAX_TOTAL_PIXELS:
                raise InvalidImageError("圖片尺寸太大，請縮小後再上傳。")
            if frames > 1:
                return _save_animation(source, frames, data)
            return _save_still(source, "JPEG" if is_jpeg else source.format, data)
    except InvalidImageError:
        raise
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise InvalidImageError("無法讀取這張圖片，請換一張。") from error


def _picture_only(image: Image.Image) -> dict[str, object]:
    """清掉附加資訊，只留下顯示畫面需要的透明度。"""
    return {key: value for key, value in image.info.items() if key == "transparency"}


def _encoding_options(image_format: str, icc_profile: bytes | None, data: bytes) -> dict[str, object]:
    options: dict[str, object] = {}
    if icc_profile:
        options["icc_profile"] = icc_profile
    if image_format == "WEBP":
        if b"VP8L" in data:
            options["lossless"] = True
        else:
            options["quality"] = 90
    elif image_format == "GIF":
        options["comment"] = b""
    return options


def _save_still(source: Image.Image, image_format: str, data: bytes) -> bytes:
    source.load()
    icc_profile = source.info.get("icc_profile")
    image = source
    if source.getexif().get(_ORIENTATION_TAG, 1) != 1:
        image = ImageOps.exif_transpose(source)
    image.info = _picture_only(image)

    options = _encoding_options(image_format, icc_profile, data)
    if image_format == "JPEG":
        # 沒有旋轉時沿用原本的壓縮設定，畫質損失最小。
        options["quality"] = "keep" if image is source and source.format == "JPEG" else 92
    output = io.BytesIO()
    image.save(output, format=image_format, **options)
    return output.getvalue()


def _save_animation(source: Image.Image, frames: int, data: bytes) -> bytes:
    image_format = str(source.format)
    icc_profile = source.info.get("icc_profile")
    loop = source.info.get("loop")
    pictures: list[Image.Image] = []
    durations: list[float] = []
    for index in range(frames):
        source.seek(index)
        source.load()
        durations.append(source.info.get("duration", 100))
        picture = source.copy()
        picture.info = _picture_only(picture)
        pictures.append(picture)

    options = _encoding_options(image_format, icc_profile, data)
    if loop is not None:
        options["loop"] = loop
    if image_format == "GIF":
        options["disposal"] = 2
    output = io.BytesIO()
    pictures[0].save(
        output,
        format=image_format,
        save_all=True,
        append_images=pictures[1:],
        duration=durations,
        **options,
    )
    return output.getvalue()
