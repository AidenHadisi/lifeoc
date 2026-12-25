import { readFile } from 'node:fs/promises'
import { defineCollection, z } from 'astro:content'

const timestamp = z.number().nonnegative()

const service = z.object({
  id: z.string().regex(/^[\w-]{11}$/),
  title: z.string(),
  date: z.string(),
  duration: z.number().int().positive().optional(),
})

const sermons = defineCollection({
  schema: service.omit({ id: true }).extend({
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
  async loader() {
    const file = await readFile('.astro/services.json', 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '[]'
      throw error
    })
    return Promise.all(z.array(service).parse(JSON.parse(file)).map(async (metadata) => {
      const notes = JSON.parse(await readFile(`src/content/sermons/${metadata.id}.json`, 'utf8'))
      return { ...notes, ...metadata }
    }))
  },
})

export const collections = { sermons }
