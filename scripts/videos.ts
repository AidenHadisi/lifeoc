import { mkdirSync, renameSync, writeFileSync } from 'node:fs'

export const videoId = /^[\w-]{11}$/

export interface Video {
  id: string
  snippet: {
    channelId: string
    title: string
    publishedAt: string
    liveBroadcastContent: string
    thumbnails: Record<string, { url: string }>
  }
  status: { privacyStatus: string; uploadStatus: string; embeddable: boolean }
  contentDetails: { duration: string }
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string }
}

export async function request(url: string | URL, init?: RequestInit) {
  const response = await fetch(url, init)
  // Report the endpoint and status without logging credentials or third-party content.
  if (!response.ok) {
    const { hostname, pathname } = new URL(url)
    throw new Error(`${hostname}${pathname} returned HTTP ${response.status}`)
  }
  return response.json()
}

export function env(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

export async function youtube(path: string, params: Record<string, string>) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`)
  url.search = new URLSearchParams({ ...params, key: env('YOUTUBE_API_KEY') }).toString()
  return request(url)
}

export async function videos(ids: string[]) {
  const results: Video[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const { items } = await youtube('videos', {
      part: 'snippet,status,contentDetails,liveStreamingDetails',
      id: ids.slice(i, i + 50).join(','),
    })
    results.push(...items)
  }
  return results
}

export async function refreshVideos() {
  const channelId = env('PUBLIC_YOUTUBE_CHANNEL_ID')
  const channel = await youtube('channels', { part: 'contentDetails', id: channelId })
  const playlistId = channel.items[0]?.contentDetails?.relatedPlaylists?.uploads
  if (typeof playlistId !== 'string' || !playlistId) throw new Error('Missing YouTube uploads playlist')

  const page = await youtube('playlistItems', { part: 'contentDetails', playlistId, maxResults: '50' })
  const ids = new Set<string>()
  for (const item of page.items) {
    const id = item.contentDetails.videoId
    if (typeof id !== 'string' || !videoId.test(id)) throw new Error('Invalid upload ID')
    ids.add(id)
  }

  const feed = []
  for (const { id, snippet, status, liveStreamingDetails } of await videos([...ids])) {
    if (!ids.delete(id) || snippet.channelId !== channelId ||
      !['private', 'unlisted', 'public'].includes(status.privacyStatus) ||
      !['deleted', 'failed', 'processed', 'rejected', 'uploaded'].includes(status.uploadStatus) ||
      typeof status.embeddable !== 'boolean') {
      throw new Error('Invalid YouTube video response')
    }
    if (status.privacyStatus !== 'public' || status.uploadStatus !== 'processed' || !status.embeddable) continue

    const { title, publishedAt, thumbnails, liveBroadcastContent } = snippet
    const thumbnail = (thumbnails.high ?? thumbnails.medium ?? thumbnails.default)?.url
    if (!title.trim() || typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt)) ||
      !thumbnail?.startsWith('https://') || !URL.canParse(thumbnail) || !['none', 'live', 'upcoming'].includes(liveBroadcastContent)) {
      throw new Error('Invalid YouTube video metadata')
    }
    const isLivestream = liveStreamingDetails !== undefined || liveBroadcastContent !== 'none'
    feed.push({ id, title, thumbnail, publishedAt, isLivestream })
  }
  if (!feed.length) throw new Error('No playable YouTube uploads')
  feed.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))

  const path = 'src/data/videos.json'
  mkdirSync('src/data', { recursive: true })
  writeFileSync(path + '.tmp', JSON.stringify(feed, null, 2) + '\n')
  renameSync(path + '.tmp', path)
}

if (import.meta.main) await refreshVideos()
