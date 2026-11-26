"""Read OOXML without executing embedded content or fetching external relationships."""
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import sys
import struct
import resource
import xml.etree.ElementTree as ET
from zipfile import ZipFile

os.umask(0o077)
NS = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main",
      "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
      "s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}

def image_pixels(data):
    width = height = 0
    if data[:8] == b'\x89PNG\r\n\x1a\n' and len(data) >= 24 and data[12:16] == b'IHDR':
        width, height = struct.unpack('>II', data[16:24])
    elif data[:2] == b'\xff\xd8':
        offset = 2
        while offset + 9 < min(len(data), 1024 * 1024):
            if data[offset] != 255: break
            offset += 1
            while data[offset] == 255: offset += 1
            marker = data[offset]; offset += 1
            if marker in (217, 218): break
            if marker == 1 or 208 <= marker <= 215: continue
            length = int.from_bytes(data[offset:offset+2], 'big')
            if length < 2 or offset + length > len(data): break
            if marker in (192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207):
                height, width = struct.unpack('>HH', data[offset+3:offset+7]); break
            offset += length
    if not width or not height or width > 20_000 or height > 20_000 or width * height > 20_000_000:
        raise ValueError('image_pixel_limit')
    return width * height

def extract(source, destination, unit_limit=100, pixel_limit=196_000_000):
    unit_limit, pixel_limit = min(100, int(unit_limit)), int(pixel_limit)
    if unit_limit < 1 or pixel_limit < 1: raise ValueError('preparation_budget_exhausted')
    resource.setrlimit(resource.RLIMIT_FSIZE, (200 * 1024 * 1024,) * 2)
    if sys.platform == 'linux':
        resource.setrlimit(resource.RLIMIT_DATA, (1024 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_AS, (1024 * 1024 * 1024,) * 2)
    pixel_count = 0
    output = Path(destination)
    warnings = ["visual_review_required", "office_images_are_embedded_media_not_rendered_pages"]
    units = []
    with ZipFile(source) as archive:
        infos = archive.infolist()
        if len(infos) > 4000 or sum(i.file_size for i in infos) > 200 * 1024 * 1024:
            raise ValueError("archive_limit")
        if len({i.filename for i in infos}) != len(infos):
            raise ValueError("duplicate_archive_entry")
        expanded = 0
        def read_entry(name, limit):
            nonlocal expanded
            if archive.getinfo(name).file_size > limit:
                raise ValueError("entry_limit")
            data = bytearray()
            with archive.open(name) as stream:
                while True:
                    chunk = stream.read(min(64 * 1024, limit - len(data) + 1))
                    if not chunk: break
                    expanded += len(chunk)
                    if len(data) + len(chunk) > limit or expanded > 200 * 1024 * 1024:
                        raise ValueError("archive_limit")
                    data.extend(chunk)
            return bytes(data)
        def xml(name):
            data = read_entry(name, 8 * 1024 * 1024)
            probe = data.replace(b"\0", b"")  # Also reject declarations in UTF-16/32 XML.
            if b"<!DOCTYPE" in probe or b"<!ENTITY" in probe:
                raise ValueError("xml_entity_rejected")
            return ET.fromstring(data)
        def target(base, rel):
            name = posixpath.normpath(rel[1:] if rel.startswith("/") else posixpath.join(posixpath.dirname(base), rel))
            if name.startswith(("/", "../")) or name == ".." or "\\" in name or ":" in name:
                raise ValueError("unsafe_relationship")
            return name
        def relations(base):
            name = str(PurePosixPath(base).parent / "_rels" / (PurePosixPath(base).name + ".rels"))
            if name not in archive.namelist():
                return []
            return list(xml(name))
        def text(root):
            paragraphs = []
            for para in root.iter():
                if para.tag not in ("{" + NS["a"] + "}p", "{" + NS["w"] + "}p"):
                    continue
                parts = []
                for node in para.iter():
                    local = node.tag.rsplit("}", 1)[-1]
                    if local == "t": parts.append(node.text or "")
                    elif local == "tab": parts.append("\t")
                    elif local in ("br", "cr"): parts.append("\n")
                paragraphs.append("".join(parts))
            return "\n".join(paragraphs)
        def media(base):
            nonlocal pixel_count
            images = []
            for rel in relations(base):
                if rel.get("TargetMode") == "External":
                    warnings.append("external_relationship_not_fetched")
                    continue
                if not (rel.get("Type") or "").endswith("/image"):
                    continue
                name = target(base, rel.get("Target", ""))
                suffix = PurePosixPath(name).suffix.lower()
                if suffix not in (".png", ".jpg", ".jpeg"):
                    warnings.append("unsupported_embedded_image_format")
                    continue
                info = archive.getinfo(name)
                if info.file_size > 20 * 1024 * 1024: raise ValueError("image_limit")
                # Archive paths never become filesystem paths.
                local = "image-" + str(archive.namelist().index(name)) + suffix
                data = read_entry(name, 20 * 1024 * 1024)
                pixel_count += image_pixels(data)
                if pixel_count > pixel_limit: raise ValueError('image_pixel_limit')
                (output / local).write_bytes(data)
                images.append(local)
            return images
        if "ppt/presentation.xml" in archive.namelist():
            base = "ppt/presentation.xml"
            mapping = {r.get("Id"): target(base, r.get("Target", "")) for r in relations(base) if r.get("TargetMode") != "External"}
            slide_ids = xml(base).findall("p:sldIdLst/p:sldId", NS)
            for number, slide_id in enumerate(slide_ids[:unit_limit], 1):
                slide = mapping[slide_id.get("{" + NS["r"] + "}id")]
                notes = []
                for rel in relations(slide):
                    if rel.get("TargetMode") != "External" and (rel.get("Type") or "").endswith("/notesSlide"):
                        notes.append(text(xml(target(slide, rel.get("Target", "")))))
                units.append({"label": "Slide " + str(number), "text": text(xml(slide)), "notes": "\n".join(notes), "images": media(slide)})
                if sum(len(u['text']) + len(u['notes']) for u in units) > 2_000_000:
                    raise ValueError('text_limit')
            complete = len(slide_ids) <= unit_limit
            if not complete: warnings.append(f"slide_limit_{unit_limit}")
        elif "word/document.xml" in archive.namelist():
            units.append({"label": "Document", "text": text(xml("word/document.xml")), "notes": "", "images": media("word/document.xml")})
            complete = True
        elif "xl/workbook.xml" in archive.namelist():
            base = "xl/workbook.xml"
            mapping = {r.get("Id"): target(base, r.get("Target", "")) for r in relations(base) if r.get("TargetMode") != "External"}
            shared = []
            if "xl/sharedStrings.xml" in archive.namelist():
                shared = ["".join(n.text or "" for n in node.findall(".//s:t", NS)) for node in xml("xl/sharedStrings.xml").findall("s:si", NS)]
            sheets = xml(base).findall("s:sheets/s:sheet", NS)
            total_text = 0
            for sheet in sheets[:unit_limit]:
                rows = []
                path = mapping[sheet.get("{" + NS["r"] + "}id")]
                root = xml(path)
                if root.tag != "{" + NS["s"] + "}worksheet":
                    warnings.append("unsupported_sheet_type")
                    continue
                for cell in root.findall("s:sheetData/s:row/s:c", NS):
                    kind = cell.get("t", "n")
                    value = cell.findtext("s:v", "", NS)
                    if kind == "s":
                        index = int(value)
                        if index < 0 or index >= len(shared): raise ValueError("invalid_shared_string")
                        value = shared[index]
                    elif kind == "inlineStr": value = "".join(n.text or "" for n in cell.findall("s:is//s:t", NS))
                    formula = cell.find("s:f", NS)
                    if formula is not None and formula.get("t") == "shared":
                        warnings.append("spreadsheet_shared_formulas_not_expanded")
                    line = json.dumps({"cell": cell.get("r"), "type": kind, "value": value,
                        "formula": formula.text if formula is not None else None,
                        "formulaAttributes": formula.attrib if formula is not None else {}, "style": cell.get("s")}, ensure_ascii=False)
                    total_text += len(line) + 1
                    if total_text > 2_000_000: raise ValueError("text_limit")
                    rows.append(line)
                units.append({"label": "Sheet: " + sheet.get("name", "") + " [" + sheet.get("state", "visible") + "]", "text": "\n".join(rows), "notes": "", "images": []})
            warnings.extend(["spreadsheet_formulas_not_evaluated", "spreadsheet_cached_values_may_be_stale", "spreadsheet_layout_charts_and_styles_not_rendered"])
            complete = len(sheets) <= unit_limit and "unsupported_sheet_type" not in warnings
            if not complete: warnings.append("sheet_coverage_incomplete")
        else:
            raise ValueError("unsupported_office_file")
    if not units: raise ValueError("empty_document")
    if sum(len(u["text"]) + len(u["notes"]) for u in units) > 2_000_000:
        raise ValueError("text_limit")
    (output / "extraction.json").write_text(json.dumps({"units": units, "warnings": sorted(set(warnings)), "complete": complete}, ensure_ascii=False, indent=2), encoding="utf-8")

if __name__ == "__main__":
    try:
        extract(*sys.argv[1:])
    except Exception:
        print("office_extraction_failed", file=sys.stderr)
        sys.exit(1)
