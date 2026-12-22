<template>
  <p
    v-if="useRssFeeds"
    class="message"
  >
    {{
      t('Subscriptions.Posts.RSS Message', {
        rssSetting: t('Settings.Subscription Settings.Fetch Feeds from RSS'),
        hideSetting: t('Settings.Distraction Free Settings.Hide Subscriptions Posts')
      })
    }}
  </p>
  <SubscriptionsTabUi
    v-else
    :is-loading="isLoading"
    :is-refreshing="isRefreshing"
    :video-list="postList"
    :error-channels="errorChannels"
    :attempted-fetch="attemptedFetch"
    :is-community="true"
    :initial-data-limit="20"
    :last-refresh-timestamp="lastPostsRefreshTimestamp"
    :title="t('Global.Posts')"
    @refresh="loadPostsForSubscriptionsFromRemote()"
  />
</template>

<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SubscriptionsTabUi from '../SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../../store/index'

import { copyToClipboard, getRelativeTimeFromDate, showToast } from '../../helpers/utils.js'
import { getLocalChannelCommunity } from '../../helpers/api/local.js'
import { invidiousGetCommunityPosts } from '../../helpers/api/invidious.js'
import { getChannelIdsKey } from '../../helpers/subscriptions'

const { t } = useI18n()

const isLoading = ref(true)
/** A remote refresh running behind a feed that is already shown */
const isRefreshing = ref(false)
const postList = shallowRef([])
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

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

const activeSubscriptionList = computed(() => store.getters.getActiveProfile.subscriptions)

const cacheEntriesForAllActiveProfileChannels = computed(() => {
  const postsCache = store.getters.getPostsCache
  const entries = []

  activeSubscriptionList.value.forEach((channel) => {
    const cacheEntry = postsCache[channel.id]

    if (cacheEntry?.posts != null) {
      entries.push(cacheEntry)
    }
  })

  return entries
})

const activeChannelIdsKey = computed(() => getChannelIdsKey(activeSubscriptionList.value))

const lastPostsRefreshTimestamp = computed(() => {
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
    loadPostsForSubscriptionsFromRemote()
  } else {
    loadPostsFromCacheSometimes()
  }
})

if (!subscriptionCacheReady.value) {
  watch(subscriptionCacheReady, () => {
    if (!alreadyLoadedRemotely) {
      loadPostsFromCacheSometimes()
    } else if (!isLoading.value) {
      // The remote load finished first, fill in the channels it could not fetch
      showPosts()
    }
  })
}

if (!useRssFeeds.value) {
  onMounted(() => {
    loadPostsFromRemoteFirstPerWindowSometimes()
  })
}

function loadPostsFromRemoteFirstPerWindowSometimes() {
  if (
    !fetchSubscriptionsAutomatically.value ||
    // Only auto fetch once per window
    store.getters.getSubscriptionForPostsFirstAutoFetchRun
  ) {
    loadPostsFromCacheSometimes()
    return
  }

  alreadyLoadedRemotely = true
  loadPostsForSubscriptionsFromRemote()
  store.commit('setSubscriptionForPostsFirstAutoFetchRun')
}

function loadPostsFromCacheSometimes() {
  // Posts are not available through RSS
  if (useRssFeeds.value) { return }

  // Can only load reliably when cache ready
  if (!subscriptionCacheReady.value) { return }

  // Channels without a cache entry must not hide the cached feed of the others
  showPosts()

  const postsCache = store.getters.getPostsCache
  const missingChannels = activeSubscriptionList.value.filter((channel) => {
    return postsCache[channel.id]?.posts == null
  })

  if (missingChannels.length === 0) { return }

  if (!fetchSubscriptionsAutomatically.value) {
    attemptedFetch.value = false
    return
  }

  const channelsToFetch = missingChannels.filter(channel => !failedChannelIds.has(channel.id))

  if (channelsToFetch.length > 0) {
    loadPostsForSubscriptionsFromRemote(channelsToFetch)
  }
}

/** @type {import('vue').ComputedRef<string[]>} */
const forbiddenTitles = computed(() => {
  return JSON.parse(store.getters.getForbiddenTitles.toLowerCase())
})

/**
 * Shows the results of the last remote load, with the cache filling in the channels it did not cover or could not fetch
 */
function showPosts() {
  const postsCache = store.getters.getPostsCache
  const postList_ = activeSubscriptionList.value.flatMap((channel) => {
    return remoteResults.get(channel.id) ?? postsCache[channel.id]?.posts ?? []
  })

  postList_.sort((a, b) => {
    return b.publishedTime - a.publishedTime
  })

  postList.value = postList_.filter(post => !forbiddenTitles.value.some(text => post.author.toLowerCase().includes(text)))
  isLoading.value = false
}

/**
 * @param channelsToLoadFromRemote only pass this to fetch a part of the active channels
 */
async function loadPostsForSubscriptionsFromRemote(channelsToLoadFromRemote = activeSubscriptionList.value) {
  if (activeSubscriptionList.value.length === 0) {
    isLoading.value = false
    postList.value = []
    return
  }

  const run = ++currentRun
  const isFullLoad = channelsToLoadFromRemote.length === activeSubscriptionList.value.length
  let channelCount = 0
  // Refreshing a feed that is already on screen keeps it there: the new results
  // replace it in one step and the keyed cards move instead of being redrawn
  if (isLoading.value || postList.value.length === 0) {
    isLoading.value = true
  } else {
    isRefreshing.value = true
  }

  store.commit('setShowProgressBar', true)
  store.commit('setProgressBarPercentage', 0)
  attemptedFetch.value = true

  const runErrorChannels = []
  const subscriptionUpdates = []
  const runResults = new Map()
  const cacheWrites = []

  const processChannel = async (channel) => {
    let posts
    if (!process.env.SUPPORTS_LOCAL_API || backendPreference.value === 'invidious') {
      posts = await getChannelPostsInvidious(channel, runErrorChannels)
    } else {
      posts = await getChannelPostsLocal(channel, runErrorChannels)
    }

    channelCount++
    if (run === currentRun) {
      const percentageComplete = (channelCount / channelsToLoadFromRemote.length) * 100
      store.commit('setProgressBarPercentage', percentageComplete)
    }

    // A channel that could not be fetched this time keeps its cached posts
    if (posts == null) {
      failedChannelIds.add(channel.id)
      return
    }

    failedChannelIds.delete(channel.id)
    runResults.set(channel.id, posts)
    cacheWrites.push(store.dispatch('updateSubscriptionPostsCacheByChannel', {
      channelId: channel.id,
      posts
    }))

    if (posts.length > 0) {
      const post = posts.find(post => post.authorId === channel.id)

      if (post) {
        const name = post.author
        let thumbnailUrl = post.authorThumbnails?.[0]?.url

        if (name || thumbnailUrl) {
          if (thumbnailUrl?.startsWith('//')) {
            thumbnailUrl = 'https:' + thumbnailUrl
          }

          subscriptionUpdates.push({
            channelId: channel.id,
            channelName: name,
            channelThumbnailUrl: thumbnailUrl
          })
        }
      }
    }
  }

  const CHUNK_SIZE = 80
  const CHUNK_DELAY_MS = 2000

  for (let i = 0; i < channelsToLoadFromRemote.length; i += CHUNK_SIZE) {
    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, CHUNK_DELAY_MS))
    }

    const chunk = channelsToLoadFromRemote.slice(i, i + CHUNK_SIZE)
    await Promise.all(chunk.map(processChannel))
  }

  store.dispatch('batchUpdateSubscriptionDetails', subscriptionUpdates)

  // A newer load or another set of channels has taken over the UI
  if (run !== currentRun) {
    await Promise.all(cacheWrites)

    // Without a newer load the feed on screen came from the cache, which this one has just updated
    if (!isLoading.value && !isRefreshing.value) { showPosts() }
    return
  }

  remoteResults = runResults
  errorChannels.value = runErrorChannels
  showPosts()
  isRefreshing.value = false
  store.commit('setShowProgressBar', false)

  // A partial load leaves older cached feeds on screen and a failed one leaves all of them
  if (isFullLoad && runResults.size > 0) {
    lastRemoteRefreshSuccessTimestamp.value = Date.now()
  }
}

async function getChannelPostsLocal(channel, runErrorChannels) {
  try {
    const entries = await getLocalChannelCommunity(channel.id)

    if (entries === null) {
      runErrorChannels.push(channel)
      return []
    }

    return entries
  } catch (err) {
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })

    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast(t('Falling back to Invidious API'))
      return await getChannelPostsInvidious(channel, runErrorChannels)
    }

    return null
  }
}

async function getChannelPostsInvidious(channel, runErrorChannels) {
  try {
    const result = await invidiousGetCommunityPosts(channel.id)

    return result.posts
  } catch (err) {
    console.error(err)
    const errorMessage = t('Invidious API Error (Click to copy)')
    showToast(`${errorMessage}: ${err}`, 10000, () => {
      copyToClipboard(err)
    })

    if (process.env.SUPPORTS_LOCAL_API && backendPreference.value === 'invidious' && backendFallback.value) {
      showToast(t('Falling back to Local API'))
      return await getChannelPostsLocal(channel, runErrorChannels)
    } else {
      return null
    }
  }
}
</script>

<style scoped src="./SubscriptionPosts.css" />
