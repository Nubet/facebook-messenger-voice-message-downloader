export type ModelTask =
  | {status: 'idle'}
  | {status: 'downloading'; id: string; received: number; total: number; fileIndex: number; fileCount: number}
  | {status: 'error'; message: string}
