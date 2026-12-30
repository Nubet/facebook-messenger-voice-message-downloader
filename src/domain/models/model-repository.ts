import type {ModelDescriptor} from './catalog'

export type InstalledModel = {id: string; revision: string; bytes: number}
export interface ModelRepository {
  list(): Promise<InstalledModel[]>
  read(model: ModelDescriptor): Promise<ArrayBuffer | null>
  install(
    model: ModelDescriptor,
    signal: AbortSignal,
    progress: (received: number) => void
  ): Promise<void>
  remove(id: string): Promise<void>
}
