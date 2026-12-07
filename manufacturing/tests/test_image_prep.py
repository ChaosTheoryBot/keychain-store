from PIL import Image

from keychain_image_prep import prepare_manufacturable_artwork


def test_quantize_respects_max_colors():
    img = Image.new("RGB", (64, 64))
    px = img.load()
    assert px is not None
    # Many colors
    for y in range(64):
        for x in range(64):
            px[x, y] = ((x * 3) % 256, (y * 5) % 256, (x + y) % 256)

    result = prepare_manufacturable_artwork(img, max_colors=4)
    assert result.max_colors == 4
    assert len(result.colors) <= 4
    assert result.background_removed is True


def test_filament_mapping():
    img = Image.new("RGB", (32, 32), (200, 20, 20))
    filaments = ["#F5F5F0", "#1A1A1A", "#B91C1C", "#1D4ED8"]
    result = prepare_manufacturable_artwork(
        img, max_colors=2, filament_hexes=filaments
    )
    assert any(c.upper() == "#B91C1C" for c in result.colors)
