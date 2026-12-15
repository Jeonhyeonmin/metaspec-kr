// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// https://astro.build/config
export default defineConfig({
  site: 'https://metaspecdaily.com',
  redirects: { '/posts/news-00f47ef0340497ee': '/posts/counter-strike-2-pgl-singapore-major-final/', '/posts/news-10bf825943c4c35d': '/posts/hp-omnibook-ultra-16-rtx-spark-laptop-review/', '/posts/news-23778f5bae63fc6e': '/posts/cd-projekt-ai-tools-human-developers-witcher/', '/posts/news-59a0f0f2c59e29f4': '/posts/half-life-3-missing-game-awards-again/', '/posts/news-6425b25f87272e39': '/posts/bioshock-remake-ken-levine-feedback/', '/posts/news-7eb94153072f271f': '/posts/queens-domain-devs-legend-of-melda-free-game/', '/posts/news-e37e3cdcc769a786': '/posts/injustice-3-official-reveal-trailer/', '/posts/news-e917de7de6664dbe': '/posts/mandrake-river-objects-overfishing-life-sim/', '/posts/review-2288340': '/posts/ace-combat-8-wings-of-theve-review/', '/posts/review-3384600': '/posts/professor-layton-new-world-of-steam-review/', '/posts/review-4150720': '/posts/pukey-goddess-shot-trick-review/', '/posts/review-4530370': '/posts/football-manager-27-review/', '/posts/review-5099290': '/posts/dub-night-live-review/', '/posts/pc-action-optimization-spec-2026': '/posts/pc-action-optimization-spec-guide/' },
  integrations: [sitemap({ filter: (page) => page.indexOf("/admin/") === -1 && !/\/genre\/.+/.test(new URL(page).pathname) })],
});
