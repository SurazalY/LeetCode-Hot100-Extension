export function requireExactlyOne<T>(items: readonly T[], description: string): T {
  if (items.length !== 1) {
    throw new Error(`工作区必须恰好包含一个 ${description}，当前找到 ${items.length} 个。`);
  }
  const item = items[0];
  if (item === undefined) {
    throw new Error(`未找到${description}。`);
  }
  return item;
}
