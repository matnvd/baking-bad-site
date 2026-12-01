import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { ALLERGENS } from './lib/allergens';

// One YAML file per event in src/content/events/. The filename is the event's
// id (e.g. 2026-11-18-mini-bundt-cakes) and also keys its photos in
// src/data/photos.json.
const events = defineCollection({
  loader: glob({ pattern: '**/*.yaml', base: './src/content/events' }),
  schema: z.object({
    title: z.string(),
    // YYYY-MM-DD (Princeton local date). YAML turns a bare date into a Date at
    // UTC midnight, so normalize that back to the plain string.
    date: z.union([z.iso.date(), z.date().transform((d) => d.toISOString().slice(0, 10))]),
    time: z
      .string()
      .regex(/^\d{2}:\d{2}$/, 'use 24h HH:mm, e.g. 19:00')
      .optional(), // omit while the time is TBA
    endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    location: z.string().optional(), // omit while TBA
    kind: z.enum(['bake-night', 'collab', 'special']),
    partner: z.string().optional(), // collab partner org, full name
    partnerShort: z.string().optional(), // e.g. "CLA" → shown as "BB × CLA"
    bake: z.string().optional(), // what we made
    blurb: z.string().optional(),
    allergens: z.array(z.enum(ALLERGENS)).optional(), // in the recipe
    mayContain: z.array(z.enum(ALLERGENS)).optional(), // depends on a packaged ingredient's brand
    album: z.url().optional(), // link to the full photo album, if it's public
    // opensAt: when sign-ups drop; the home page counts down to it.
    // capacity: for Phase 2, not used yet.
    signup: z
      .object({
        opensAt: z.iso.datetime({ offset: true }),
        capacity: z.number().int().positive().optional(),
      })
      .optional(),
  }),
});

// One YAML file per night in src/content/recipes/, named exactly like the
// event's file. A night can have several recipes. See README, "Add a recipe".
const lists = z.array(z.object({ group: z.string().optional(), items: z.array(z.string()).min(1) })).min(1);
const recipes = defineCollection({
  loader: glob({ pattern: '**/*.yaml', base: './src/content/recipes' }),
  schema: z.object({
    recipes: z
      .array(
        z.object({
          title: z.string(),
          intro: z.string().optional(),
          makes: z.string().optional(),
          prep: z.string().optional(),
          bake: z.string().optional(), // time + temperature
          source: z.string().optional(), // shown as "Adapted from …"
          note: z.string().optional(),
          ingredients: lists,
          steps: lists,
        }),
      )
      .min(1),
  }),
});

export const collections = { events, recipes };
