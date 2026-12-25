<script setup lang="ts">
import { ref } from 'vue'

interface Clip {
  id: string
  title: string
  thumbnail: string
  displayDate: string
}

const props = defineProps<{ videos: Clip[] }>()
const current = ref(props.videos[0])
</script>

<template>
  <section id="videos" class="border-y border-border-default bg-surface">
    <div class="mx-auto w-[90%] max-w-6xl py-10 md:py-16">
      <div class="mb-6 flex items-center justify-between gap-2 md:mb-8">
        <h2 class="section-heading text-2xl sm:text-3xl md:text-4xl">Latest Videos</h2>
        <a href="/videos" class="flex items-center gap-1 text-xs font-medium whitespace-nowrap text-accent hover:underline sm:gap-2 sm:text-sm">
          All videos
          <svg aria-hidden="true" class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 12h17m-7-7 7 7-7 7" />
          </svg>
        </a>
      </div>

      <div v-if="current" class="grid items-start gap-6 md:grid-cols-[1.18fr_1fr] md:gap-[5%]">
        <div class="min-w-0">
          <iframe
            :src="`https://www.youtube.com/embed/${current.id}`"
            :title="current.title"
            loading="lazy"
            allowfullscreen
            class="aspect-video w-full rounded-lg bg-base"
          />
          <h3 aria-live="polite" class="mt-3 text-2xl leading-tight text-balance wrap-anywhere lg:text-[26px]">
            {{ current.title }}
          </h3>
        </div>
        <div class="min-w-0">
          <button
            v-for="video in videos"
            :key="video.id"
            type="button"
            :aria-pressed="current.id === video.id"
            class="group flex w-full cursor-pointer items-center gap-3 border-t border-white/15 py-2.5 text-left hover:text-accent aria-pressed:text-accent lg:gap-4 lg:py-3.5"
            @click="current = video"
          >
            <span class="relative size-14 shrink-0 overflow-hidden rounded lg:size-20">
              <img :src="video.thumbnail" alt="" loading="lazy" class="size-full object-cover group-aria-pressed:opacity-60" />
              <span v-if="current.id === video.id" aria-hidden="true" class="absolute inset-0 grid place-items-center text-white">▶</span>
            </span>
            <span>
              <span class="mb-1 block text-xs text-[#b3afa8] group-aria-pressed:text-accent">{{ video.displayDate }}</span>
              <span class="line-clamp-2 text-sm font-medium wrap-anywhere lg:text-[16px]">{{ video.title }}</span>
            </span>
          </button>
        </div>
      </div>
      <p v-else class="text-sm text-text-muted">No recent videos available.</p>
    </div>
  </section>
</template>
