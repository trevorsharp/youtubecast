import { serveStatic } from '@hono/bun';
import { $ } from 'bun';
import { Hono } from 'hono';
import {
  createContentManager,
  createContentServer,
  createDownloadManager,
  createEventBus,
  createFeedDataProvider,
  createFeedGenerator,
  createStreamingProvider,
  createWebServer,
  type EventBus,
  type FeedContent,
} from 'podcast-feeds';

import { config } from './src/config';
import * as downloadService from './src/download-service';
import * as searchService from './src/search-service';
import * as streamingService from './src/streaming-service';
import * as youTubeService from './src/youtube-service';

await $`yt-dlp --update-to nightly`.nothrow();
await downloadService.removeLeftoverTemporaryFiles();

const createYouTubeFeedDataProvider = ({
  eventBus,
  urlQuery = '',
  contentType,
}: {
  eventBus: EventBus;
  urlQuery?: string;
  contentType: FeedContent['contentType'];
}) =>
  createFeedDataProvider({
    eventBus,
    fetchFeedData: (feedId, options) =>
      youTubeService.fetchFeed(feedId).then((feed) =>
        feed
          ? {
              feedId: feed.id,
              title: feed.name,
              description: feed.description,
              feedUrl: `${options.baseUrl}/${encodeURIComponent(feed.id)}/feed${urlQuery}`,
              sourceUrl: feed.link,
              imageUrl: feed.imageUrl,
            }
          : undefined,
      ),
    fetchFeedContent: (feedData, options) =>
      youTubeService.fetchVideosForFeed(feedData.feedId).then((videos) =>
        videos.map((video) => ({
          contentId: video.id,
          title: video.title,
          description: `${video.description}\n\n${video.link}`,
          date: video.date,
          duration: video.duration,
          contentUrl: `${options.baseUrl}/videos/${encodeURIComponent(video.id)}${urlQuery}`,
          contentType,
          sourceUrl: video.link,
        })),
      ),
  });

const getContentServerUrl = ({ fileName }: { fileName: string }) => `/content/${fileName}`;

const streamingConfiguration = { cacheStreamingUrlTimeToLive: 10 * 60 };

const webServerConfiguration = {
  feedApiRoute: '/:feedId/feed',
  contentApiRoute: '/videos/:contentId',
} as const;

const videoEventBus = createEventBus();

const contentManager = config.downloadVideos
  ? await createContentManager({
      configuration: {
        getContentFileName: (contentId) => `${contentId}.${config.maximumCompatibility ? 'mp4' : 'm3u8'}`,
      },
    })
  : undefined;

if (contentManager) {
  const requestedVideoIds = new Set<string>();
  videoEventBus.addEventListener('content-missing', ({ contentId }) => requestedVideoIds.add(contentId));

  createDownloadManager({
    configuration: { downloadLatestNumberOfItems: config.autoDownloadCount },
    eventBus: videoEventBus,
    contentManager,
    downloadContent: (contentId, contentManager) =>
      downloadService.downloadVideo(contentId, contentManager, { allowLowerQuality: requestedVideoIds.has(contentId) }),
  });
}

const videoFeedDataProvider = createYouTubeFeedDataProvider({
  eventBus: videoEventBus,
  contentType: config.maximumCompatibility ? 'MP4' : 'HLS',
});

const videoContentServer = createContentServer({
  configuration: { getContentServerUrl },
  eventBus: videoEventBus,
  contentManager,
  streamingProvider: createStreamingProvider({
    configuration: streamingConfiguration,
    fetchStreamingUrl: config.maximumCompatibility ? async () => undefined : streamingService.getVideoStreamingUrl,
  }),
});

const videoWebServer = createWebServer({
  configuration: webServerConfiguration,
  feedGenerator: createFeedGenerator({ feedDataProvider: videoFeedDataProvider }),
  contentServer: videoContentServer,
});

const audioEventBus = createEventBus();

const audioFeedDataProvider = createYouTubeFeedDataProvider({
  eventBus: audioEventBus,
  urlQuery: '?audioOnly',
  contentType: 'MP3',
});

const audioContentServer = createContentServer({
  configuration: { getContentServerUrl },
  eventBus: audioEventBus,
  streamingProvider: createStreamingProvider({
    configuration: streamingConfiguration,
    fetchStreamingUrl: streamingService.getAudioStreamingUrl,
  }),
});

const audioWebServer = createWebServer({
  configuration: webServerConfiguration,
  feedGenerator: createFeedGenerator({ feedDataProvider: audioFeedDataProvider }),
  contentServer: audioContentServer,
});

const webServer = new Hono();

webServer.get('/api/search/:searchText', async (context) => {
  const { searchText } = context.req.param();
  const feedId = await searchService.searchForFeedId(searchText);
  const feed = feedId ? await youTubeService.fetchFeed(feedId) : undefined;

  if (!feed) {
    return context.text('Could not find channel or playlist', 404);
  }

  return context.json(feed);
});

webServer.get('/videos/:contentId', async (context, next) => {
  const { contentId } = context.req.param();
  const videoId = contentId.replace(/\.(m3u8|mp4)$/i, '');

  if (videoId !== contentId) {
    return context.redirect(`/videos/${encodeURIComponent(videoId)}`, 301);
  }

  return await next();
});

webServer.on(
  'GET',
  [webServerConfiguration.feedApiRoute, webServerConfiguration.contentApiRoute],
  async (context, next) => {
    const isAudioOnly = (context.req.query('audioOnly') ?? 'false') !== 'false';

    if (isAudioOnly) {
      return await audioWebServer.fetch(context.req.raw);
    }

    return await next();
  },
);

webServer.route('/', videoWebServer);

webServer.use(serveStatic({ root: './static' }));
webServer.get('*', serveStatic({ path: './static/index.html' }));

Bun.serve({
  port: 3001,
  fetch: webServer.fetch,
  idleTimeout: 120,
});

console.log('YouTubeCast is up and running');
