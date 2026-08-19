import rawProblems from "./data/problems.json";
import type { Problem } from "./types";

const problems = rawProblems as Problem[];

export class ProblemRepository {
  public getAll(): Problem[] {
    return problems;
  }

  public getSummaries(): Array<Pick<Problem, "order" | "leetcodeId" | "slug" | "title" | "titleEn" | "difficulty" | "category">> {
    return problems.map(({ order, leetcodeId, slug, title, titleEn, difficulty, category }) => ({
      order,
      leetcodeId,
      slug,
      title,
      titleEn,
      difficulty,
      category,
    }));
  }

  public getByOrder(order: number): Problem {
    const problem = problems.find((candidate) => candidate.order === order);
    if (!problem) {
      throw new Error(`未找到第 ${order} 道题。`);
    }
    return problem;
  }
}
