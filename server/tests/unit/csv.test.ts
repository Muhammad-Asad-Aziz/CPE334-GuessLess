import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import {
  buildResponsesCsv,
  buildSummaryCsv,
  escapeCsvCell,
} from '../../src/domain/csv';

describe('Pure CSV Builder & Formula-Injection Sanitizer (FR-20, NFR-08)', () => {
  it('neutralizes formula-injection prefixes (=, +, -, @, tab, CR) and quotes RFC 4180 special chars', () => {
    expect(escapeCsvCell('=SUM(1,2)')).toBe('"\'=SUM(1,2)"');
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-cmd')).toBe("'-cmd");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('\t123')).toBe("'\t123");
    expect(escapeCsvCell('\r123')).toBe('"\'\r123"');
    expect(escapeCsvCell('Hello, "World"')).toBe('"Hello, ""World"""');
    expect(escapeCsvCell('Line1\nLine2')).toBe('"Line1\nLine2"');
    expect(escapeCsvCell('สวัสดีครับ')).toBe('สวัสดีครับ');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('builds metadata-only CSV when suppressed (SURVEY_OPEN / BELOW_THRESHOLD)', () => {
    const csv = buildSummaryCsv({
      surveyId: 's-1',
      title: 'Anon Survey',
      status: 'PUBLISHED',
      mode: 'ANONYMOUS',
      totalResponses: 6,
      suppressed: true,
      suppressionReason: 'SURVEY_OPEN',
      countsOnly: false,
      dailyCounts: [{ day: '2026-11-28', count: 6 }],
      questions: [
        {
          questionId: 'q1',
          position: 1,
          text: 'Hidden Question',
          type: 'FREE_TEXT',
          answered: 6,
          answers: ['Secret'],
        },
      ],
    });

    expect(csv).toBe(
      'surveyId,title,mode,status,totalResponses,suppressed,suppressionReason\r\n' +
        's-1,Anon Survey,ANONYMOUS,PUBLISHED,6,true,SURVEY_OPEN\r\n'
    );
  });

  it('builds countsOnly CSV with dailyCounts and zero question rows for filtered anonymous surveys', () => {
    const csv = buildSummaryCsv({
      surveyId: 's-2',
      title: 'Anon Filtered',
      status: 'CLOSED',
      mode: 'ANONYMOUS',
      totalResponses: 6,
      suppressed: false,
      suppressionReason: null,
      countsOnly: true,
      dailyCounts: [
        { day: '2026-11-28', count: 2 },
        { day: '2026-11-29', count: 4 },
      ],
      questions: [],
    });

    expect(csv).toBe(
      'surveyId,title,mode,status,totalResponses,countsOnly,day,count\r\n' +
        's-2,Anon Filtered,ANONYMOUS,CLOSED,6,true,2026-11-28,2\r\n' +
        's-2,Anon Filtered,ANONYMOUS,CLOSED,6,true,2026-11-29,4\r\n'
    );
  });

  it('builds released summary CSV and individual responses CSV with Bangkok ISO timestamps', () => {
    const summaryCsv = buildSummaryCsv({
      surveyId: 's-3',
      title: 'Released',
      status: 'CLOSED',
      mode: 'IDENTIFIED',
      totalResponses: 2,
      suppressed: false,
      suppressionReason: null,
      countsOnly: false,
      dailyCounts: [],
      questions: [
        {
          questionId: 'q1',
          position: 1,
          text: 'Choice',
          type: 'SINGLE_CHOICE',
          answered: 2,
          options: [
            { optionId: 'o1', text: 'Yes', count: 2, percent: 100 },
            { optionId: 'o2', text: 'No', count: 0, percent: 0 },
          ],
        },
        {
          questionId: 'q2',
          position: 2,
          text: 'Rate',
          type: 'RATING',
          answered: 2,
          mean: 4.5,
          distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 1 },
        },
        {
          questionId: 'q3',
          position: 3,
          text: 'Notes',
          type: 'FREE_TEXT',
          answered: 1,
          answers: ['=SUM(1,2)'],
        },
      ],
    });

    expect(summaryCsv).toContain('questionPosition,questionType,questionText,answered,optionOrMetric,countOrValue,percent,freeTextAnswers\r\n');
    expect(summaryCsv).toContain('1,SINGLE_CHOICE,Choice,2,Yes,2,100.0,\r\n');
    expect(summaryCsv).toContain('2,RATING,Rate,2,mean,4.50,,\r\n');
    expect(summaryCsv).toContain('3,FREE_TEXT,Notes,1,free_text,1,,"\\\'=SUM(1,2)"'.replace('\\\'', "'"));

    const respCsv = buildResponsesCsv({
      questions: [
        { id: 'q1', position: 1, text: 'Topics', type: 'MULTIPLE_CHOICE' },
        { id: 'q2', position: 2, text: 'Score', type: 'RATING' },
      ],
      responses: [
        {
          responseId: 'r1',
          respondentDisplayName: 'Alice',
          submittedAt: new Date('2026-11-28T17:30:00.000Z'),
          answers: [
            { questionId: 'q1', selectedOptionTexts: ['A', 'B'], rating: null, textValue: null },
            { questionId: 'q2', selectedOptionTexts: [], rating: 5, textValue: null },
          ],
        },
      ],
    });

    expect(respCsv).toBe(
      'responseId,respondentDisplayName,submittedAt,Q1: Topics,Q2: Score\r\n' +
        'r1,Alice,2026-11-29T00:30:00+07:00,A; B,5\r\n'
    );
  });

  it('has zero database, Express, HTTP, or config imports in server/src/domain/csv.ts', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../src/domain/csv.ts'),
      'utf8'
    );

    expect(source).not.toMatch(/@prisma\/client/);
    expect(source).not.toMatch(/from\s+['"][^'"]*prisma['"]/);
    expect(source).not.toMatch(/from\s+['"]express['"]/);
    expect(source).not.toMatch(/from\s+['"]node:http['"]|from\s+['"]http['"]/);
    expect(source).not.toMatch(/from\s+['"][^'"]*config[^'"]*['"]/);
  });
});
