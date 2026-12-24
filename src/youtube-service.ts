import { withCache } from 'podcast-feeds';
import { z } from 'zod';

import { config } from './config';
import { channelSchema, playlistItemSchema, playlistSchema, videoSchema } from './youtube-schemas';

export const getVideoLink = (videoId: string) => `https://youtu.be/${videoId}`;

const fetchFromYouTubeApi = <TItemSchema extends z.ZodType>(
  resource: string,
  parameters: Record<string, string>,
  itemSchema: TItemSchema,
) =>
  fetch(`https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams(parameters)}`, {
    headers: { 'X-Goog-Api-Key': config.youtubeApiKey },
  })
    .then(async (response) => {
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error.message);
      }

      return data;
    })
    .then((data) => z.object({ items: z.array(itemSchema).default([]) }).parse(data).items)
    .catch((error) => {
      console.error(`YouTube API request failed (${resource}) - ${error.message}`);
      return [];
    });

const cacheOptions = { cacheKey: (feedId: string) => feedId, timeToLive: config.cacheTimeToLive };

export const fetchFeed = withCache(cacheOptions, async (feedId: string) => {
  if (feedId.startsWith('UC')) {
    return await fetchChannel(feedId);
  }

  if (feedId.startsWith('PL') || feedId.startsWith('UU')) {
    return await fetchPlaylist(feedId);
  }

  return undefined;
});

const fetchChannel = async (channelId: string) => {
  const [channel] = await fetchFromYouTubeApi('channels', { part: 'snippet', id: channelId }, channelSchema);

  if (!channel) {
    return undefined;
  }

  const { title, description, thumbnails } = channel.snippet;

  return {
    id: channel.id,
    name: title,
    description,
    imageUrl: (thumbnails.maxres ?? thumbnails.high ?? thumbnails.default).url,
    link: `https://youtube.com/channel/${channel.id}`,
  };
};

const fetchPlaylist = async (playlistId: string) => {
  const [playlist] = await fetchFromYouTubeApi('playlists', { part: 'snippet', id: playlistId }, playlistSchema);
  const channel = playlist ? await fetchChannel(playlist.snippet.channelId) : undefined;

  if (!playlist || !channel) {
    return undefined;
  }

  return {
    id: playlist.id,
    name: playlist.id.startsWith('UU') ? `${channel.name} (Members-Only)` : playlist.snippet.title,
    description: playlist.snippet.description,
    imageUrl: channel.imageUrl,
    link: `https://youtube.com/playlist?list=${playlist.id}`,
  };
};

export const fetchVideosForFeed = withCache(cacheOptions, async (feedId: string) => {
  const playlistItems = await fetchFromYouTubeApi(
    'playlistItems',
    { part: 'snippet', maxResults: '50', playlistId: feedId.replace(/^UC/, 'UU') },
    playlistItemSchema,
  );

  if (playlistItems.length === 0) {
    return [];
  }

  const videos = await fetchFromYouTubeApi(
    'videos',
    {
      part: 'snippet,contentDetails,status',
      id: playlistItems.map(({ snippet }) => snippet.resourceId.videoId).join(','),
    },
    videoSchema,
  );

  return videos
    .filter(
      ({ snippet, contentDetails, status }) =>
        status.uploadStatus === 'processed' &&
        status.privacyStatus !== 'private' &&
        snippet.liveBroadcastContent === 'none' &&
        contentDetails.duration >= config.minimumVideoDuration,
    )
    .map((video) => {
      const addedToPlaylistAt = playlistItems.find(({ snippet }) => snippet.resourceId.videoId === video.id)?.snippet
        .publishedAt;

      return {
        id: video.id,
        title: video.snippet.title,
        description: video.snippet.description,
        duration: video.contentDetails.duration,
        date:
          addedToPlaylistAt && addedToPlaylistAt > video.snippet.publishedAt
            ? addedToPlaylistAt
            : video.snippet.publishedAt,
        link: getVideoLink(video.id),
      };
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime());
});
