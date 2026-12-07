// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  // The live URL (used for link previews and canonical links): the Cloudflare
  // Pages project's address. Change it if the site ever moves.
  site: 'https://bakingbad.pages.dev',
  trailingSlash: 'ignore',
  build: { format: 'directory' },
});
