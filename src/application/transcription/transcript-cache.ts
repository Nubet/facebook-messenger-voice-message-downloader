import type {Transcript} from '../../domain/transcription/transcription'

/** Tab memory only. Exact source URLs avoid confusing equally long messages. */
export class TranscriptCache {
  private entries = new Map<string, Transcript>()
  constructor(private readonly capacity = 20) {}

  get(source: string) {
    const result = this.entries.get(source)
    if (result) {
      this.entries.delete(source)
      this.entries.set(source, result)
    }
    return result
  }

  set(source: string, result: Transcript) {
    this.entries.delete(source)
    this.entries.set(source, result)
    while (this.entries.size > this.capacity)
      this.entries.delete(this.entries.keys().next().value!)
  }

  clear() {
    this.entries.clear()
  }
}
