import { readFile } from 'node:fs/promises'
import { defineCollection, z } from 'astro:content'
import { sermon } from './content/sermons/schema'

const service = z.object({
  id: z.string().regex(/^[\w-]{11}$/),
  title: z.string(),
  date: z.string(),
})

const sermons = defineCollection({
  schema: service.omit({ id: true }).extend(sermon.shape),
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
