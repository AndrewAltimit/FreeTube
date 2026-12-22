# State and persistence

Renderer state lives in a Vuex store; anything that must survive a restart is also written to a NeDB database owned by the main process.

## Store modules

`src/renderer/store/modules/`:

| Module | Holds | Persisted to |
|---|---|---|
| `settings.js` | Every user setting, with getters, mutations and actions generated per setting. | `settings` DB |
| `profiles.js` | Profiles and the channels each one subscribes to. | `profiles` DB |
| `subscription-cache.js` | The fetched feed per channel: videos, live, shorts, posts. | `subscription-cache` DB |
| `history.js` | Watch history and watch progress. | `history` DB |
| `playlists.js` | User playlists. | `playlists` DB |
| `search-history.js` | Past searches. | `search-history` DB |
| `invidious.js` | The current Invidious instance, its authorization, and the instance list. | No (the default instance is a setting) |
| `player.js` | The shaka-player UI locales loaded so far. | Not persisted |
| `utils.js` | Cross-cutting UI state: prompts, side nav, search filters, popular / trending / DeArrow caches, external player lists. | No |

To add a setting, follow the comment block at the top of `settings.js`. It explains when the auto-generated `state` path is enough and when a setting needs side effects or `customState`.

## Databases and handlers

`src/datastores/index.js` opens the NeDB files under the user-data directory, one file per DB.

`src/datastores/handlers/` has three layers:

| File | Runs in | Does |
|---|---|---|
| `base.js` | Main (Electron) or the page (web) | The actual NeDB queries. |
| `electron.js` | Electron renderer | Sends each call over IPC (`DB_SETTINGS`, `DB_HISTORY`, ...) as `{ action, data }`. |
| `web.js` | Web build | Calls `base.js` directly in the page. |

The store imports from `handlers/index.js`, which re-exports from the `DB_HANDLERS_ELECTRON_RENDERER_OR_WEB` alias, so store code is the same in both builds.

Action codes are `DBActions` in `src/constants.js`. The `GENERAL` group's values must not collide with the per-DB groups; the comment there explains why.

## Cross-window sync

FreeTube can open several windows, each with its own store. In main, each `DB_*` handler writes through `base.js`, then calls `syncOtherWindows(...)` to send a `SYNC_*` event (with a `SyncEvents` code) to every other FreeTube window. The preload interface forwards these events to the renderer, which applies them to its store without writing back to the DB.

A new DB action that changes data needs a matching sync event, or other windows go stale.

## Subscription feeds

The subscription list is in `profiles`; the fetched feeds are in `subscription-cache`. The feed tabs (`components/SubscriptionsVideos.vue`, `SubscriptionsLive.vue`, `SubscriptionsShorts.vue`, `SubscriptionPosts/`) each:

1. Read the cached feed for the active profile's channels.
2. Decide what to fetch from remote: every channel on the refresh button, and with automatic fetching on, every channel on the first open per window and otherwise only the channels without a cache entry. The cached part of the feed shows either way. Nothing checks the age of the cache.
3. Fetch per channel (videos, live and posts via the Local API or Invidious, videos and live optionally via RSS, shorts always via RSS; `parseYouTubeRSSFeed` in `helpers/subscriptions.js` parses it), then write results back to the cache.

`helpers/subscriptions.js` (`updateVideoListAfterProcessing`) applies the shared filtering and sorting to videos, live and shorts. The posts tab sorts its own list.

A remote fetch over a feed that is already on screen runs in the background (`isRefreshing` in each tab, the spinning icon in `FtRefreshWidget`): the current list stays up, and the new results replace it in one step when every channel has answered. A failed fetch returns `null` instead of a list (an HTTP error, no network, a response that isn't a feed), and that channel keeps its cached entries. Only a channel that really has nothing returns `[]`, which overwrites its cache. Mixing the two up wipes feeds. Error channels are swapped in at the end rather than cleared up front. `FtElementList` keys cards by item and occurrence, not by position, so new items slot in above existing cards and the rest move rather than remount. `FtListVideo` re-parses its data when a kept card receives a new object, which is how a stream that has ended loses its LIVE badge on the next refresh.

Each load takes a number from `currentRun`, which also goes up when the set of active channels changes (another profile, an unsubscribe). A load that is no longer the newest still writes what it fetched to the cache, but leaves the loading state, error channels and refresh time alone.

`grabAllProfiles` returns `false` when the saved profiles can't be read. `App.vue` then shows an error with a reload button instead of the app, because only the empty placeholder profile exists at that point and subscribing or importing would overwrite the real one.
