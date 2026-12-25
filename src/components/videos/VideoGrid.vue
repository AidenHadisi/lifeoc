<!-- src/components/videos/VideoGrid.vue -->
<script setup lang="ts">
import { ref } from 'vue'

interface Message {
  id: string
  title: string
  thumbnail: string
  displayDate: string
  replayHref?: string
}

defineProps<{ videos: Message[] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const activeVideo = ref<Message | null>(null)

function openVideo(video: Message) {
  if (video.replayHref) return
  activeVideo.value = video
  dialog.value?.showModal()
}
</script>

<template>
  <div>
    <p v-if="videos.length === 0" class="text-text-muted text-sm text-center py-12">
      No videos available yet.
    </p>

    <!-- Grid -->
    <div
      v-else
      class="grid gap-x-6 gap-y-10 sm:grid-cols-2"
      :class="videos.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'"
    >
      <component
        :is="video.replayHref ? 'a' : 'button'"
        v-for="video in videos"
        :key="video.id"
        class="group flex min-w-0 cursor-pointer flex-col text-center"
        :href="video.replayHref"
        @click="openVideo(video)"
      >
        <div class="relative aspect-video w-full overflow-hidden rounded-xl">
          <img
            :src="video.thumbnail"
            alt=""
            class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
            loading="lazy"
          />
          <div class="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity duration-150">
            <div class="w-14 h-14 rounded-full bg-accent/90 flex items-center justify-center">
              <svg class="w-6 h-6 text-white ml-1" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
            </div>
          </div>
        </div>
        <div class="w-full pt-5">
          <p class="mb-3 text-xs font-semibold tracking-widest uppercase">
            {{ video.displayDate }}
          </p>
          <h3 class="font-display text-text-primary text-xl leading-tight text-balance wrap-anywhere line-clamp-3 group-hover:text-accent transition-colors duration-150">
            {{ video.title }}
          </h3>
        </div>
      </component>
    </div>

    <dialog
      ref="dialog"
      aria-label="Video player"
      class="m-auto max-h-dvh max-w-none w-full overflow-y-auto bg-transparent p-4 text-white backdrop:bg-black/85 backdrop:backdrop-blur-sm"
      @click.self="dialog?.close()"
      @close="activeVideo = null"
    >
      <div class="mx-auto max-w-4xl">
        <button
          type="button"
          class="mb-2 ml-auto block cursor-pointer rounded-full p-2 hover:bg-white/20"
          aria-label="Close video"
          @click="dialog?.close()"
        >
          <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
        <template v-if="activeVideo">
          <iframe
            :src="`https://www.youtube.com/embed/${activeVideo.id}?autoplay=1`"
            :title="activeVideo.title"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowfullscreen
            class="aspect-video w-full shrink-0 rounded-xl bg-black"
          />
          <p class="mt-3 wrap-anywhere font-display text-lg leading-snug">{{ activeVideo.title }}</p>
        </template>
      </div>
    </dialog>
  </div>
</template>
