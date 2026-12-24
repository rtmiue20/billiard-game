import type http from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import { attachPoolServer } from './server/poolServer';

function poolMultiplayerPlugin(): Plugin {
  return {
    name: 'pool-multiplayer-server',
    configureServer(server) {
      if (!server.httpServer) return;
      const controller = attachPoolServer(server.httpServer as http.Server);
      server.middlewares.use((req, res, next) => {
        if (controller.handleApiRequest(req, res)) return;
        next();
      });
      server.httpServer.once('close', () => controller.close());
    },
    configurePreviewServer(server) {
      if (!server.httpServer) return;
      const controller = attachPoolServer(server.httpServer as http.Server);
      server.middlewares.use((req, res, next) => {
        if (controller.handleApiRequest(req, res)) return;
        next();
      });
      server.httpServer.once('close', () => controller.close());
    },
  };
}

export default defineConfig({
  plugins: [poolMultiplayerPlugin()],
  server: {
    port: 5173,
    open: false,
  },
});
