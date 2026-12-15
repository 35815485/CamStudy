#!/usr/bin/env python3
"""生成 25 个单词的 edge-tts 测试 mp3，用来试听发音质量。

用法（先装依赖，再运行）：
    pip install edge-tts
    python scripts/tts-sample.py
    python scripts/tts-sample.py --voice en-US-AriaNeural
    python scripts/tts-sample.py --voice en-GB-RyanNeural --out tts-sample-male

输出目录默认 tts-sample/，里面是 25 个 mp3，再加一个 index.html 方便连续试听。
脚本只调用微软 Edge 的在线语音服务，不是真人的录音；需要联网。
"""
from __future__ import annotations

import argparse
import asyncio
import html
import sys
from pathlib import Path

# 每个学科挑几个词，覆盖单词、多词短语、化学/生物长词
WORDS = [
    "gradient",
    "vector",
    "probability",
    "function",
    "factorise",
    "simultaneous equation",
    "speed",
    "velocity",
    "acceleration",
    "terminal velocity",
    "diffusion",
    "osmosis",
    "enzyme",
    "chloroplast",
    "respiration",
    "mole",
    "covalent bond",
    "electrolysis",
    "logarithm",
    "composite function",
    "population pyramid",
    "choropleth map",
    "validity",
    "informed consent",
    "summary",
]

DEFAULT_VOICE = "en-GB-SoniaNeural"


def safe_name(word: str) -> str:
    return word.lower().replace(" ", "_")


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", default=DEFAULT_VOICE, help="edge-tts 音色名")
    parser.add_argument("--out", default="tts-sample", help="输出目录")
    args = parser.parse_args()

    try:
        import edge_tts
    except ImportError:
        print("缺少 edge-tts。先运行：pip install edge-tts", file=sys.stderr)
        return 1

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    failed: list[str] = []
    for i, word in enumerate(WORDS, 1):
        path = out_dir / f"{safe_name(word)}.mp3"
        try:
            await edge_tts.Communicate(word, args.voice).save(str(path))
            size = path.stat().st_size
            print(f"[{i:02d}/{len(WORDS)}] {word} -> {path.name} ({size} bytes)")
        except Exception as exc:  # 服务可能限流或临时失败
            failed.append(word)
            print(f"[{i:02d}/{len(WORDS)}] {word} 失败：{exc}", file=sys.stderr)

    rows = []
    for word in WORDS:
        name = f"{safe_name(word)}.mp3"
        if (out_dir / name).exists():
            rows.append(
                f'<tr><td>{html.escape(word)}</td>'
                f'<td><audio controls src="{name}"></audio></td></tr>'
            )
    page = (
        "<!doctype html><meta charset='utf-8'><title>edge-tts 试听</title>"
        f"<h3>音色：{html.escape(args.voice)}（{len(WORDS)} 个词）</h3>"
        "<table>" + "".join(rows) + "</table>"
    )
    (out_dir / "index.html").write_text(page, encoding="utf-8")

    ok = len(WORDS) - len(failed)
    print(f"完成：{ok}/{len(WORDS)} 个 mp3，输出在 {out_dir}/")
    print(f"试听页：{out_dir}/index.html")
    if failed:
        print("失败词：" + ", ".join(failed))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
