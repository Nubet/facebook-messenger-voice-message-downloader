/** Serializes model changes across independently owned runtime hosts. */
export interface ModelLock {
  run<T>(id: string, operation: () => Promise<T>, signal?: AbortSignal): Promise<T>
}
