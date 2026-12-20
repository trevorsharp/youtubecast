import { $ } from 'bun';
import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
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
import * as youtubeService from './src/youtube-service';

await $`yt-dlp --update-to nightly`.nothrow();

const createYoutubeFeedDataProvider = ({
  eventBus,
  feedPath,
  contentPath,
  contentType,
}: {
  eventBus: EventBus;
  feedPath: string;
  contentPath: string;
  contentType: FeedContent['contentType'];
}) =>
  createFeedDataProvider({
    configuration: {
      cacheFeedDataTimeToLive: config.cacheTimeToLive,
      cacheFeedContentTimeToLive: config.cacheTimeToLive,
    },
    eventBus,
    fetchFeedData: (feedId, options) =>
      youtubeService.getFeed(feedId).then((feed) =>
        feed
          ? {
              feedId: feed.id,
              title: feed.name,
              description: feed.description,
              feedUrl: `${options.baseUrl}/${encodeURIComponent(feed.id)}/${feedPath}`,
              sourceUrl: feed.link,
              imageUrl: feed.imageUrl,
            }
          : undefined,
      ),
    fetchFeedContent: (feedData, options) =>
      youtubeService.getVideos(feedData.feedId).then((videos) =>
        videos.map((video) => ({
          contentId: video.id,
          title: video.title,
          description: `${video.description}\n\n${video.link}`,
          date: video.date,
          duration: video.duration,
          contentUrl: `${options.baseUrl}/${contentPath}/${encodeURIComponent(video.id)}`,
          contentType,
          sourceUrl: video.link,
        })),
      ),
  });

const getContentServerUrl = ({ fileName }: { fileName: string }) => `/content/${fileName}`;

const videoEventBus = createEventBus();

const contentManager = config.downloadVideos
  ? await createContentManager({
      configuration: {
        getContentFileName: (contentId) => `${contentId}.${config.maximumCompatibility ? 'mp4' : 'm3u8'}`,
      },
    })
  : undefined;

if (contentManager) {
  createDownloadManager({
    configuration: { downloadLatestNumberOfItems: config.autoDownloadCount },
    eventBus: videoEventBus,
    contentManager,
    downloadContent: downloadService.downloadVideo,
  });
}

const videoContentProvider =
  contentManager && config.maximumCompatibility
    ? { contentManager }
    : {
        contentManager,
        streamingProvider: createStreamingProvider({
          configuration: { cacheStreamingUrlTimeToLive: 10 * 60 },
          fetchStreamingUrl: youtubeService.getVideoStreamingUrl,
        }),
      };

const videoWebServer = createWebServer({
  configuration: {
    feedApiRoute: '/:feedId/feed',
    contentApiRoute: '/videos/:contentId',
  },
  feedGenerator: createFeedGenerator({
    feedDataProvider: createYoutubeFeedDataProvider({
      eventBus: videoEventBus,
      feedPath: 'feed',
      contentPath: 'videos',
      contentType: config.maximumCompatibility ? 'MP4' : 'HLS',
    }),
  }),
  contentServer: createContentServer({
    configuration: { getContentServerUrl },
    eventBus: videoEventBus,
    ...videoContentProvider,
  }),
});

const audioEventBus = createEventBus();

const audioWebServer = createWebServer({
  configuration: {
    feedApiRoute: '/:feedId/audio',
    contentApiRoute: '/audio/:contentId',
  },
  feedGenerator: createFeedGenerator({
    feedDataProvider: createYoutubeFeedDataProvider({
      eventBus: audioEventBus,
      feedPath: 'audio',
      contentPath: 'audio',
      contentType: 'MP3',
    }),
  }),
  contentServer: createContentServer({
    configuration: { getContentServerUrl },
    eventBus: audioEventBus,
    streamingProvider: createStreamingProvider({
      configuration: { cacheStreamingUrlTimeToLive: 10 * 60 },
      fetchStreamingUrl: youtubeService.getAudioStreamingUrl,
    }),
  }),
});

const webServer = new Hono();

webServer.get('/api/search/:searchText', async (context) => {
  const feedId = await searchService.searchForFeedId(context.req.param('searchText'));
  const feed = feedId ? await youtubeService.getFeed(feedId) : undefined;

  if (!feed) {
    return context.text('Could not find channel or playlist', 404);
  }

  return context.json(feed);
});

webServer.get('/:feedId/feed', async (context, next) => {
  if (context.req.query('audioOnly') === undefined) {
    return await next();
  }

  return context.redirect(`/${encodeURIComponent(context.req.param('feedId'))}/audio`, 301);
});

webServer.get('/videos/:videoId', async (context, next) => {
  const videoId = context.req.param('videoId').replace(/\.m3u8$/i, '');
  const isAudioOnly = context.req.query('audioOnly') !== undefined;

  if (!isAudioOnly && videoId === context.req.param('videoId')) {
    return await next();
  }

  return context.redirect(`/${isAudioOnly ? 'audio' : 'videos'}/${encodeURIComponent(videoId)}`, 301);
});

webServer.route('/', videoWebServer);
webServer.route('/', audioWebServer);

webServer.use(serveStatic({ root: './static' }));
webServer.get('*', serveStatic({ path: './static/index.html' }));

Bun.serve({
  port: 3001,
  fetch: webServer.fetch,
  idleTimeout: 120,
});

console.log('YouTubeCast is up and running');
