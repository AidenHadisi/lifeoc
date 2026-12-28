import { readFileSync, writeFileSync } from 'node:fs'
import type savedVideos from '../src/data/videos.json'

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

const api = 'https://www.googleapis.com/youtube/v3'

export async function recentUploadIds(): Promise<string[]> {
  const { PUBLIC_YOUTUBE_CHANNEL_ID: channelId, YOUTUBE_API_KEY: key } = process.env
  const channel = await fetch(`${api}/channels?part=contentDetails&id=${channelId}&key=${key}`)
  if (!channel.ok) throw new Error(`YouTube channel HTTP ${channel.status}`)
  const playlist = (await channel.json()).items[0].contentDetails.relatedPlaylists.uploads

  const uploads = await fetch(`${api}/playlistItems?part=contentDetails&playlistId=${playlist}&maxResults=10&key=${key}`)
  if (!uploads.ok) throw new Error(`YouTube uploads HTTP ${uploads.status}`)
  const { items } = await uploads.json()
  return items.map((item: { contentDetails: { videoId: string } }) => item.contentDetails.videoId)
}

export async function videos(ids: string[]): Promise<Video[]> {
  if (!ids.length) return []
  const parts = 'snippet,status,contentDetails,liveStreamingDetails'
  const response = await fetch(`${api}/videos?part=${parts}&id=${ids.join(',')}&key=${process.env.YOUTUBE_API_KEY}`)
  if (!response.ok) throw new Error(`YouTube videos HTTP ${response.status}`)
  return (await response.json()).items
}

export async function refreshVideos() {
  const path = 'src/data/videos.json'
  const feed: typeof savedVideos = JSON.parse(readFileSync(path, 'utf8'))
  const known = new Set(feed.map(video => video.id))
  const ids = (await recentUploadIds()).filter(id => !known.has(id))

  for (const { id, snippet, status, liveStreamingDetails } of await videos(ids)) {
    if (status.privacyStatus !== 'public' || status.uploadStatus !== 'processed' || !status.embeddable) continue
    const { title, publishedAt, thumbnails, liveBroadcastContent } = snippet
    const thumbnail = (thumbnails.high ?? thumbnails.medium ?? thumbnails.default).url
    const isLivestream = !!liveStreamingDetails || liveBroadcastContent !== 'none'
    feed.push({ id, title, thumbnail, publishedAt, isLivestream })
  }

  if (feed.length === known.size) return
  feed.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  writeFileSync(path, JSON.stringify(feed.slice(0, 50), null, 2) + '\n')
}

if (import.meta.main) await refreshVideos()
