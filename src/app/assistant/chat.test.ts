import { describe, expect, it, vi } from 'vitest';
import { failureNote } from './chat';
import { t } from '../i18n';

// navigation is not part of these tests
vi.mock('../router', () => ({ openPage: vi.fn(), activeRoute: () => ({ name: 'home' }) }));

describe('a failed turn', () => {
  it('says the context window is full instead of the service error, with a way to start over', () => {
    const note = failureNote({
      ok: false,
      error: 'Context window limit reached.',
      code: 'context',
      status: 400,
    });
    expect(note).toMatchObject({
      kind: 'note',
      text: t('assistant.contextFull'),
      tone: 'error',
      newChat: true,
    });
  });

  it('names the context window for a bare 502 from a model on this computer', () => {
    const note = failureNote({
      ok: false,
      error: 'The service returned an error (502).',
      code: 'contextLikely',
      status: 502,
    });
    expect(note).toMatchObject({ kind: 'note', tone: 'error', newChat: true });
    expect(note.kind === 'note' && note.text).toBe(t('assistant.contextLikely', { status: '502' }));
    expect(note.kind === 'note' && note.text).toContain('502');
    expect(note.kind === 'note' && note.text).not.toContain('{status}');
  });

  it('keeps any other error as the service gave it', () => {
    const note = failureNote({ ok: false, error: 'The API key was not accepted.', code: null, status: 401 });
    expect(note).toMatchObject({ kind: 'note', text: 'The API key was not accepted.', tone: 'error' });
    expect(note.kind === 'note' && note.newChat).toBeFalsy();
  });
});
