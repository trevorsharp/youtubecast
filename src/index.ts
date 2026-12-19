import createRouter from './router';
import feedService from './services/feedService';
import startupService from './services/startupService';

await startupService.startApplication();

const router = createRouter(await feedService.createVideoFeedServer(), feedService.createAudioFeedServer());

Bun.serve({
  port: 3001,
  fetch: router.fetch,
  idleTimeout: 120,
});

console.log('YouTubeCast server is up and running');
