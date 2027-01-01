/**
 * 可取消长任务的公共约定：
 * - 调用方在关键节点调用 throwIfAborted，抛出的错误会中止当前 IndexedDB 事务（Dexie 收到 reject 会整体回滚）。
 * - 因此“取消导入”的语义是「不写入任何数据」，而不是写入一半。
 */
export class OperationCancelledError extends Error {
  constructor(message = '操作已取消') {
    super(message);
    this.name = 'OperationCancelledError';
  }
}

export function throwIfAborted(signal?: AbortSignal | null): void {
  if (signal?.aborted) throw new OperationCancelledError();
}

export function isOperationCancelled(error: unknown): boolean {
  if (error instanceof OperationCancelledError) return true;
  return error instanceof Error && error.name === 'OperationCancelledError';
}
