import { describe, expect, it } from "vitest";
import { requireExactlyOne } from "../../src/fileSelection";

describe("requireExactlyOne", () => {
  it("returns the only item", () => {
    expect(requireExactlyOne(["answer.py"], "Python 文件")).toBe("answer.py");
  });

  it("rejects missing and multiple answer files with the observed count", () => {
    expect(() => requireExactlyOne([], "Python 文件")).toThrow("当前找到 0 个");
    expect(() => requireExactlyOne(["a.py", "b.py"], "Python 文件")).toThrow("当前找到 2 个");
  });
});
