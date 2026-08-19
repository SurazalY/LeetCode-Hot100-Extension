from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
PLAIN_IO_DIR = Path("C:/Users/Yak/Desktop/File/LeetCode/ACM-PlainIO")
if not PLAIN_IO_DIR.exists():
    PLAIN_IO_DIR = Path("/mnt/c/Users/Yak/Desktop/File/LeetCode/ACM-PlainIO")


def main() -> None:
    problems = json.loads(
        (PROJECT_ROOT / "src/data/problems.json").read_text(encoding="utf-8")
    )
    files = {
        int(path.name[:3]): path
        for path in PLAIN_IO_DIR.glob("[0-9][0-9][0-9]*.py")
    }
    verified = 0
    for problem in problems:
        order = problem["order"]
        reference = files.get(order)
        if reference is None:
            raise AssertionError(f"找不到第 {order:03d} 题参考程序")
        for case in problem["testCases"]:
            result = subprocess.run(
                [sys.executable, str(reference)],
                input=case["input"],
                text=True,
                capture_output=True,
                timeout=8,
            )
            if result.returncode != 0:
                raise AssertionError(
                    f"{case['id']} 参考程序退出码 {result.returncode}: {result.stderr}"
                )
            if result.stdout != case["expectedOutput"]:
                raise AssertionError(
                    f"{case['id']} 输出不一致\n"
                    f"expected={case['expectedOutput']!r}\nactual={result.stdout!r}"
                )
            verified += 1
    if verified != 500:
        raise AssertionError(f"验证数量异常：{verified}")
    print("参考执行校验通过：100 道题，500/500 组输出一致。")


if __name__ == "__main__":
    main()
