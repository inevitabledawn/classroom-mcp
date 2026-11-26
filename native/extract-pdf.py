"""Linux PDF extraction using distribution-maintained Poppler tools."""
import json
import os
import re
import resource
import subprocess
import sys
from pathlib import Path


def extract(source, directory, unit_limit=100, pixel_limit=196_000_000):
    unit_limit, pixel_limit = int(unit_limit), int(pixel_limit)
    source = Path(source).resolve(strict=True)
    directory = Path(directory).resolve(strict=True)
    resource.setrlimit(resource.RLIMIT_FSIZE, (64 * 1024 * 1024,) * 2)
    resource.setrlimit(resource.RLIMIT_AS, (1024 * 1024 * 1024,) * 2)
    env = {**os.environ, "LC_ALL": "C"}
    info = subprocess.run(["/usr/bin/pdfinfo", str(source)], check=True,
                          capture_output=True, timeout=15, env=env).stdout.decode()
    match = re.search(r"^Pages:\s+(\d+)$", info, re.MULTILINE)
    if not match or int(match[1]) < 1 or re.search(r"^Encrypted:\s+yes", info, re.MULTILINE):
        raise ValueError("pdf_unreadable")
    pages = int(match[1])
    count = min(pages, 100, unit_limit, pixel_limit // 1_960_000)
    if count < 1:
        raise ValueError('preparation_budget_exhausted')
    warnings = ["visual_review_required"]
    if pages > count:
        warnings.append(f"page_limit_{count}")
    units = []
    total_text = 0
    for number in range(1, count + 1):
        text_path = directory / f"page-{number}.txt"
        subprocess.run(["/usr/bin/pdftotext", "-f", str(number), "-l", str(number),
                        "-enc", "UTF-8", str(source), str(text_path)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
        if text_path.stat().st_size > 8 * 1024 * 1024:
            raise ValueError("text_limit")
        text = text_path.read_text(encoding="utf-8")
        text_path.unlink()
        total_text += len(text)
        if total_text > 2_000_000:
            raise ValueError("text_limit")
        prefix = directory / f"page-{number}"
        subprocess.run(["/usr/bin/pdftoppm", "-f", str(number), "-l", str(number),
                        "-singlefile", "-scale-to", "1400", "-png", str(source), str(prefix)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        if not text.strip():
            warnings.append(f"image_only_page_{number}")
        units.append({"label": f"Page {number}", "text": text, "notes": "",
                      "images": [f"page-{number}.png"]})
    result = {"units": units, "warnings": warnings, "complete": pages <= count}
    temp = directory / "extraction.json.tmp"
    temp.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    temp.replace(directory / "extraction.json")


if __name__ == "__main__":
    try:
        if len(sys.argv) not in (3, 5):
            raise ValueError("invalid_arguments")
        extract(*sys.argv[1:])
    except Exception:
        sys.exit("pdf_extraction_failed")
