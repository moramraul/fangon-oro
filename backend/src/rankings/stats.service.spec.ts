import { Types } from 'mongoose';
import { EditionsService } from '../editions/editions.service';
import { Ranking } from './models/ranking.model';
import { RankingSnapshotsService } from './snapshots/ranking-snapshots.service';
import { StatsService } from './stats.service';
describe('StatsService with explicit editions', () => {
  const currentId = new Types.ObjectId();
  const previousId = new Types.ObjectId();
  const person = (
    id: string,
    points: number,
    fivePointVotes = 0,
    threePointVotes = 0,
  ) => ({
    id,
    name: id,
    avatar: id + '.jpg',
    points,
    fivePointVotes,
    threePointVotes,
    percentage: 0,
    position: 1,
  });
  const snapshots = {
    playerEvents: jest.fn(),
    playerNames: jest.fn(),
    playerComments: jest.fn(),
    withParticipation: jest.fn(),
    eventAwardCounts: jest.fn(),
    latest: jest.fn(),
  };
  const editions = { current: jest.fn(), find: jest.fn(), list: jest.fn() };
  let service: StatsService;
  beforeEach(() => {
    jest.resetAllMocks();
    snapshots.eventAwardCounts.mockResolvedValue({
      wins: new Map(),
      voted: new Map(),
      fewest: new Map(),
      distinctVoters: new Map(),
    });
    snapshots.withParticipation.mockImplementation(
      (entries: Ranking['entries']) =>
        Ranking.from(
          entries,
          entries.reduce((sum, entry) => sum + entry.points, 0),
        ),
    );
    editions.current.mockImplementation(async () => ({
      _id: currentId,
      name: 'Current',
      status: 'closed',
      closedAt: new Date('2026-01-01T00:00:00Z'),
      finalRanking: {
        entries:
          (
            (await snapshots.latest()) as {
              editions?: Record<string, Ranking['entries']>;
            } | null
          )?.editions?.[currentId.toHexString()] ?? [],
      },
    }));
    editions.list.mockResolvedValue([
      { id: currentId.toHexString(), name: 'Current' },
      { id: previousId.toHexString(), name: 'Previous' },
    ]);
    service = new StatsService(
      snapshots as unknown as RankingSnapshotsService,
      editions as unknown as EditionsService,
    );
  });
  it('shares published individual history with users and admins', async () => {
    const id = currentId.toHexString();
    const other = previousId.toHexString();
    editions.list.mockResolvedValue([
      { id, resultsPublished: true },
      { id: other, resultsPublished: true },
    ]);
    snapshots.playerNames.mockResolvedValue([{ id, name: 'A' }]);
    snapshots.playerEvents.mockResolvedValue([]);
    expect(await service.player(id, 'global')).toMatchObject({ locked: false });
    expect(snapshots.playerEvents).toHaveBeenLastCalledWith([id, other]);
    await service.player(id);
    expect(snapshots.playerEvents).toHaveBeenLastCalledWith([id]);
    await service.player(id, 'global', 'ADMIN');
    expect(snapshots.playerEvents).toHaveBeenLastCalledWith([id, other]);
  });
  it('shows cumulative statistics to participants during the season', async () => {
    editions.current.mockResolvedValue({
      _id: currentId,
      name: 'Current',
      status: 'open',
    });
    snapshots.latest.mockResolvedValue({
      editions: { [currentId.toHexString()]: [person('a', 5, 1)] },
    });
    expect((await service.get()).awards).toHaveLength(10);
    expect(snapshots.eventAwardCounts).toHaveBeenCalled();
  });
  it('lists the overall leader first for the default player profile', async () => {
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: [
          person('a', 5),
          { ...person('b', 10), eventsParticipated: 1 },
          { ...person('c', 10), eventsParticipated: 2 },
        ],
      },
    });
    expect((await service.get()).players.map((p) => p.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });
  it('requires three events for averages and includes zero scores', async () => {
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: [
          { ...person('a', 30), eventsParticipated: 2 },
          { ...person('b', 10), eventsParticipated: 4 },
          { ...person('c', 0), eventsParticipated: 3 },
          person('d', 0),
        ],
      },
    });
    const average = (await service.get()).awards.find(
      (award) => award.id === 'points-per-event',
    );
    expect(average?.ranking).toMatchObject([
      { id: 'b', position: 1, value: 2.5 },
      { id: 'c', position: 2, value: 0 },
    ]);
  });
  it('has no awards for a newly opened edition despite previous snapshots', async () => {
    editions.current.mockResolvedValue({
      _id: currentId,
      name: 'Current',
      status: 'open',
    });
    snapshots.latest.mockResolvedValue({
      editions: { [previousId.toHexString()]: [person('old', 9, 1, 1)] },
    });
    expect((await service.get(undefined, 'ADMIN')).awards).toEqual([]);
    expect((await service.get(undefined, 'ADMIN')).editionId).toBe(
      currentId.toHexString(),
    );
  });
  it('calculates each type from fixed scores and keeps original photos', async () => {
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: [
          person('a', 13, 2, 1),
          person('b', 13, 0, 4),
          person('c', 4),
        ],
      },
    });
    const stats = await service.get(undefined, 'ADMIN');
    expect(
      stats.awards.slice(0, 4).map((award) => ({
        votes: award.votes,
        ids: award.people.map((entry) => entry.id),
      })),
    ).toEqual([
      { votes: 2, ids: ['a'] },
      { votes: 4, ids: ['b'] },
      { votes: 4, ids: ['c'] },
      { votes: 3, ids: ['a'] },
    ]);
    expect(stats.awards[0].people[0].avatar).toBe('a.jpg');
  });
  it('adds event awards scoped to the edition and shares equal winning counts', async () => {
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: [
          { ...person('a', 5), eventsParticipated: 2 },
          { ...person('b', 8), eventsParticipated: 4 },
        ],
      },
    });
    snapshots.eventAwardCounts.mockResolvedValue({
      wins: new Map([
        ['a', 1],
        ['b', 1],
      ]),
      voted: new Map([
        ['a', 2],
        ['b', 1],
      ]),
      fewest: new Map([['b', 3]]),
      distinctVoters: new Map([
        ['a', 2],
        ['b', 2],
      ]),
    });
    const result = await service.get(undefined, 'ADMIN');
    expect(snapshots.eventAwardCounts).toHaveBeenCalledWith(
      currentId.toHexString(),
    );
    expect(
      result.awards.slice(4).map((award) => ({
        unit: award.unit,
        count: award.votes,
        ids: award.people.map(({ id }) => id).sort(),
      })),
    ).toEqual([
      { unit: 'events', count: 1, ids: ['a', 'b'] },
      { unit: 'events', count: 2, ids: ['a'] },
      { unit: 'events', count: 3, ids: ['b'] },
      { unit: 'people', count: 2, ids: ['a', 'b'] },
      { unit: 'events', count: 4, ids: ['b'] },
      { unit: 'points-per-event', count: 2, ids: ['b'] },
    ]);
  });
  it('ranks up to five per card, preserving tied places and ascending anti-fangon values', async () => {
    const counts = [8, 6, 6, 4, 3, 2, 1, 0];
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: counts.map((count, index) =>
          person(String(index), count * 5, count),
        ),
      },
    });
    const stats = await service.get(undefined, 'ADMIN');
    const [misterFive, misterThree, , antiFangon] = stats.awards;
    expect(
      misterFive.ranking.map(({ position, value }) => [position, value]),
    ).toEqual([
      [1, 8],
      [2, 6],
      [2, 6],
      [4, 4],
      [5, 3],
    ]);
    expect(misterFive.ranking[0].avatar).toBe('0.jpg');
    expect(misterThree.ranking).toEqual([]);
    expect(antiFangon.ranking.map(({ value }) => value)).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it('uses the immutable final ranking for a closed edition even without event snapshots', async () => {
    editions.find.mockResolvedValue({
      _id: previousId,
      name: 'Previous',
      status: 'closed',
      closedAt: new Date('2026-01-01T00:00:00Z'),
      finalRanking: Ranking.from([person('original', 5, 1)], 5),
    });
    snapshots.latest.mockResolvedValue(null);
    expect(
      (await service.get(previousId.toHexString(), 'ADMIN')).awards[0].people[0]
        .id,
    ).toBe('original');
  });
  it('holds both edition and global statistics through the final animation', async () => {
    const start = Date.now();
    const entries = Array.from({ length: 25 }, (_, i) =>
      person(String(i), 5, 1),
    );
    editions.find.mockResolvedValue({
      _id: previousId,
      status: 'closed',
      closedAt: new Date(start),
      revealStartedAt: new Date(start),
      revealIntervalSeconds: 60,
      revealBatchSize: 5,
      finalRanking: Ranking.from(entries, 125),
    });
    editions.list.mockResolvedValue([
      { id: previousId.toHexString(), resultsPublished: false },
    ]);
    snapshots.latest.mockResolvedValue({
      generalRanking: Ranking.from(entries, 125),
      editions: { [previousId.toHexString()]: entries },
    });
    const now = jest.spyOn(Date, 'now').mockReturnValue(start + 264999);
    try {
      for (const role of ['USER', 'ADMIN']) {
        expect(
          await service.player(
            currentId.toHexString(),
            previousId.toHexString(),
            role,
          ),
        ).toMatchObject({ locked: true });
        expect(
          await service.player(currentId.toHexString(), 'global', role),
        ).toMatchObject({ locked: true });
        expect(snapshots.playerEvents).not.toHaveBeenCalled();
        expect(snapshots.playerComments).not.toHaveBeenCalled();
        expect(await service.get(previousId.toHexString(), role)).toMatchObject(
          {
            locked: true,
            awards: [],
          },
        );
      }
      expect(await service.get('global', 'USER')).toMatchObject({
        locked: true,
        awards: [],
      });
      expect(await service.get('global', 'ADMIN')).toMatchObject({
        locked: true,
        awards: [],
      });
      expect(snapshots.eventAwardCounts).not.toHaveBeenCalled();

      now.mockReturnValue(start + 265000);
      editions.list.mockResolvedValue([
        { id: previousId.toHexString(), resultsPublished: true },
      ]);
      const published = await service.get(previousId.toHexString());
      expect(published.locked).toBe(false);
      expect(published.awards).toHaveLength(10);
      expect((await service.get('global', 'ADMIN')).awards).toHaveLength(10);
      expect((await service.get('global', 'USER')).awards).toHaveLength(10);
    } finally {
      now.mockRestore();
    }
  });
  it('uses the historical snapshot for global stats', async () => {
    snapshots.latest.mockResolvedValue({
      generalRanking: Ranking.from([person('historical', 10, 2)], 10),
    });
    const stats = await service.get('global', 'ADMIN');
    expect(stats.scope).toBe('global');
    expect(stats.awards[0].votes).toBe(2);
    expect(editions.current).not.toHaveBeenCalled();
  });
  it('shares ties including zero-vote anti titles and leaves zero maxima unassigned', async () => {
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: [
          person('a', 5, 1),
          person('b', 5, 1),
          person('c', 0),
          person('d', 0),
        ],
      },
    });
    const stats = await service.get(undefined, 'ADMIN');
    expect(stats.awards[0].people.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(stats.awards[1].people).toEqual([]);
    expect(stats.awards[3].people.map((entry) => entry.id)).toEqual(['c', 'd']);
  });
  it('prioritizes a participant without another win before event counts', async () => {
    const entries = [
      { ...person('a', 5, 1), eventsParticipated: 1 },
      { ...person('b', 5, 1), eventsParticipated: 3 },
    ];
    snapshots.latest.mockResolvedValue({
      editions: { [currentId.toHexString()]: entries },
    });
    const stats = await service.get(undefined, 'ADMIN');
    expect(snapshots.withParticipation).toHaveBeenCalledWith(
      entries,
      currentId.toHexString(),
    );
    expect(stats.awards[0].people.map(({ id }) => id)).toEqual(['a']);
    expect(stats.awards[0].ranking).toMatchObject([
      { id: 'a', position: 1 },
      { id: 'b', position: 2 },
    ]);
    expect(stats.awards[3].people.map(({ id }) => id)).toEqual(['b']);
  });
  it('counts received votes rather than points for the anti title, including legacy ones', async () => {
    snapshots.latest.mockResolvedValue({
      editions: {
        [currentId.toHexString()]: [person('a', 5, 1), person('b', 3)],
      },
    });
    const stats = await service.get(undefined, 'ADMIN');
    expect(stats.awards[2].votes).toBe(3);
    expect(stats.awards[3].people[0].id).toBe('a');
  });
  it.each(['invalid', '2026', '', '2026.5'])(
    'rejects invalid edition ID %s',
    async (id) => {
      await expect(service.get(id)).rejects.toMatchObject({ status: 400 });
    },
  );
});
