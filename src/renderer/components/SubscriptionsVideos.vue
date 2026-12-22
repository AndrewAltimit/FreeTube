<template>
  <SubscriptionsTabUi
    :is-loading="isLoading"
    :is-refreshing="isRefreshing"
    :video-list="videoList"
    :error-channels="errorChannels"
    :last-refresh-timestamp="lastVideoRefreshTimestamp"
    :attempted-fetch="attemptedFetch"
    :title="t('Global.Videos')"
    @refresh="loadVideosForSubscriptionsFromRemote()"
  />
</template>

<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'

import {
  copyToClipboard,
  getRelativeTimeFromDate,
  showToast,
  getChannelPlaylistId
} from '../helpers/utils'
import { getInvidiousChannelVideos, invidiousFetch } from '../helpers/api/invidious'
import { getLocalChannelVideos } from '../helpers/api/local'
import { getChannelIdsKey, parseYouTubeRSSFeed, updateVideoListAfterProcessing } from '../helpers/subscriptions'

const { t } = useI18n()

const isLoading = ref(true)
/** A remote refresh running behind a feed that is already shown */
const isRefreshing = ref(false)
const videoList = shallowRef([])
const errorChannels = ref([])
const attemptedFetch = ref(false)
/** @type {import('vue').Ref<number | null>} */
const lastRemoteRefreshSuccessTimestamp = ref(null)

let alreadyLoadedRemotely = false
/** Bumped when a remote load starts or the active channels change; only the newest run may touch the UI */
let currentRun = 0
/** Results of the last finished remote load by channel ID, the cache covers all other channels */
let remoteResults = new Map()
/** Channels that failed to load and have nothing cached, so they are not automatically fetched again and again */
const failedChannelIds = new Set()

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

const activeSubscriptionList = computed(() => store.getters.getActiveProfile.subscriptions)

const cacheEntriesForAllActiveProfileChannels = computed(() => {
  const videoCache = store.getters.getVideoCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = videoCache[channel.id]

    if (cacheEntry?.videos != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const activeChannelIdsKey = computed(() => getChannelIdsKey(activeSubscriptionList.value))

const lastVideoRefreshTimestamp = computed(() => {
  // Cache is not ready when data is just loaded from remote
  if (lastRemoteRefreshSuccessTimestamp.value) {
    return getRelativeTimeFromDate(lastRemoteRefreshSuccessTimestamp.value, true)
  }

  if (cacheEntriesForAllActiveProfileChannels.value.length === 0) {
    return ''
  }

  let minTimestamp = null
  cacheEntriesForAllActiveProfileChannels.value.forEach((cacheEntry) => {
    if (!minTimestamp || cacheEntry.timestamp.getTime() < minTimestamp.getTime()) {
      minTimestamp = cacheEntry.timestamp
    }
  })
  return getRelativeTimeFromDate(minTimestamp.getTime(), true)
})

watch(activeChannelIdsKey, () => {
  // A load that is still running is for the previous channels, it only updates the cache from here on
  currentRun++
  isRefreshing.value = false
  store.commit('setShowProgressBar', false)
  remoteResults = new Map()
  errorChannels.value = []
  lastRemoteRefreshSuccessTimestamp.value = null
  isLoading.value = true

  if (alreadyLoadedRemotely && !subscriptionCacheReady.value) {
    // The interrupted first load did not wait for the cache, so its replacement doesn't either
    loadVideosForSubscriptionsFromRemote()
  } else {
    loadVideosFromCacheSometimes()
  }
})

if (!subscriptionCacheReady.value) {
  watch(subscriptionCacheReady, () => {
    if (!alreadyLoadedRemotely) {
      loadVideosFromCacheSometimes()
    } else if (!isLoading.value) {
      // The remote load finished first, fill in the channels it could not fetch
      showVideos()
    }
  })
}

onMounted(() => {
  loadVideosFromRemoteFirstPerWindowSometimes()
})

function loadVideosFromRemoteFirstPerWindowSometimes() {
  if (
    !fetchSubscriptionsAutomatically.value ||
    // Only auto fetch once per window
    store.getters.getSubscriptionForVideosFirstAutoFetchRun
  ) {
    loadVideosFromCacheSometimes()
    return
  }

  alreadyLoadedRemotely = true
  loadVideosForSubscriptionsFromRemote()
  store.commit('setSubscriptionForVideosFirstAutoFetchRun')
}

function loadVideosFromCacheSometimes() {
  // Can only load reliably when cache ready
  if (!subscriptionCacheReady.value) { return }

  // Channels without a cache entry must not hide the cached feed of the others
  showVideos()

  const videoCache = store.getters.getVideoCache
  const missingChannels = activeSubscriptionList.value.filter((channel) => {
    return videoCache[channel.id]?.videos == null
  })

  if (missingChannels.length === 0) { return }

  if (!fetchSubscriptionsAutomatically.value) {
    attemptedFetch.value = false
    return
  }

  const channelsToFetch = missingChannels.filter(channel => !failedChannelIds.has(channel.id))

  if (channelsToFetch.length > 0) {
    loadVideosForSubscriptionsFromRemote(channelsToFetch)
  }
}

/**
 * Shows the results of the last remote load, with the cache filling in the channels it did not cover or could not fetch
 */
function showVideos() {
  const videoCache = store.getters.getVideoCache
  const videoList_ = activeSubscriptionList.value.flatMap((channel) => {
    return remoteResults.get(channel.id) ?? videoCache[channel.id]?.videos ?? []
  })

  videoList.value = updateVideoListAfterProcessing(videoList_)
  isLoading.value = false
}

/**
 * @param channelsToLoadFromRemote only pass this to fetch a part of the active channels
 */
async function loadVideosForSubscriptionsFromRemote(channelsToLoadFromRemote = activeSubscriptionList.value) {
  if (activeSubscriptionList.value.length === 0) {
    isLoading.value = false
    videoList.value = []
    return
  }

  const run = ++currentRun
  const isFullLoad = channelsToLoadFromRemote.length === activeSubscriptionList.value.length
  let channelCount = 0
  // Refreshing a feed that is already on screen keeps it there: the new results
  // replace it in one step and the keyed cards move instead of being redrawn
  if (isLoading.value || videoList.value.length === 0) {
    isLoading.value = true
  } else {
    isRefreshing.value = true
  }

  const useRss = useRssFeeds.value

  store.commit('setShowProgressBar', true)
  store.commit('setProgressBarPercentage', 0)
  attemptedFetch.value = true

  const runErrorChannels = []
  const subscriptionUpdates = []
  const runResults = new Map()
  const cacheWrites = []

  const processChannel = async (channel) => {
    let videos, name, thumbnailUrl, hasError

    if (!process.env.SUPPORTS_LOCAL_API || backendPreference.value === 'invidious') {
      if (useRss) {
        ({ videos, name, thumbnailUrl, hasError } = await getChannelVideosInvidiousRSS(channel))
      } else {
        ({ videos, name, thumbnailUrl, hasError } = await getChannelVideosInvidiousScraper(channel))
      }
    } else {
      if (useRss) {
        ({ videos, name, thumbnailUrl, hasError } = await getChannelVideosLocalRSS(channel))
      } else {
        ({ videos, name, thumbnailUrl, hasError } = await getChannelVideosLocalScraper(channel))
      }
    }

    channelCount++
    if (run === currentRun) {
      const percentageComplete = (channelCount / channelsToLoadFromRemote.length) * 100
      store.commit('setProgressBarPercentage', percentageComplete)
    }

    if (hasError) {
      runErrorChannels.push(channel)
    }

    // A channel that could not be fetched this time (e.g. a 403 on its feed) keeps its cached videos
    if (videos == null) {
      failedChannelIds.add(channel.id)
    } else {
      failedChannelIds.delete(channel.id)
      runResults.set(channel.id, videos)
      cacheWrites.push(store.dispatch('updateSubscriptionVideosCacheByChannel', {
        channelId: channel.id,
        videos: videos
      }))
    }

    if (name || thumbnailUrl) {
      subscriptionUpdates.push({
        channelId: channel.id,
        channelName: name,
        channelThumbnailUrl: thumbnailUrl
      })
    }
  }

  if (useRss) {
    await Promise.all(channelsToLoadFromRemote.map(processChannel))
  } else {
    const CHUNK_SIZE = 80
    const CHUNK_DELAY_MS = 2000

    for (let i = 0; i < channelsToLoadFromRemote.length; i += CHUNK_SIZE) {
      if (i > 0) {
        await new Promise(resolve => setTimeout(resolve, CHUNK_DELAY_MS))
      }

      const chunk = channelsToLoadFromRemote.slice(i, i + CHUNK_SIZE)
      await Promise.all(chunk.map(processChannel))
    }
  }

  store.dispatch('batchUpdateSubscriptionDetails', subscriptionUpdates)

  // A newer load or another set of channels has taken over the UI
  if (run !== currentRun) {
    await Promise.all(cacheWrites)

    // Without a newer load the feed on screen came from the cache, which this one has just updated
    if (!isLoading.value && !isRefreshing.value) { showVideos() }
    return
  }

  remoteResults = runResults
  errorChannels.value = runErrorChannels
  showVideos()
  isRefreshing.value = false
  store.commit('setShowProgressBar', false)

  // A partial load leaves older cached feeds on screen and a failed one leaves all of them
  if (isFullLoad && runResults.size > 0) {
    lastRemoteRefreshSuccessTimestamp.value = Date.now()
  }
}

async function getChannelVideosLocalScraper(channel, failedAttempts = 0) {
  try {
    const result = await getLocalChannelVideos(channel.id)

    if (result === null) {
      return {
        videos: [],
        hasError: true
      }
    }

    return result
  } catch (err) {
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosLocalRSS(channel, failedAttempts + 1)
      case 1:
        if (backendFallback.value) {
          showToast(t('Falling back to Invidious API'))
          return await getChannelVideosInvidiousScraper(channel, failedAttempts + 1)
        } else {
          return {
            videos: null
          }
        }
      case 2:
        return await getChannelVideosLocalRSS(channel, failedAttempts + 1)
      default:
        return {
          videos: null
        }
    }
  }
}

async function getChannelVideosLocalRSS(channel, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'videos', 'newest')
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistId}`

  try {
    const response = await fetch(feedUrl)

    if (!response.ok && response.status !== 404) {
      return {
        videos: null
      }
    }

    if (response.status === 404) {
      // playlists don't exist if the channel was terminated but also if it doesn't have the tab,
      // so we need to check the channel feed too before deciding it errored, as that only 404s if the channel was terminated

      const response2 = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`, {
        method: 'HEAD'
      })

      return {
        videos: [],
        hasError: response2.status === 404
      }
    }

    return await parseYouTubeRSSFeed(await response.text(), channel.id)
  } catch (error) {
    console.error(error)
    const errorMessage = t('Local API Error (Click to copy)')
    showToast(`${errorMessage}: ${error}`, 10000, () => {
      copyToClipboard(error)
    })

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosLocalScraper(channel, failedAttempts + 1)
      case 1:
        if (backendFallback.value) {
          showToast(t('Falling back to Invidious API'))
          return await getChannelVideosInvidiousRSS(channel, failedAttempts + 1)
        } else {
          return {
            videos: null
          }
        }
      case 2:
        return await getChannelVideosLocalScraper(channel, failedAttempts + 1)
      default:
        return {
          videos: null
        }
    }
  }
}

async function getChannelVideosInvidiousScraper(channel, failedAttempts = 0) {
  try {
    const result = await getInvidiousChannelVideos(channel.id)

    let name

    if (result.videos.length > 0) {
      name = result.videos.find(video => video.type === 'video' && video.author).author
    }

    return {
      name,
      videos: result.videos
    }
  } catch (err) {
    console.error(err)
    const errorMessage = t('Invidious API Error (Click to copy)')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosInvidiousRSS(channel, failedAttempts + 1)
      case 1:
        if (process.env.SUPPORTS_LOCAL_API && backendFallback.value) {
          showToast(t('Falling back to Local API'))
          return await getChannelVideosLocalScraper(channel, failedAttempts + 1)
        } else {
          return {
            videos: null
          }
        }
      case 2:
        return await getChannelVideosInvidiousRSS(channel, failedAttempts + 1)
      default:
        return {
          videos: null
        }
    }
  }
}

async function getChannelVideosInvidiousRSS(channel, failedAttempts = 0) {
  const playlistId = getChannelPlaylistId(channel.id, 'videos', 'newest')
  const feedUrl = `${currentInvidiousInstanceUrl.value}/feed/playlist/${playlistId}`

  try {
    const response = await invidiousFetch(feedUrl)

    if (!response.ok && response.status !== 404) {
      return {
        videos: null
      }
    }

    if (response.status === 404) {
      // playlists don't exist if the channel was terminated but also if it doesn't have the tab,
      // so we need to check the channel feed too before deciding it errored, as that only 404s if the channel was terminated

      const response2 = await fetch(`${currentInvidiousInstanceUrl.value}/feed/channel/${channel.id}`, {
        method: 'GET'
      })

      return {
        videos: [],
        hasError: response2.status === 404
      }
    }

    return await parseYouTubeRSSFeed(await response.text(), channel.id)
  } catch (error) {
    console.error(error)
    const errorMessage = t('Invidious API Error (Click to copy)')
    showToast(`${errorMessage}: ${error}`, 10000, () => {
      copyToClipboard(error)
    })

    switch (failedAttempts) {
      case 0:
        return await getChannelVideosInvidiousScraper(channel, failedAttempts + 1)
      case 1:
        if (process.env.SUPPORTS_LOCAL_API && backendFallback.value) {
          showToast(t('Falling back to Local API'))
          return await getChannelVideosLocalRSS(channel, failedAttempts + 1)
        } else {
          return {
            videos: null
          }
        }
      case 2:
        return await getChannelVideosInvidiousScraper(channel, failedAttempts + 1)
      default:
        return {
          videos: null
        }
    }
  }
}
</script>
