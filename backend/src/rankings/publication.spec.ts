import { Edition } from '../editions/edition.schema';
import { galaPublication, publication } from './publication';

describe('ranking publication', () => {
  const start = Date.parse('2026-11-10T12:00:00Z');
  const edition = {
    status: 'closed',
    closedAt: new Date(start),
    finalRanking: {
      entries: [
        { position: 1 },
        { position: 2 },
        { position: 2 },
        { position: 4 },
        ...Array.from({ length: 9 }, (_, index) => ({ position: index + 5 })),
      ],
    },
  } as Edition;

  it('publishes the active edition while keeping global totals private', () => {
    expect(publication(null, start).state).toBe('hidden');
    expect(publication({ ...edition, status: 'open' }, start)).toEqual({
      state: 'published',
      positions: [],
      nextRevealAt: null,
    });
  });

  it('reveals five positions immediately and five more at thirty minutes', () => {
    expect(publication(edition, start)).toMatchObject({
      state: 'revealing',
      positions: [13, 12, 11, 10, 9],
      nextRevealAt: '2026-11-10T12:30:00.000Z',
    });
    expect(publication(edition, start + 30 * 60000 - 1).positions).toEqual([
      13, 12, 11, 10, 9,
    ]);
    expect(publication(edition, start + 30 * 60000).positions).toEqual([
      13, 12, 11, 10, 9, 8, 7, 6, 5, 4,
    ]);
  });

  it('publishes a short ranking immediately without splitting ties', () => {
    const short = {
      ...edition,
      finalRanking: {
        ...edition.finalRanking!,
        entries: edition.finalRanking!.entries.slice(0, 4),
      },
    };
    expect(publication(short, start)).toEqual({
      state: 'published',
      positions: [4, 2, 1],
      nextRevealAt: null,
    });
  });

  it('publishes the winners last and stays published after a restart', () => {
    expect(publication(edition, start + 60 * 60000)).toEqual({
      state: 'published',
      positions: [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 2, 1],
      nextRevealAt: null,
    });
    expect(publication(edition, start + 86400000).state).toBe('published');
  });
});

describe('four-participant gala', () => {
  const start = Date.parse('2026-12-10T12:00:00Z');
  const edition = {
    status: 'closed',
    closedAt: new Date(start),
    revealStartedAt: new Date(start),
    revealIntervalSeconds: 10,
    revealBatchSize: 4,
    finalRanking: {
      entries: Array.from({ length: 24 }, (_, i) => ({
        id: String(i + 1),
        position: i === 20 ? 20 : i + 1,
      })),
    },
  } as Edition;

  it.each([0, 1, 2, 3, 4, 5])(
    'unlocks batch %i at the saved boundary',
    (index) => {
      const result = galaPublication(edition, start + index * 10000);
      expect(result.totalBatches).toBe(6);
      expect(result.currentBatch).toBe(index + 1);
      expect(result.revealedCount).toBe((index + 1) * 4);
      expect(result.entries[0].slot).toBe(21 - index * 4);
      expect(result.entries.at(-1)?.slot).toBe(24);
      expect(result.state).toBe(index === 5 ? 'published' : 'revealing');
      expect(
        galaPublication(edition, start + index * 10000 - 1).currentBatch,
      ).toBe(index);
      expect(result.nextRevealAt).toBe(
        index === 5
          ? null
          : new Date(start + (index + 1) * 10000).toISOString(),
      );
    },
  );

  it('does not release another participant tied at the batch boundary', () => {
    const result = galaPublication(edition, start);
    expect(result.entries.map(({ entry }) => entry.id)).toEqual([
      '21',
      '22',
      '23',
      '24',
    ]);
    expect(result.entries[0].entry.position).toBe(20);
    expect(result.nextPositions).toEqual([20, 17]);
  });
});

it('releases all five finalists in the last batch of a 25-person gala', () => {
  const start = Date.parse('2026-12-10T12:00:00Z');
  const edition = {
    status: 'closed',
    revealStartedAt: new Date(start),
    revealIntervalSeconds: 60,
    finalRanking: {
      entries: Array.from({ length: 25 }, (_, index) => ({
        position: index + 1,
      })),
    },
  } as Edition;
  expect(galaPublication(edition, start)).toMatchObject({
    totalBatches: 5,
    currentBatch: 1,
    revealedCount: 5,
  });
  const before = galaPublication(edition, start + 239999);
  expect(before.revealedCount).toBe(20);
  expect(before.nextPositions).toEqual([5, 1]);
  expect(galaPublication(edition, start + 240000)).toMatchObject({
    state: 'published',
    currentBatch: 5,
    revealedCount: 25,
  });
  expect(publication(edition, start + 264999).state).toBe('revealing');
  expect(publication(edition, start + 265000).state).toBe('published');
});

it('keeps the first five together in a 25-person edition closed with four per batch', () => {
  const start = Date.parse('2026-12-10T12:00:00Z');
  const edition = {
    status: 'closed',
    revealStartedAt: new Date(start),
    revealIntervalSeconds: 60,
    revealBatchSize: 4,
    finalRanking: {
      entries: Array.from({ length: 25 }, (_, index) => ({
        position: index + 1,
      })),
    },
  } as Edition;
  expect(galaPublication(edition, start)).toMatchObject({
    totalBatches: 6,
    currentBatch: 1,
    revealedCount: 4,
  });
  const before = galaPublication(edition, start + 299999);
  expect(before.revealedCount).toBe(20);
  expect(before.nextPositions).toEqual([5, 1]);
  const final = galaPublication(edition, start + 300000);
  expect(final.revealedCount).toBe(25);
  expect(final.entries.slice(0, 5).map(({ slot }) => slot)).toEqual([
    1, 2, 3, 4, 5,
  ]);
  expect(final.nextRevealAt).toBeNull();
});
