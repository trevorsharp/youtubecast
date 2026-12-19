import { Hono, type Context } from 'hono';
import { serveStatic } from 'hono/bun';
import type { WebServer } from 'podcast-feeds';
import env from './env';
import searchService from './services/searchService';
import youtubeService from './services/youtubeService';

const createRouter = (...feedServers: WebServer[]) => {
  const router = new Hono();
  router.get('/', serveStatic({ path: `${env.UI_FOLDER_PATH}/index.html` }));
  router.get('/favicon.ico', serveStatic({ path: `${env.UI_FOLDER_PATH}/favicon.ico` }));
  router.get('/robots.txt', serveStatic({ path: `${env.UI_FOLDER_PATH}/robots.txt` }));
  router.get('/assets/*', serveStatic({ root: `${env.UI_FOLDER_PATH}` }));

  router.get('/api/search/:searchText', async (context) => {
    const { searchText } = context.req.param();

    const searchResult = await searchService.searchChannels(searchText);

    if (!searchResult) {
      return context.text('Server Error - Could not find channel or playlist', 500);
    }

    const feed = await youtubeService.getFeed(searchResult);

    return context.json(feed);
  });

  router.get('/:feedId/feed', async (context, next) => {
    if (!isAudioOnly(context)) return await next();

    return context.redirect(`/${encodeURIComponent(context.req.param('feedId'))}/audio`, 301);
  });

  router.get('/videos/:videoId', async (context, next) => {
    const videoIdParam = context.req.param('videoId');
    const videoId = videoIdParam.replace(/\.(m3u8|mp4)$/i, '');

    if (isAudioOnly(context)) return context.redirect(`/audio/${encodeURIComponent(videoId)}`, 301);

    if (videoId !== videoIdParam) return context.redirect(`/videos/${encodeURIComponent(videoId)}`, 301);

    return await next();
  });

  feedServers.forEach((feedServer) => router.route('/', feedServer));

  router.get('/*', serveStatic({ path: `${env.UI_FOLDER_PATH}/index.html` }));

  return router;
};

const isAudioOnly = (context: Context) => {
  const audioOnly = context.req.query('audioOnly');
  return audioOnly !== undefined && audioOnly !== 'false';
};

export default createRouter;
