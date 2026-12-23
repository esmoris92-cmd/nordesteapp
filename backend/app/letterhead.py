"""Membrete de la clínica: una hoja A4 en PDF que sale de fondo en los informes impresos.

La clínica sube su plantilla membretada (por ejemplo, la que tiene en Word, guardada como PDF).
El sistema convierte la primera hoja en una imagen PNG una sola vez, al subirla, y la guarda en la
base junto al PDF original. Al imprimir un informe, el navegador pone esa imagen de fondo en
cada hoja y escribe el texto dentro de los márgenes que marcó la clínica.

La conversión usa pypdfium2 (el mismo motor de PDF de Chrome). El PNG se arma acá mismo con
zlib, sin otras librerías de imágenes.
"""

import struct
import zlib
from dataclasses import dataclass

PDF_MAX_BYTES = 5 * 1024 * 1024  # 5 MB: una hoja membretada pesa mucho menos
RENDER_DPI = 200  # nitidez de la imagen de fondo (A4 a 200 ppp = 1654 × 2339 píxeles)
A4_MM = (210.0, 297.0)
A4_TOLERANCE_MM = 3.0

# Márgenes (en milímetros): dónde puede ir el texto del informe.
MARGIN_LIMITS = {"top": (5, 150), "bottom": (5, 150), "left": (5, 60), "right": (5, 60)}
MIN_TEXT_HEIGHT_MM = 80  # tiene que quedar lugar para el texto entre arriba y abajo
DEFAULT_MARGINS = {"top": 25, "bottom": 20, "left": 20, "right": 20}
_GAP_MM = 8  # espacio entre el dibujo del membrete y el comienzo del texto


class LetterheadError(ValueError):
    """La plantilla no se puede usar (el mensaje se muestra tal cual a la persona)."""


@dataclass
class RenderedLetterhead:
    png: bytes
    margins: dict[str, int]  # márgenes sugeridos según dónde hay dibujo en la hoja


def _png(width: int, height: int, rows: list[bytes]) -> bytes:
    """Arma un PNG RGB de 8 bits a partir de sus filas (sin filtro)."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF))

    raw = b"".join(b"\x00" + row for row in rows)
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def _suggest_margins(rows: list[bytes], px_per_mm: float) -> dict[str, int]:
    """Busca dónde termina el dibujo de arriba (encabezado) y dónde empieza el de abajo (pie).

    Una fila "tiene dibujo" si algún punto no es casi blanco. El texto del informe empieza un
    poco después del encabezado y termina un poco antes del pie."""
    inked = [min(row) < 235 for row in rows]
    half = len(rows) // 2
    top_px = max((i for i in range(half) if inked[i]), default=None)
    bottom_px = min((i for i in range(half, len(rows)) if inked[i]), default=None)
    margins = dict(DEFAULT_MARGINS)
    if top_px is not None:
        margins["top"] = round((top_px + 1) / px_per_mm) + _GAP_MM
    if bottom_px is not None:
        margins["bottom"] = round((len(rows) - bottom_px) / px_per_mm) + _GAP_MM
    return clamp_margins(margins)


def clamp_margins(margins: dict[str, int]) -> dict[str, int]:
    out = {k: min(max(int(margins[k]), lo), hi) for k, (lo, hi) in MARGIN_LIMITS.items()}
    excess = out["top"] + out["bottom"] + MIN_TEXT_HEIGHT_MM - A4_MM[1]
    if excess > 0:  # el pie cede lugar antes que el encabezado
        out["bottom"] = max(MARGIN_LIMITS["bottom"][0], out["bottom"] - int(excess))
    return out


def check_margins(margins: dict[str, int]) -> None:
    """Valida los márgenes que elige la persona (mensaje en español si no sirven)."""
    names = {"top": "arriba", "bottom": "abajo", "left": "a la izquierda", "right": "a la derecha"}
    for key, (lo, hi) in MARGIN_LIMITS.items():
        if not lo <= margins[key] <= hi:
            raise LetterheadError(f"El margen {names[key]} tiene que estar entre {lo} y {hi} mm.")
    if A4_MM[1] - margins["top"] - margins["bottom"] < MIN_TEXT_HEIGHT_MM:
        raise LetterheadError(
            f"Entre el margen de arriba y el de abajo tienen que quedar al menos {MIN_TEXT_HEIGHT_MM} mm para el texto.")


def render(pdf: bytes) -> RenderedLetterhead:
    """Convierte la primera hoja del PDF en PNG y sugiere márgenes. Lanza LetterheadError."""
    if not pdf.startswith(b"%PDF-"):
        raise LetterheadError("La plantilla tiene que ser un archivo PDF.")
    import pypdfium2 as pdfium  # se importa acá: solo hace falta al subir una plantilla

    try:
        document = pdfium.PdfDocument(pdf)
    except pdfium.PdfiumError as exc:
        if "password" in str(exc).lower():
            raise LetterheadError("El PDF tiene contraseña. Guardalo sin contraseña y volvé a subirlo.") from exc
        raise LetterheadError("No se pudo abrir el PDF. Probá guardarlo de nuevo como PDF y volvé a subirlo.") from exc
    try:
        if len(document) < 1:
            raise LetterheadError("El PDF no tiene ninguna hoja.")
        page = document[0]
        width_mm, height_mm = (v * 25.4 / 72 for v in page.get_size())
        if abs(width_mm - A4_MM[0]) > A4_TOLERANCE_MM or abs(height_mm - A4_MM[1]) > A4_TOLERANCE_MM:
            raise LetterheadError(
                f"La plantilla tiene que ser una hoja A4 vertical (210 × 297 mm); esta mide "
                f"{width_mm:.0f} × {height_mm:.0f} mm. En Word: Formato de página → Tamaño A4.")
        # Fondo blanco, colores en orden RGB (rev_byteorder) y sin canal de transparencia.
        bitmap = page.render(scale=RENDER_DPI / 72, rev_byteorder=True, fill_color=(255, 255, 255, 255))
        width, height, stride = bitmap.width, bitmap.height, bitmap.stride
        channels = bitmap.n_channels
        buffer = bytes(bitmap.buffer)
    finally:
        document.close()
    if channels not in (3, 4):
        raise LetterheadError("No se pudo convertir la plantilla en imagen.")
    rows = []
    for y in range(height):
        row = buffer[y * stride: y * stride + width * channels]
        if channels == 4:  # se descarta el cuarto byte de cada punto
            row = b"".join(row[i:i + 3] for i in range(0, len(row), 4))
        rows.append(row)
    px_per_mm = RENDER_DPI / 25.4
    return RenderedLetterhead(png=_png(width, height, rows), margins=_suggest_margins(rows, px_per_mm))
