import { Ranking } from './models/ranking.model';
import { playerStats } from './player-stats';
import { EventStatus } from '../events/schemas/event.schema';
import { RankingSnapshotsService } from './snapshots/ranking-snapshots.service';
import { Types } from 'mongoose';

function event(id: string, points: number | null) {
  const rows = [
    { id: 'b', name: 'B', points: 5 },
    ...(points === null ? [] : [{ id: 'a', name: 'A', points }]),
  ];
  return {
    key: id,
    revision: 1,
    event: { id, name: id, editionId: 'season', startDate: new Date() },
    eventRanking: Ranking.from(rows, 5 + (points ?? 0), {
      id,
      status: EventStatus.CLOSED,
    }),
  };
}
it('keeps zeroes, skips absences and shares tied places', () => {
  const stats = playerStats('a', [
    event('1', null),
    event('2', 0),
    event('3', 5),
  ]);
  expect(stats.history.map((e) => e.points)).toEqual([0, 5]);
  expect(stats.summary).toMatchObject({
    events: 2,
    average: 2.5,
    wins: 1,
    podiums: 2,
    record: 5,
    averagePosition: 1.5,
    rank: 2,
  });
  expect(stats.worst?.id).toBe('2');
  expect(stats.comparisons).toContainEqual({
    key: 'points',
    value: 5,
    mean: 15,
    max: 15,
    rank: 2,
  });
});
it('joins played events while keeping the latest overall rank and attendance', () => {
  const stats = playerStats('a', [
    event('1', 10),
    event('2', null),
    event('3', 6),
    event('4', null),
  ]);
  expect(stats.history.map((row) => row.id)).toEqual(['1', '3']);
  expect(stats.history.map((row) => row.accumulated)).toEqual([10, 16]);
  expect(stats.history.at(-1)?.rank).toBe(1);
  expect(stats.summary).toMatchObject({ participation: 50, rank: 2 });
});
it('handles no participation and a single performance', () => {
  const none = playerStats('a', [event('1', null)]);
  expect(none.history).toEqual([]);
  expect(none.summary).toMatchObject({ rank: null, record: null, average: 0 });
  expect(none.best).toBeNull();
  expect(none.worst).toBeNull();
  const one = playerStats('a', [event('1', 5)]);
  expect(one.best).toEqual(one.worst);
  expect(one.summary.rank).toBe(1);
  expect(playerStats('a', []).summary.participation).toBe(0);
});
it('selects only non-blank allocations for the recipient and strips ballot metadata', async () => {
  const aggregate = jest
    .fn()
    .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
  const service = Object.create(RankingSnapshotsService.prototype, {
    votes: { value: { aggregate } },
  }) as RankingSnapshotsService;
  const id = new Types.ObjectId();
  const key = new Types.ObjectId();
  await service.playerComments(id.toString(), [key.toString()]);
  expect(aggregate).toHaveBeenCalledWith([
    { $match: { eventId: { $in: [key] } } },
    { $unwind: '$allocations' },
    {
      $match: {
        'allocations.votedUserId': id,
        'allocations.justification': { $type: 'string', $regex: /\S/ },
      },
    },
    {
      $project: {
        _id: 0,
        eventId: { $toString: '$eventId' },
        points: '$allocations.points',
        justification: { $trim: { input: '$allocations.justification' } },
      },
    },
    { $sort: { justification: 1 } },
  ]);
});
