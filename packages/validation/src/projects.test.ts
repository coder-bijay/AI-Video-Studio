import { describe, expect, it } from 'vitest';
import { createProjectSchema, listProjectsQuerySchema, updateProjectSchema } from './projects.js';

describe('createProjectSchema', () => {
  it('applies defaults for a minimal generic project', () => {
    expect(createProjectSchema.parse({ name: ' Cat Facts ', category: 'ANIMALS_NATURE' })).toEqual({
      name: 'Cat Facts',
      category: 'ANIMALS_NATURE',
      description: '',
      audienceProfileId: null,
      defaultLanguage: 'en',
      languages: ['en'],
      visualStyle: '',
      settings: {},
    });
  });

  it('dedupes languages and requires the default language to be included', () => {
    expect(
      createProjectSchema.parse({
        name: 'x',
        category: 'OTHER',
        languages: ['ne', 'ne', 'en'],
        defaultLanguage: 'ne',
      }).languages,
    ).toEqual(['ne', 'en']);
    expect(
      createProjectSchema.safeParse({
        name: 'x',
        category: 'OTHER',
        languages: ['en'],
        defaultLanguage: 'ne',
      }).success,
    ).toBe(false);
  });

  it('rejects unknown categories, languages and settings keys', () => {
    expect(createProjectSchema.safeParse({ name: 'x', category: 'MOTORCYCLES' }).success).toBe(
      false,
    );
    expect(
      createProjectSchema.safeParse({ name: 'x', category: 'OTHER', languages: ['fr'] }).success,
    ).toBe(false);
    expect(
      createProjectSchema.safeParse({
        name: 'x',
        category: 'OTHER',
        settings: { skipVerification: true },
      }).success,
    ).toBe(false);
  });
});

describe('updateProjectSchema', () => {
  it('rejects empty updates', () => {
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
  });
});

describe('listProjectsQuerySchema', () => {
  it('defaults to active projects', () => {
    expect(listProjectsQuerySchema.parse({})).toMatchObject({
      status: 'ACTIVE',
      page: 1,
      pageSize: 20,
    });
  });
});
