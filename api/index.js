// Vercel Function: every /api/* request goes through the same handler the
// local server uses. Static files are served by Vercel from public/.
import { createApp } from "../dist/server.js";

const app = createApp({ trustProxy: true });

export default function handler(request, response) {
  return app(request, response);
}
