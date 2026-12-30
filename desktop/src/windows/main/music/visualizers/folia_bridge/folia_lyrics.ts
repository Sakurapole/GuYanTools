import type { MusicLyricLine } from '@/contracts/music';
import type { Line, Word } from '../folia/types';

const DEFAULT_LINE_DURATION_S = 4;
const MIN_LINE_DURATION_S = 0.08;

/** Convert GuYanTools lyric lines into Folia's Line[] format with inferred end times. */
export function toFoliaLines(lines: readonly MusicLyricLine[], durationSeconds: number): Line[] {
  const validDuration =
    Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : null;

  return lines.map((line, index) => {
    const startTime = Number.isFinite(line.startTime) ? line.startTime : 0;

    let inferredEnd: number;
    if (typeof line.endTime === 'number' && Number.isFinite(line.endTime)) {
      inferredEnd = line.endTime;
    } else {
      const nextLine = findNextPrimaryLine(lines, index + 1);
      if (nextLine && Number.isFinite(nextLine.startTime) && nextLine.startTime > startTime) {
        inferredEnd = nextLine.startTime;
      } else if (validDuration !== null && validDuration > startTime) {
        inferredEnd = Math.min(validDuration, startTime + DEFAULT_LINE_DURATION_S + 2);
      } else {
        inferredEnd = startTime + DEFAULT_LINE_DURATION_S;
      }
    }

    const endTime = Math.max(startTime + MIN_LINE_DURATION_S, inferredEnd);
    const words = toFoliaWords(line, startTime, endTime);

    const foliaLine: Line = {
      id: `line-${index}-${Math.round(startTime * 1000)}`,
      startTime,
      endTime,
      fullText: line.fullText,
      words,
    };

    if (line.translation) {
      foliaLine.translation = line.translation;
    }
    if (line.romanization) {
      foliaLine.romanization = line.romanization;
    }
    if (line.background) {
      foliaLine.songPart = 'background';
    }

    return foliaLine;
  });
}

function findNextPrimaryLine(
  lines: readonly MusicLyricLine[],
  fromIndex: number
): MusicLyricLine | undefined {
  for (let i = fromIndex; i < lines.length; i += 1) {
    if (!lines[i].background) {
      return lines[i];
    }
  }
  return lines[fromIndex];
}

function toFoliaWords(line: MusicLyricLine, startTime: number, endTime: number): Word[] {
  if (!line.words || line.words.length === 0) {
    return [];
  }

  return line.words
    .filter((word) => word.text.length > 0)
    .map((word) => {
      const ws = Number.isFinite(word.startTime) ? word.startTime : startTime;
      const we =
        typeof word.endTime === 'number' && Number.isFinite(word.endTime)
          ? Math.max(ws + 0.01, word.endTime)
          : Math.max(ws + 0.01, endTime);
      return {
        text: word.text,
        startTime: ws,
        endTime: we,
      };
    });
}
