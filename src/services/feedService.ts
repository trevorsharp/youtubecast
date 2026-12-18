import { Podcast } from 'podcast';
import youtubeService from './youtubeService';
import queueService from './queueService';
import cacheService from './cacheService';
import configService from './configService';

const getFeedData = cacheService.withCache(
  { cacheKey: 'feed-data' },
  async (feedId: string, excludeVideos: boolean = false) => {
    if (feedId.startsWith('UC')) {
      return await youtubeService.getChannel(feedId, excludeVideos);
    }

    if (feedId.startsWith('PL') || feedId.startsWith('UU')) {
      return await youtubeService.getPlaylist(feedId, excludeVideos);
    }

    return undefined;
  },
);

const generatePodcastFeed = async (baseUrl: string, feedId: string, isAudioOnly: boolean) => {
  const feedData = await getFeedData(feedId);

  if (!feedData) return undefined;

  const config = await configService.getConfig();

  if (!isAudioOnly) {
    for (const video of feedData.videos.slice(0, config.autoDownloadCount)) {
      await queueService.addVideoToDownloadQueue(video.id);
    }
  }

  const rssFeed = new Podcast({
    title: feedData.name,
    description: feedData.description,
    author: feedData.name,
    feedUrl: `${baseUrl}/${feedId}/feed${getQueryParams(isAudioOnly)}`,
    siteUrl: feedData.link,
    imageUrl: feedData.imageUrl,
  });

  feedData.videos.forEach((video) =>
    rssFeed.addItem({
      title: video.title,
      itunesTitle: video.title,
      description: `${video.description}\n\n${video.link}`,
      date: new Date(video.date),
      enclosure: {
        url: `${baseUrl}/videos/${video.id}${getQueryParams(isAudioOnly)}`,
        type: isAudioOnly ? 'audio/mp3' : 'video/mp4',
      },
      customElements:
        isAudioOnly || config.maximumCompatibility
          ? []
          : [
              {
                'podcast:alternateEnclosure': [
                  { _attr: { type: 'application/x-mpegURL', length: 0 } },
                  { 'podcast:source': { _attr: { uri: `${baseUrl}/videos/${video.id}.m3u8` } } },
                ],
              },
            ],
      url: video.link,
      itunesDuration: video.duration,
    }),
  );

  return rssFeed.buildXml();
};

const getQueryParams = (isAudioOnly: boolean) => {
  if (isAudioOnly) return '?audioOnly';
  return '';
};

export default { getFeedData, generatePodcastFeed };
