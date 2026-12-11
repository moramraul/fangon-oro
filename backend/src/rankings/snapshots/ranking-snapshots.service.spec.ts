import { ClientSession, Connection, Model, Types } from 'mongoose';
import { Event, EventStatus } from '../../events/schemas/event.schema';
import { User } from '../../users/schemas/user.schema';
import { Vote } from '../../votes/schemas/vote.schema';
import { RankingSnapshot, SnapshotEntry } from './ranking-snapshot.schema';
import { RankingSnapshotsService } from './ranking-snapshots.service';
import { Ranking } from '../models/ranking.model';

function query(value: unknown) {
  const result = {
    exec: jest.fn().mockResolvedValue(value),
    session: jest.fn(),
    select: jest.fn(),
    sort: jest.fn(),
    lean: jest.fn(),
  };
  for (const method of ['session', 'select', 'sort', 'lean'] as const)
    result[method].mockReturnValue(result);
  return result;
}

describe('RankingSnapshotsService', () => {
  it('derives participation from old event snapshots and scopes the query to the edition', async () => {
    const entry = (id: string) => ({
      id,
      name: id,
      points: 5,
      fivePointVotes: 1,
      threePointVotes: 0,
      position: 1,
      percentage: 0,
      avatar: null,
    });
    snapshots.find.mockReturnValue(
      query([
        { eventRanking: { entries: [entry('a'), entry('b')] } },
        { eventRanking: { entries: [entry('b')] } },
      ]),
    );
    const result = await service.withParticipation(
      [entry('a'), entry('b')],
      editionId.toHexString(),
    );
    expect(snapshots.find).toHaveBeenCalledWith({
      key: { $ne: '__lock__' },
      'event.editionId': editionId.toHexString(),
    });
    expect(
      result.entries.map(({ id, eventsParticipated, position }) => [
        id,
        eventsParticipated,
        position,
      ]),
    ).toEqual([
      ['b', 2, 1],
      ['a', 1, 2],
    ]);
    expect(result.leaderIds).toEqual(['b']);
  });
  it('counts event wins, recipients and the fewest votes, including ties', async () => {
    const a = { id: 'a', points: 5, fivePointVotes: 1 };
    const b = { id: 'b', points: 3 };
    const c = { id: 'c', points: 0 };
    snapshots.find.mockReturnValue(
      query([
        { eventRanking: { leaderIds: ['a', 'b'], entries: [a, a, b, c] } },
        { eventRanking: { leaderIds: ['a'], entries: [a, c] } },
        { eventRanking: { leaderIds: [], entries: [c] } },
        { eventRanking: { leaderIds: ['a'], entries: [a, b] } },
        {
          eventRanking: {
            leaderIds: ['a', 'b'],
            entries: [a, { ...a, id: 'b' }],
          },
        },
      ]),
    );
    expect(await service.eventAwardCounts()).toEqual({
      wins: new Map([
        ['a', 4],
        ['b', 2],
      ]),
      voted: new Map([
        ['a', 4],
        ['b', 3],
      ]),
      distinctVoters: new Map(),
      fewest: new Map([
        ['c', 2],
        ['a', 2],
        ['b', 1],
      ]),
    });
    expect(snapshots.find).toHaveBeenCalledWith({
      key: { $ne: '__lock__' },
      'event.editionId': { $exists: true },
    });
  });
  it('counts unique voter and recipient pairs only in snapshotted events', async () => {
    snapshots.find.mockReturnValue(query([{ key: id.toHexString() }]));
    votes.aggregate.mockReturnValue(query([{ _id: userId, count: 3 }]));

    const result = await service.eventAwardCounts(editionId.toHexString());

    expect(result.distinctVoters).toEqual(new Map([[userId.toHexString(), 3]]));
    expect(votes.aggregate).toHaveBeenCalledWith([
      { $match: { eventId: { $in: [id] } } },
      expect.objectContaining({
        $project: { voterId: 1, allocations: expect.any(Object) },
      }),
      { $unwind: '$allocations' },
      expect.objectContaining({ $match: expect.any(Object) }),
      {
        $group: {
          _id: { recipient: '$allocations.votedUserId', voter: '$voterId' },
        },
      },
      { $group: { _id: '$_id.recipient', count: { $sum: 1 } } },
    ]);
  });
  const id = new Types.ObjectId();
  const editionId = new Types.ObjectId();
  const userId = new Types.ObjectId();
  const session = {} as ClientSession;
  const snapshots = {
    findOneAndUpdate: jest.fn(),
    exists: jest.fn(),
    find: jest.fn(),
    create: jest.fn<
      Promise<unknown>,
      [RankingSnapshot[], { session: ClientSession }]
    >(),
    findOne: jest.fn(),
    distinct: jest.fn(),
  };
  const events = { findOne: jest.fn(), find: jest.fn() };
  const votes = { aggregate: jest.fn(), countDocuments: jest.fn() };
  const users = { find: jest.fn() };
  let service: RankingSnapshotsService;
  beforeEach(() => {
    jest.resetAllMocks();
    votes.countDocuments.mockReturnValue(query(1));
    snapshots.findOneAndUpdate.mockReturnValue(query({ revision: 2 }));
    snapshots.exists.mockReturnValue(query(null));
    snapshots.find.mockReturnValue(query([]));
    events.findOne.mockReturnValue(
      query({
        _id: id,
        name: 'Evento',
        editionId,
        status: EventStatus.CLOSED,
        startDate: new Date('2026-10-01'),
        participants: [userId],
      }),
    );
    votes.aggregate.mockReturnValue(
      query([
        { _id: userId, points: 9, fivePointVotes: 1, threePointVotes: 1 },
      ]),
    );
    users.find.mockReturnValue(
      query([{ _id: userId, name: 'Ana', avatar: 'avatar.png' }]),
    );
    service = new RankingSnapshotsService(
      snapshots as unknown as Model<RankingSnapshot>,
      events as unknown as Model<Event>,
      votes as unknown as Model<Vote>,
      users as unknown as Model<User>,
      {} as Connection,
    );
  });

  it('stores the final event, general and edition classifications with date in the same session', async () => {
    await service.capture(id.toHexString(), session);
    const saved = snapshots.create.mock.calls[0][0][0];
    expect(saved.calculatedAt).toBeInstanceOf(Date);
    expect(saved.event).toMatchObject({
      id: id.toHexString(),
      name: 'Evento',
      editionId: editionId.toHexString(),
    });
    expect(saved.eventRanking?.entries[0]).toMatchObject({
      id: userId.toHexString(),
      points: 9,
      position: 1,
    });
    expect(saved.generalRanking?.totalPoints).toBe(9);
    for (const entry of [
      ...saved.eventRanking!.entries,
      ...saved.generalRanking!.entries,
      ...saved.editions![editionId.toHexString()],
    ]) {
      expect(entry).not.toHaveProperty('name');
      expect(entry).not.toHaveProperty('avatar');
    }
    expect(users.find).not.toHaveBeenCalled();
    expect(saved.editions?.[editionId.toHexString()][0].points).toBe(9);
    expect(snapshots.create.mock.calls[0][1]).toEqual({ session });
    expect(snapshots.findOneAndUpdate).toHaveBeenCalledWith(
      { key: '__lock__' },
      { $inc: { revision: 1 } },
      { session, new: true },
    );
  });

  it('includes previous saved contributions even when their events and ballots no longer exist', async () => {
    const prior = {
      id: userId.toHexString(),
      name: 'Nombre antiguo',
      avatar: null,
      points: 5,
      fivePointVotes: 1,
      threePointVotes: 0,
      percentage: 100,
      position: 1,
    };
    snapshots.find.mockReturnValue(
      query([
        {
          event: { editionId: editionId.toHexString() },
          eventRanking: { entries: [prior] },
          generalRanking: {
            totalPoints: 9999,
            entries: [{ ...prior, points: 9999 }],
          },
        },
      ]),
    );
    await service.capture(id.toHexString(), session);
    const saved = snapshots.create.mock.calls[0][0][0];
    expect(saved.generalRanking?.entries[0]).toMatchObject({
      points: 14,
      fivePointVotes: 2,
      threePointVotes: 1,
    });
    expect(saved.editions?.[editionId.toHexString()][0].points).toBe(14);
    expect(saved.generalRanking?.entries[0]).not.toHaveProperty('name');
    expect(saved.generalRanking?.entries[0]).not.toHaveProperty('avatar');
    expect(events.findOne).toHaveBeenCalledTimes(1);
    // Only the new event's ballots are read; historical totals come from its
    // event snapshot, never from the previous general ranking or live ballots.
    expect(votes.aggregate).toHaveBeenCalledTimes(1);
  });

  it('resolves current profiles by ID on each event read without changing saved results', async () => {
    const ranking = Ranking.from(
      [
        {
          id: userId.toHexString(),
          name: 'Nombre antiguo',
          points: 9,
        },
      ],
      9,
      { id: id.toHexString(), status: EventStatus.CLOSED },
    );
    const calculatedAt = new Date('2026-10-01');
    ranking.entries[0]!.avatar = 'old.jpg';
    snapshots.findOne.mockReturnValue(
      query({ eventRanking: ranking, calculatedAt }),
    );
    const first = await service.forEvent(id.toHexString());
    expect(first?.eventRanking?.entries[0]).toMatchObject({
      name: 'Ana',
      avatar: 'avatar.png',
      points: 9,
    });
    users.find.mockReturnValue(
      query([{ _id: userId, name: 'Nombre nuevo', avatar: 'new.jpg' }]),
    );
    const renamed = await service.forEvent(id.toHexString());
    expect(renamed?.eventRanking?.entries[0]).toEqual({
      ...ranking.entries[0],
      name: 'Nombre nuevo',
      avatar: 'new.jpg',
    });
    expect(renamed?.eventRanking?.leaderIds).toEqual(ranking.leaderIds);
    expect(renamed?.calculatedAt).toEqual(calculatedAt);
    expect(users.find).toHaveBeenLastCalledWith({
      _id: { $in: [userId.toHexString()] },
    });
    expect(ranking.entries[0].name).toBe('Nombre antiguo');
    users.find.mockReturnValue(query([]));
    const deleted = await service.forEvent(id.toHexString());
    expect(deleted?.eventRanking?.entries[0]).toEqual({
      ...ranking.entries[0],
      name: 'Usuario eliminado',
      avatar: null,
    });
  });

  it('hydrates ID-only general and edition entries and clears a removed avatar', async () => {
    snapshots.find.mockReturnValue(
      query([{ eventRanking: { entries: [{ id: userId.toHexString() }] } }]),
    );
    users.find.mockReturnValue(query([{ _id: userId, name: 'Nombre actual' }]));
    const entry: SnapshotEntry = {
      id: userId.toHexString(),
      points: 9,
      fivePointVotes: 1,
      threePointVotes: 1,
      position: 1,
      percentage: 100,
    };
    const result = await service.withParticipation(
      [entry],
      editionId.toHexString(),
    );
    expect(result.entries[0]).toEqual({
      ...entry,
      name: 'Nombre actual',
      avatar: null,
      eventsParticipated: 1,
    });
    expect(result.totalPoints).toBe(9);
  });

  it('does not save or count an event twice', async () => {
    snapshots.exists.mockReturnValue(query({ _id: id }));
    await service.capture(id.toHexString(), session);
    expect(snapshots.create).not.toHaveBeenCalled();
    expect(votes.aggregate).not.toHaveBeenCalled();
  });

  it('backfills only missing closed events', async () => {
    const missing = new Types.ObjectId();
    events.find.mockReturnValue(query([{ _id: id }, { _id: missing }]));
    snapshots.distinct.mockReturnValue(query([id.toHexString()]));
    const capture = jest.spyOn(service, 'capture').mockResolvedValue();
    await service.reconcile();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(missing.toHexString());
  });

  it('orders snapshots by serialized revision, excluding the lock document', async () => {
    const chain = query({ revision: 7 });
    snapshots.findOne.mockReturnValue(chain);
    expect(await service.latest()).toEqual({ revision: 7 });
    expect(snapshots.findOne).toHaveBeenCalledWith({
      key: { $ne: '__lock__' },
      'event.editionId': { $exists: true },
    });
    expect(chain.sort).toHaveBeenCalledWith({ revision: -1 });
  });

  it('loads a specific event snapshot without accessing events, users or ballots', async () => {
    const saved = { key: id.toHexString(), eventRanking: { entries: [] } };
    snapshots.findOne.mockReturnValue(query(saved));
    expect(await service.forEvent(id.toHexString())).toEqual(saved);
    expect(snapshots.findOne).toHaveBeenCalledWith({ key: id.toHexString() });
    expect(events.findOne).not.toHaveBeenCalled();
    expect(users.find).not.toHaveBeenCalled();
    expect(votes.aggregate).not.toHaveBeenCalled();
  });

  it('preserves sporting ties when adding saved scores', () => {
    const entries = ['a', 'b'].map((id) => ({
      id,
      name: id,
      avatar: null,
      points: 9,
      fivePointVotes: 1,
      threePointVotes: 1,
      position: 0,
      percentage: 0,
    })) as SnapshotEntry[];
    expect(
      service.combine(entries).entries.map((entry) => entry.position),
    ).toEqual([1, 1]);
    expect(service.combine(entries).leaderIds).toEqual(['a', 'b']);
  });
  it.each([undefined, session])(
    'does not write any ranking or advance the lock for test events, session=%p',
    async (transaction) => {
      events.findOne.mockReturnValue(
        query({ _id: id, isTest: true, status: EventStatus.CLOSED }),
      );
      await service.capture(id.toHexString(), transaction);
      expect(snapshots.findOneAndUpdate).not.toHaveBeenCalled();
      expect(snapshots.create).not.toHaveBeenCalled();
      expect(votes.aggregate).not.toHaveBeenCalled();
    },
  );
  it('excludes tests when repairing missing closed-event snapshots', async () => {
    events.find.mockReturnValue(query([]));
    snapshots.distinct.mockReturnValue(query([]));
    await service.reconcile();
    expect(events.find).toHaveBeenCalledWith({
      status: EventStatus.CLOSED,
      editionId: { $exists: true },
      isTest: { $ne: true },
    });
    expect(snapshots.create).not.toHaveBeenCalled();
  });
});
