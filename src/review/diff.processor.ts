import { Injectable } from '@nestjs/common';
import { DiffChunk } from './review.types';

const DEFAULT_IGNORES = [
  '**/*lock*',
  '*.min.js',
  '*.min.css',
  '*.map',
  'dist/**',
  'build/**',
  'coverage/**',
  'vendor/**'
];

@Injectable()
export class DiffProcessor {
  process(diff: string, configuredIgnores: string[] = []): DiffChunk[] {
    const ignored = [...DEFAULT_IGNORES, ...configuredIgnores];
    const chunks: DiffChunk[] = [];
    let filePath: string | undefined;
    let currentLines: string[] = [];
    let changedLines: number[] = [];
    let newLine = 0;

    const flush = (): void => {
      if (filePath && currentLines.length > 0 && changedLines.length > 0) {
        chunks.push({ filePath, patch: currentLines.join('\n'), changedLines });
      }
      currentLines = [];
      changedLines = [];
    };

    for (const line of diff.split(/\r?\n/)) {
      if (line.startsWith('diff --git ')) {
        flush();
        const match = /^diff --git a\/.+ b\/(.+)$/.exec(line);
        filePath = match?.[1];
        continue;
      }

      if (!filePath) {
        continue;
      }
      const currentFilePath = filePath;
      if (ignored.some((pattern) => this.matches(pattern, currentFilePath))) {
        continue;
      }

      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) {
        flush();
        currentLines.push(line);
        newLine = Number(hunk[1]);
        continue;
      }

      if (!currentLines.length) {
        continue;
      }

      if (line.startsWith('+++') || line.startsWith('---')) {
        continue;
      }
      if (line.startsWith('+')) {
        changedLines.push(newLine);
        currentLines.push(line);
        newLine++;
      } else if (line.startsWith(' ')) {
        currentLines.push(line);
        newLine++;
      } else if (line.startsWith('-')) {
        currentLines.push(line);
      } else if (line.startsWith('\\')) {
        currentLines.push(line);
      }
    }

    flush();
    return chunks;
  }

  private matches(pattern: string, path: string): boolean {
    let expression = '^';
    for (let index = 0; index < pattern.length; index++) {
      const character = pattern[index];
      if (character === '*' && pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') {
          expression += '(?:.*/)?';
          index += 2;
        } else {
          expression += '.*';
          index++;
        }
      } else if (character === '*') {
        expression += '[^/]*';
      } else if (character === '?') {
        expression += '[^/]';
      } else {
        expression += character.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      }
    }
    return new RegExp(`${expression}$`).test(path);
  }
}
