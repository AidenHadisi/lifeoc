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
