import { DiffProcessor } from './diff.processor';

describe('DiffProcessor', () => {
  const processor = new DiffProcessor();

  it('maps added lines to new-file line numbers and separates hunks', () => {
    const diff = [
      'diff --git a/src/example.ts b/src/example.ts',
      'index 123..456 100644',
      '--- a/src/example.ts',
      '+++ b/src/example.ts',
      '@@ -1,3 +1,4 @@',
      ' const first = 1;',
      '+const added = 2;',
      ' const last = 3;',
      '@@ -20,2 +21,3 @@',
      ' existing();',
      '+addedAgain();',
      ' done();'
    ].join('\n');

    expect(processor.process(diff)).toEqual([
      {
        filePath: 'src/example.ts',
        patch: '@@ -1,3 +1,4 @@\n const first = 1;\n+const added = 2;\n const last = 3;',
        changedLines: [2]
      },
      {
        filePath: 'src/example.ts',
        patch: '@@ -20,2 +21,3 @@\n existing();\n+addedAgain();\n done();',
        changedLines: [22]
      }
    ]);
  });

  it('filters generated and configured files', () => {
    const diff = [
      'diff --git a/package-lock.json b/package-lock.json',
      '--- a/package-lock.json',
      '+++ b/package-lock.json',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/generated/output.ts b/generated/output.ts',
      '--- a/generated/output.ts',
      '+++ b/generated/output.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new'
    ].join('\n');

    expect(processor.process(diff, ['generated/**'])).toEqual([]);
  });
});
