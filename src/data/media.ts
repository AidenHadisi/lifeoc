import { getCollection, type CollectionEntry } from 'astro:content'
import { format, parseISO } from 'date-fns'
import videos from './videos.json'

export async function getServices() {
  const services = await getCollection('sermons')
  return services.sort((a, b) => b.data.date.localeCompare(a.data.date))
}

export function getClips(services: CollectionEntry<'sermons'>[], limit: number) {
  const serviceIds = new Set(services.map(service => service.id))
  return videos
    .filter(video => !video.isLivestream && !serviceIds.has(video.id))
    .slice(0, limit)
    .map(({ id, title, thumbnail, publishedAt }) => ({
      id,
      thumbnail,
      title: title.replace(/(^|\s)#/g, '$1').trim() || title,
      displayDate: format(parseISO(publishedAt), 'MMM d, yyyy'),
    }))
}
