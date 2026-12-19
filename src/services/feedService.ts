import {
  createContentManager,
  createContentServer,
  createDownloadManager,
  createEventBus,
  createFeedDataProvider,
  createFeedGenerator,
  createStreamingProvider,
  createWebServer,
  type FeedContent,
  type FeedData,
} from 'podcast-feeds';
import env from '../env';
import configService from './configService';
import videoService from './videoService';
import youtubeService from './youtubeService';

const streamingUrlTimeToLive = 600;

const createVideoFeedServer = async () => {
  const config = await configService.getConfig();
  const eventBus = createEventBus();

  const videoFileExtension = config.maximumCompatibility ? 'mp4' : 'm3u8';

  const contentManager = config.downloadVideos
    ? await createContentManager({
        configuration: {
          contentFolder: env.CONTENT_FOLDER_PATH,
          getContentFileName: (contentId) => `${contentId}.${videoFileExtension}`,
        },
      })
    : undefined;

  if (contentManager) {
    createDownloadManager({
      configuration: { downloadLatestNumberOfItems: config.autoDownloadCount },
      eventBus,
      contentManager,
      downloadContent: videoService.downloadVideo,
    });
  }

  const feedDataProvider = createFeedDataProvider({
    eventBus,
    fetchFeedData: (feedId, options) => fetchFeedData(feedId, `${options.baseUrl}/${feedId}/feed`),
    fetchFeedContent: (feedData, options) =>
      fetchFeedContent(
        feedData,
        (videoId) => `${options.baseUrl}/videos/${encodeURIComponent(videoId)}`,
        config.maximumCompatibility ? 'MP4' : 'HLS',
      ),
  });

  const contentProvider =
    contentManager && config.maximumCompatibility
      ? { contentManager }
      : {
          contentManager,
          streamingProvider: createStreamingProvider({
            configuration: { cacheStreamingUrlTimeToLive: streamingUrlTimeToLive },
            fetchStreamingUrl: videoService.getVideoStreamingUrl,
          }),
        };

  const contentServer = createContentServer({
    configuration: { getContentServerUrl: ({ fileName }) => `/content/${fileName}` },
    eventBus,
    ...contentProvider,
  });

  return createWebServer({
    configuration: { feedApiRoute: '/:feedId/feed', contentApiRoute: '/videos/:contentId' },
    feedGenerator: createFeedGenerator({ feedDataProvider }),
    contentServer,
  });
};

const createAudioFeedServer = () => {
  const eventBus = createEventBus();

  const feedDataProvider = createFeedDataProvider({
    eventBus,
    fetchFeedData: (feedId, options) => fetchFeedData(feedId, `${options.baseUrl}/${feedId}/audio`),
    fetchFeedContent: (feedData, options) =>
      fetchFeedContent(feedData, (videoId) => `${options.baseUrl}/audio/${encodeURIComponent(videoId)}`, 'MP3'),
  });

  const contentServer = createContentServer({
    configuration: { getContentServerUrl: ({ fileName }) => `/content/${fileName}` },
    eventBus,
    streamingProvider: createStreamingProvider({
      configuration: { cacheStreamingUrlTimeToLive: streamingUrlTimeToLive },
      fetchStreamingUrl: videoService.getAudioStreamingUrl,
    }),
  });

  return createWebServer({
    configuration: { feedApiRoute: '/:feedId/audio', contentApiRoute: '/audio/:contentId' },
    feedGenerator: createFeedGenerator({ feedDataProvider }),
    contentServer,
  });
};

const fetchFeedData = async (feedId: string, feedUrl: string): Promise<FeedData | undefined> => {
  const feed = await youtubeService.getFeed(feedId);

  if (!feed) return undefined;

  return {
    feedId: feed.id,
    title: feed.name,
    description: feed.description,
    feedUrl,
    sourceUrl: feed.link,
    imageUrl: feed.imageUrl,
  };
};

const fetchFeedContent = async (
  feedData: FeedData,
  getContentUrl: (videoId: string) => string,
  contentType: FeedContent['contentType'],
): Promise<FeedContent[]> => {
  const videos = await youtubeService.getVideos(feedData.feedId);

  return videos.map((video) => ({
    contentId: video.id,
    title: video.title,
    description: `${video.description}\n\n${video.link}`,
    date: new Date(video.date),
    duration: video.duration,
    contentUrl: getContentUrl(video.id),
    contentType,
    sourceUrl: video.link,
  }));
};

export default { createVideoFeedServer, createAudioFeedServer };
