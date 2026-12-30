import {describe, expect, it, vi} from 'vitest'
import {ModelManager} from './model-manager'
import {LANGUAGE_MODEL, SPEECH_MODEL, modelForLanguage} from '../../domain/models/catalog'
import type {ModelRepository} from '../../domain/models/model-repository'
import type {ModelTask} from '../../domain/models/model-task'

describe('required model installation', () => {
  it('keeps speech detection while a downloaded language still depends on it', async () => {
    let languagesInstalled = true
    const repository: ModelRepository = {
      list: async () => languagesInstalled
        ? [{id: modelForLanguage('pl')!.id, revision: 'test', bytes: 1}] : [],
      read: vi.fn(), install: vi.fn(), remove: vi.fn(),
    }
    const manager = new ModelManager(repository, {run: async (_id, work) => work()}, vi.fn(), async () => {})
    await expect(manager.remove(SPEECH_MODEL.id)).rejects.toThrow('Remove downloaded languages')
    expect(repository.remove).not.toHaveBeenCalled()
    languagesInstalled = false
    await manager.remove(SPEECH_MODEL.id)
    expect(repository.remove).toHaveBeenCalledWith(SPEECH_MODEL.id)
  })
  it('downloads only missing requested files with monotonic combined progress', async () => {
    const language = modelForLanguage('pl')!
    const tasks: ModelTask[] = []
    const repository: ModelRepository = {
      list: async () => [{id: LANGUAGE_MODEL.id, revision: 'test', bytes: LANGUAGE_MODEL.bytes}],
      read: vi.fn(), remove: vi.fn(),
      install: vi.fn(async (model, _signal, progress) => {
        progress(Math.floor(model.bytes / 2))
        progress(model.bytes)
      }),
    }
    const manager = new ModelManager(repository, {run: async (_id, work) => work()},
      (task) => tasks.push(task), async () => {})
    await manager.install([LANGUAGE_MODEL.id, language.id, SPEECH_MODEL.id, language.id])
    expect(vi.mocked(repository.install).mock.calls.map(([model]) => model.id))
      .toEqual([language.id, SPEECH_MODEL.id])
    const progress = tasks.filter((task) => task.status === 'downloading')
    expect(progress.every((task) => task.total === language.bytes + SPEECH_MODEL.bytes)).toBe(true)
    expect(progress.map((task) => task.received)).toEqual(
      [...progress.map((task) => task.received)].sort((a, b) => a - b)
    )
    expect(progress.at(-1)).toMatchObject({fileIndex: 2, fileCount: 2, received: language.bytes + SPEECH_MODEL.bytes})
    expect(tasks.at(-1)).toEqual({status: 'idle'})
  })
})
