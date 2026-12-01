import { CreateNoteDto } from '../../server/src/api/dto/note.dto';
import { NoteRecord } from '../../server/src/store/note.store';

export const sampleTextNote: CreateNoteDto = {
  noteType: 'text',
  sourceType: 'user',
  title: '阿里钉钉管理层调整',
  tags: ['互联网', '人事变动'],
  contentMarkdown: '阿里巴巴集团近日宣布钉钉业务负责人调整。',
};

export const sampleVoiceNote: CreateNoteDto = {
  noteType: 'voice',
  sourceType: 'user',
  title: '语音笔记占位标题',
  tags: ['语音'],
  contentMarkdown: '',
  audioPath: '/audio/test.wav',
  transcript: '我觉得新能源汽车行业今年竞争会很激烈。',
};

export const sampleImportedNote: CreateNoteDto = {
  noteType: 'text',
  sourceType: 'import',
  sourceName: '36kr',
  title: '36kr 财经报道',
  tags: ['财经', '行业'],
  contentMarkdown: '近期国内一级市场融资活跃度有所下降。',
  publishedAt: '2026-06-30T00:00:00.000Z',
};

export function createTextNoteDto(title: string, content: string, tags: string[] = []): CreateNoteDto {
  return {
    noteType: 'text',
    sourceType: 'user',
    title,
    tags,
    contentMarkdown: content,
  };
}

export function createVoiceNoteDto(transcript: string): CreateNoteDto {
  return {
    noteType: 'voice',
    sourceType: 'user',
    title: 'voice note',
    tags: ['voice'],
    contentMarkdown: '',
    audioPath: '/audio/voice.wav',
    transcript,
  };
}

export function isActiveNote(note: NoteRecord): boolean {
  return note.status === 'active';
}
