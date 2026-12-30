export type ModelTask =
  | {status: 'idle'}
  | {status: 'downloading'; id: string; received: number; total: number}
  | {status: 'error'; message: string}
