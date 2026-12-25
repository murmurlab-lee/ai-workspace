#!/usr/bin/env python3
"""Thin Team Worker entry point around the original PDF-to-HTML skill."""

import argparse
import base64
import html
import json
import mimetypes
import re
import shutil
from pathlib import Path

from build_preview import build_preview
from build_site import build_site, build_slide_data
from extract_pdf import extract_pdf
from generate_config import generate_config
from html_safe import html_safe_json

TEMPLATES = {
    "cover", "text-center", "split", "image-full", "image-grid",
    "image-draw", "dark-text-image", "about",
}


def read_json(path):
    with Path(path).open("r", encoding="utf-8") as handle:
        return json.load(handle)


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)


def safe_name(value):
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(value)).strip().lstrip(".")
    return cleaned[:80] or "设计汇报"


def fresh_dir(path):
    path = Path(path)
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)
    return path


def apply_strategy(config, strategy):
    for page in config["pages"]:
        if page["page"] == 1:
            continue
        images = page.get("images", [])
        if strategy == "以图文分栏为主" and images:
            page["user_template"] = "split"
        elif strategy == "以全屏图像为主" and images:
            page["user_template"] = "image-full" if len(images) == 1 else "image-grid"


def integrate_preview(preview_dir, job_id):
    """Bind the opaque-origin preview to its authenticated parent job."""
    data_path = Path(preview_dir) / "data.js"
    with data_path.open("a", encoding="utf-8") as handle:
        handle.write("window.ATELIER_PDF_JOB_ID = " + html_safe_json(job_id) + ";\n")


def prepare(job):
    work_dir = Path(job["workDir"]).resolve()
    pdf_path = Path(job["pdfPath"]).resolve()
    if not pdf_path.is_file() or pdf_path.suffix.lower() != ".pdf":
        raise ValueError("请输入有效的 PDF 文件。")
    extracted = fresh_dir(work_dir / "extracted")
    pages = extract_pdf(pdf_path, extracted)
    if not pages:
        raise ValueError("PDF 没有可处理的页面。")
    if len(pages) > 200:
        raise ValueError("单个任务最多处理 200 页 PDF。")
    config_path = extracted / "pages_config.json"
    config = generate_config(extracted, config_path)
    config["meta"] = {
        "projectName": job["project"],
        "themeColor": "#ff914d",
        "bilingual": bool(job.get("bilingual", True)),
    }
    apply_strategy(config, job.get("templateStrategy", "自动匹配 8 类模板"))
    write_json(config_path, config)
    preview_dir = fresh_dir(work_dir / "preview")
    build_preview(config_path, preview_dir, extracted)
    integrate_preview(preview_dir, job["jobId"])
    result = {
        "pageCount": len(pages),
        "ambiguousCount": sum(1 for page in config["pages"] if page.get("confidence", 100) < 80),
        "imageCount": sum(len(page.get("images", [])) for page in pages),
        "config": config,
    }
    write_json(work_dir / "prepare-result.json", result)
    print(json.dumps({"pages": result["pageCount"], "images": result["imageCount"]}, ensure_ascii=False))


def data_uri(path):
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return "data:%s;base64,%s" % (mime, base64.b64encode(path.read_bytes()).decode("ascii"))


def inline_images(value, dist_dir, counter):
    if isinstance(value, dict):
        return {key: inline_images(item, dist_dir, counter) for key, item in value.items()}
    if isinstance(value, list):
        return [inline_images(item, dist_dir, counter) for item in value]
    if isinstance(value, str) and value.startswith("images/"):
        candidate = (dist_dir / value).resolve()
        if dist_dir.resolve() not in candidate.parents or not candidate.is_file():
            raise ValueError("页面引用了不存在的图片：%s" % value)
        counter[0] += 1
        return data_uri(candidate)
    return value


def package_single_html(config, dist_dir, output_path):
    dist_dir = Path(dist_dir).resolve()
    bilingual = config.get("meta", {}).get("bilingual", True)
    slides = [
        build_slide_data(page, page.get("user_template", page.get("ai_template", "text-center")), bilingual=bilingual)
        for page in config["pages"]
    ]
    counter = [0]
    slides = inline_images(slides, dist_dir, counter)
    meta = config.get("meta", {})
    payload = (
        "window.SLIDES_DATA = " + html_safe_json(slides) + ";\n"
        + "window.SLIDES_META = " + html_safe_json({
            "projectName": meta.get("projectName", "Presentation"),
            "themeColor": meta.get("themeColor", "#ff914d"),
        }) + ";"
    )
    source = (dist_dir / "index.html").read_text(encoding="utf-8")
    script = re.sub(r"</script", r"<\\/script", (dist_dir / "index.js").read_text(encoding="utf-8"), flags=re.IGNORECASE)
    style = (dist_dir / "index.css").read_text(encoding="utf-8")
    # Keep the downloaded HTML genuinely offline-capable; local font fallbacks remain in the CSS.
    style = re.sub(r"@import\s*(?:url\()?\s*(['\"])https?://.*?\1\)?;", "", style, flags=re.IGNORECASE)
    source = source.replace('<script src="./data.js"></script>', "<script>%s</script>" % payload)
    source = source.replace('<script type="module" crossorigin src="./index.js"></script>', '<script type="module">%s</script>' % script)
    source = source.replace('<link rel="stylesheet" href="./index.css">', "<style>%s</style>" % style)
    source = source.replace("<title>Presentation</title>", "<title>%s</title>" % html.escape(meta.get("projectName", "Presentation")))
    if 'src="./data.js"' in source or 'src="./index.js"' in source or 'href="./index.css"' in source:
        raise RuntimeError("自包含 HTML 打包失败：仍存在本地资源外链。")
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(source, encoding="utf-8")
    return counter[0]


def build(job):
    work_dir = Path(job["workDir"]).resolve()
    config_path = work_dir / "confirmed-config.json"
    config = read_json(config_path)
    if not config.get("confirmed") or not isinstance(config.get("pages"), list) or not config["pages"]:
        raise ValueError("缺少已确认的页面配置。")
    for index, page in enumerate(config["pages"], start=1):
        if page.get("page") != index or page.get("user_template") not in TEMPLATES:
            raise ValueError("确认配置中的页码或模板无效。")
    config["meta"] = {
        **config.get("meta", {}),
        "projectName": job["project"],
        "bilingual": bool(job.get("bilingual", True)),
    }
    write_json(config_path, config)
    extracted = work_dir / "extracted"
    dist_dir = fresh_dir(work_dir / "dist")
    build_site(config_path, dist_dir, extracted)
    output = work_dir / "deliverables" / (safe_name(job["project"]) + "_交互汇报.html")
    embedded = package_single_html(config, dist_dir, output)
    result = {
        "fileName": output.name,
        "size": output.stat().st_size,
        "pageCount": len(config["pages"]),
        "embeddedImageReferences": embedded,
    }
    write_json(work_dir / "build-result.json", result)
    print(json.dumps(result, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["doctor", "prepare", "build"])
    parser.add_argument("--job")
    args = parser.parse_args()
    if args.command == "doctor":
        import fitz
        from PIL import Image
        _ = Image
        print(json.dumps({"pymupdf": fitz.VersionBind, "ok": True}))
        return
    if not args.job:
        parser.error("--job is required")
    job = read_json(args.job)
    if args.command == "prepare":
        prepare(job)
    else:
        build(job)


if __name__ == "__main__":
    main()
