import { defineCollection, z } from 'astro:content'
import { glob } from 'astro/loaders'

const timestamp = z.number().nonnegative()

const sermons = defineCollection({
  loader: glob({
    base: './src/content/sermons',
    pattern: '*.json',
    generateId: ({ entry }) => entry.slice(0, -5),
  }),
  schema: z.object({
    title: z.string().min(1),
    date: z.string(),
    duration: z.number().int().positive(),
    transcript: z.array(z.object({ seconds: timestamp, text: z.string() })),
    summary: z.string(),
    keyTakeaways: z.array(z.string()),
    chapters: z.array(z.object({ seconds: timestamp, title: z.string() })),
    verses: z.array(z.object({
      seconds: timestamp,
      reference: z.string(),
      translation: z.string().nullable(),
    })),
  }),
})

export const collections = { sermons }
