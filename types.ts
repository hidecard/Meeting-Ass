
export interface TranscriptionChunk {
  text: string;
  speaker: string;
  timestamp: Date;
}

export interface MeetingSummary {
  title: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  recommendations: string[];
  tags: string[];
  sentiment: string;
}

export enum MeetingStatus {
  IDLE = 'IDLE',
  RECORDING = 'RECORDING',
  PROCESSING = 'PROCESSING',
  FINISHED = 'FINISHED'
}

export type SummaryStyle = 'standard' | 'detailed';
