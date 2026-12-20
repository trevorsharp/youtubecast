import { $ } from 'bun';
import { z } from 'zod';

import { config } from './config';

const COOKIES_FILE_PATH = './config/cookies.txt';
const MAX_STREAMING_URL_WAIT_TIME = 30 * 1000;

const HLS_VIDEO_FORMAT = 'best[protocol^=m3u8][vcodec^=avc1][acodec^=mp4a][height<=1080]';
const MP4_VIDEO_FORMAT = 'best[ext=mp4][vcodec^=avc1][acodec^=mp4a][height<=1080]';
const AUDIO_FORMAT = 'bestaudio[acodec^=mp4a][vcodec=none]';

export const ytDlpOptions = [
  '--js-runtimes=node',
  '--remote-components=ejs:github',
  ...((await Bun.file(COOKIES_FILE_PATH).exists()) ? [`--cookies=${COOKIES_FILE_PATH}`] : []),
];

export const videoExtractorOption = '--extractor-args=youtube:player_client=default,web_safari';

export const getVideoLink = (videoId: string) => `https://youtu.be/${videoId}`;

const durationUnitsInSeconds = { H: 60 * 60, M: 60, S: 1 };

const parseDuration = (duration: string) =>
  [...duration.matchAll(/(\d+)([HMS])/g)].reduce(
    (total, [, value, unit]) =>
      total + Number(value) * durationUnitsInSeconds[unit as keyof typeof durationUnitsInSeconds],
    0,
  );

const thumbnailSchema = z.object({ url: z.url() });

const channelSchema = z.object({
  id: z.string(),
  snippet: z.object({
    title: z.string(),
    description: z.string(),
    thumbnails: z.object({
      default: thumbnailSchema,
      high: thumbnailSchema.optional(),
      maxres: thumbnailSchema.optional(),
    }),
  }),
});

const playlistSchema = z.object({
  id: z.string(),
  snippet: z.object({
    title: z.string(),
    description: z.string(),
    channelId: z.string(),
  }),
});

const playlistItemSchema = z.object({
  snippet: z.object({
    publishedAt: z.coerce.date(),
    resourceId: z.object({ videoId: z.string() }),
  }),
});

const videoSchema = z.object({
  id: z.string(),
  snippet: z.object({
    title: z.string(),
    description: z.string(),
    publishedAt: z.coerce.date(),
    liveBroadcastContent: z.string(),
  }),
  contentDetails: z.object({
    duration: z.string().transform(parseDuration),
  }),
  status: z.object({
    uploadStatus: z.string(),
    privacyStatus: z.string(),
  }),
});

const streamingInfoSchema = z.object({
  url: z.url(),
  available_at: z.number().optional(),
});

const fetchFromYoutubeApi = <TItemSchema extends z.ZodType>(
  resource: string,
  parameters: Record<string, string>,
  itemSchema: TItemSchema,
) =>
  fetch(
    `https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams({ ...parameters, key: config.youtubeApiKey })}`,
  )
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`YouTube API request failed (${resource}) - ${await response.text()}`);
      }

      return response.json();
    })
    .then((data) => z.object({ items: z.array(itemSchema).default([]) }).parse(data).items)
    .catch((error) => {
      console.error(error);
      return [];
    });

export const getFeed = async (feedId: string) => {
  if (feedId.startsWith('UC')) {
    return await getChannel(feedId);
  }

  if (feedId.startsWith('PL') || feedId.startsWith('UU')) {
    return await getPlaylist(feedId);
  }

  return undefined;
};

const getChannel = async (channelId: string) => {
  const [channel] = await fetchFromYoutubeApi('channels', { part: 'snippet', id: channelId }, channelSchema);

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

const getPlaylist = async (playlistId: string) => {
  const [playlist] = await fetchFromYoutubeApi('playlists', { part: 'snippet', id: playlistId }, playlistSchema);
  const channel = playlist ? await getChannel(playlist.snippet.channelId) : undefined;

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

export const getVideos = async (feedId: string) => {
  const playlistItems = await fetchFromYoutubeApi(
    'playlistItems',
    { part: 'snippet', maxResults: '50', playlistId: feedId.replace(/^UC/, 'UU') },
    playlistItemSchema,
  );

  if (playlistItems.length === 0) {
    return [];
  }

  const videos = await fetchFromYoutubeApi(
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
};

const fetchStreamingInfo = (videoId: string, options: string[]) =>
  $`yt-dlp --quiet --print ${'%(.{url,available_at})j'} ${ytDlpOptions} ${options} ${getVideoLink(videoId)}`
    .json()
    .then((data) => streamingInfoSchema.parse(data));

const getStreamingUrl = async (videoId: string, options: string[]) => {
  const streamingInfo = await fetchStreamingInfo(videoId, options)
    .catch(() => fetchStreamingInfo(videoId, options))
    .catch((error) => {
      console.error(`Failed to get streaming URL (${videoId}) - ${error.info?.stderr ?? error}`);
      return undefined;
    });

  if (!streamingInfo) {
    return undefined;
  }

  const waitTime = (streamingInfo.available_at ?? 0) * 1000 - Date.now();

  if (waitTime > MAX_STREAMING_URL_WAIT_TIME) {
    return undefined;
  }

  if (waitTime > 0) {
    await Bun.sleep(waitTime);
  }

  return streamingInfo.url;
};

export const getVideoStreamingUrl = (videoId: string) =>
  getStreamingUrl(videoId, [`--format=${HLS_VIDEO_FORMAT}/${MP4_VIDEO_FORMAT}`, videoExtractorOption]);

export const getAudioStreamingUrl = (videoId: string) => getStreamingUrl(videoId, [`--format=${AUDIO_FORMAT}`]);
