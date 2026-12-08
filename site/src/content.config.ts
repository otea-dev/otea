import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { z } from 'astro/zod';

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      // Set by scripts/docs-source.mjs on a Spanish page whose text is the repo's English one.
      extend: z.object({ untranslated: z.boolean().optional() }),
    }),
  }),
};
