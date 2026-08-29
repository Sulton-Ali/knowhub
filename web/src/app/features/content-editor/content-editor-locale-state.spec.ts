import { describe, expect, it } from 'vitest';

import { resolveLocaleEditorState } from './content-editor-locale-state';

const VALID_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Saved body' }] }],
};

describe('resolveLocaleEditorState', () => {
  it('blocks persist until authoring detail is loaded', () => {
    const state = resolveLocaleEditorState({
      detail: null,
      locale: 'uz',
      sessionCache: null,
    });
    expect(state.canPersist).toBe(false);
  });

  it('hydrates bodyJson from authoring detail instead of empty doc', () => {
    const state = resolveLocaleEditorState({
      detail: {
        id: '01927e1a-0000-7000-8000-000000000001',
        type: 'post',
        status: 'draft',
        categoryId: '01927e1a-0000-7000-8000-000000000002',
        authorId: 'author',
        coverMediaId: null,
        videoProvider: null,
        videoUrl: null,
        videoId: null,
        videoDurationSeconds: null,
        accessLevel: 'public',
        originalLocale: 'uz',
        readingTimeMinutes: null,
        viewCount: 0,
        publishedAt: null,
        createdAt: '2026-08-04T10:00:00Z',
        updatedAt: '2026-08-04T10:00:00Z',
        translations: [
          {
            locale: 'uz',
            title: 'Title',
            slug: 'title',
            summary: null,
            bodyJson: VALID_DOC,
          },
        ],
        latestReview: null,
      },
      locale: 'uz',
      sessionCache: null,
    });

    expect(state.bodyJson).toEqual(VALID_DOC);
    expect(state.canPersist).toBe(true);
  });
});
