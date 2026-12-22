import { z } from 'astro/zod'

const timestamp = z.number().nonnegative()

export const sermon = z.object({
  transcript: z.array(z.object({ seconds: timestamp, text: z.string() })),
  summary: z.string(),
  keyTakeaways: z.array(z.string()),
  chapters: z.array(z.object({ seconds: timestamp, title: z.string() })),
  verses: z.array(z.object({
    seconds: timestamp,
    reference: z.string(),
    translation: z.string().nullable(),
  })),
})

export function validateService(input: unknown, duration: number) {
  const result = sermon.safeParse(input)
  if (!result.success) {
    const { path } = result.error.issues[0]
    if (path[2] === 'seconds') throw new Error('Invalid or out-of-order replay timestamp')
    if (path.length > 2) throw new Error('Empty transcript, chapter or scripture entry')
    throw new Error('Incomplete Sunday service')
  }

  const service = result.data
  const nonempty = (value: string) => Boolean(value.trim())
  if (!nonempty(service.summary) || !service.keyTakeaways.length || !service.keyTakeaways.every(nonempty) ||
    !service.transcript.length || !service.chapters.length) {
    throw new Error('Incomplete Sunday service')
  }

  for (const entries of [service.transcript, service.chapters, service.verses]) {
    let previous = -1
    for (const { seconds } of entries) {
      // Multiple passages can be cited together.
      if (!Number.isInteger(seconds) || seconds >= duration ||
        seconds < previous || (seconds === previous && entries !== service.verses)) {
        throw new Error('Invalid or out-of-order replay timestamp')
      }
      previous = seconds
    }
  }
  if (service.transcript.some(cue => !nonempty(cue.text)) ||
    service.chapters.some(chapter => !nonempty(chapter.title)) ||
    service.verses.some(verse => !nonempty(verse.reference) ||
      (verse.translation !== null && !nonempty(verse.translation)))) {
    throw new Error('Empty transcript, chapter or scripture entry')
  }
}
