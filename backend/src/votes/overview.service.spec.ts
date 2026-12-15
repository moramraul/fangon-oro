import { Ranking } from '../rankings/models/ranking.model';
import { NotFoundException } from '@nestjs/common';
import { Model, Types } from 'mongoose';
import { EditionsService } from '../editions/editions.service';
import { EventsService } from '../events/events.service';
import { Event } from '../events/schemas/event.schema';
import { UserDocument } from '../users/schemas/user.schema';
import { RankingSnapshotsService } from '../rankings/snapshots/ranking-snapshots.service';
import { Vote } from './schemas/vote.schema';
import { OverviewService } from './overview.service';
describe('OverviewService with explicit editions', () => {
  const userId = new Types.ObjectId();
  const editionId = new Types.ObjectId();
  const oldId = new Types.ObjectId();
  const eventId = new Types.ObjectId();
  const edition = {
    _id: editionId,
    name: 'Current',
    number: 2027,
    status: 'open',
    opensAt: new Date('2026-12-20'),
    expectedEndsAt: new Date('2027-12-31'),
  };
  const event = {
    _id: eventId,
    editionId,
    name: 'Christmas',
    startDate: new Date('2026-12-20'),
    endDate: new Date('2026-12-21'),
    status: 'closed',
    participants: [userId],
  };
  const entry = {
    id: userId.toHexString(),
    name: 'Saved',
    avatar: 'saved.jpg',
    points: 5,
    fivePointVotes: 1,
    threePointVotes: 0,
    percentage: 100,
    position: 1,
  };
  const events = { find: jest.fn(), findById: jest.fn(), distinct: jest.fn() };
  const votes = { distinct: jest.fn(), aggregate: jest.fn() };
  const lifecycle = { closeExpired: jest.fn() };
  const snapshots = {
    withParticipation: jest.fn(),
    withProfiles: jest.fn(async (ranking) => ranking),
    latest: jest.fn(),
    forEvent: jest.fn(),
  };
  const editions = {
    current: jest.fn(),
    find: jest.fn(),
    summary: jest.fn(),
    list: jest.fn(),
  };
  let service: OverviewService;
  beforeEach(() => {
    jest.resetAllMocks();
    snapshots.withProfiles.mockImplementation(async (ranking) => ranking);
    snapshots.withParticipation.mockImplementation(
      async (entries: Ranking['entries']) =>
        Ranking.from(
          entries,
          entries.reduce((sum, entry) => sum + entry.points, 0),
        ),
    );
    events.find.mockReturnValue({
      sort: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue([event]) }),
    });
    votes.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue([eventId]),
    });
    editions.current.mockResolvedValue(edition);
    editions.summary.mockReturnValue({
      id: editionId.toHexString(),
      name: edition.name,
      number: 2027,
    });
    editions.list.mockResolvedValue([]);
    snapshots.latest.mockResolvedValue({
      editions: { [editionId.toHexString()]: [entry] },
    });
    service = new OverviewService(
      events as unknown as Model<Event>,
      votes as unknown as Model<Vote>,
      lifecycle as unknown as EventsService,
      snapshots as unknown as RankingSnapshotsService,
      editions as unknown as EditionsService,
    );
  });

  it('does not query ballots for unpublished editions', async () => {
    editions.list.mockResolvedValue([
      { id: editionId.toHexString(), resultsPublished: false },
    ]);
    expect(await service.quotes()).toEqual([]);
    expect(votes.aggregate).not.toHaveBeenCalled();
  });

  it('samples short anonymous quotes from published closed official events', async () => {
    editions.list.mockResolvedValue([
      { id: editionId.toHexString(), resultsPublished: false },
      { id: oldId.toHexString(), resultsPublished: true },
    ]);
    events.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue([eventId]),
    });
    votes.aggregate.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue([
          { _id: 'Una\n frase', voterId: userId },
          { _id: 'Una frase' },
        ]),
    });
    expect(await service.quotes()).toEqual(['Una frase']);
    expect(events.distinct).toHaveBeenCalledWith('_id', {
      editionId: { $in: [oldId] },
      status: 'closed',
      isTest: { $ne: true },
    });
    expect(votes.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        { $match: { eventId: { $in: [eventId] } } },
        { $match: { $expr: { $lte: [{ $strLenCP: '$text' }, 90] } } },
        { $sample: { size: 5 } },
      ]),
    );
  });

  it('shows participants the active general ranking and events', async () => {
    const result = await service.overview({
      _id: userId,
      role: 'USER',
    } as UserDocument);
    expect(result.standings).toMatchObject([
      { id: entry.id, points: entry.points },
    ]);
    expect(result.publication.state).toBe('published');
    expect(result.events).toHaveLength(1);
  });

  it('keeps normal rankings hidden during the reveal and publishes only the special view', async () => {
    const entries = Array.from({ length: 12 }, (_, index) => ({
      ...entry,
      id: String(index),
      position: index + 1,
    }));
    editions.find.mockResolvedValue({
      ...edition,
      status: 'closed',
      closedAt: new Date(),
      finalRanking: { entries },
    });
    const user = { _id: userId, role: 'USER' } as UserDocument;
    const regular = await service.overview(user, editionId.toHexString());
    expect(regular.standings).toEqual([]);
    const reveal = await service.overview(user, editionId.toHexString(), true);
    expect(reveal.standings.map((person) => person.rank)).toEqual([
      8, 9, 10, 11, 12,
    ]);
    editions.find.mockResolvedValue({
      ...edition,
      status: 'closed',
      closedAt: new Date(Date.now() - 3600000),
      finalRanking: { entries },
    });
    expect(
      (await service.overview(user, editionId.toHexString())).standings,
    ).toHaveLength(12);
  });
  it('shows closed event results during the season and after the gala', async () => {
    events.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(event),
    });
    editions.find.mockResolvedValue(edition);
    snapshots.forEvent.mockResolvedValue({
      eventRanking: { entries: [entry] },
    });
    expect(
      (await service.results(eventId.toHexString(), 'USER')).standings,
    ).toHaveLength(1);
    editions.find.mockResolvedValue({
      ...edition,
      status: 'closed',
      closedAt: new Date(Date.now() - 3600000),
      finalRanking: { entries: [entry] },
    });
    expect(
      (await service.results(eventId.toHexString(), 'USER')).standings,
    ).toHaveLength(1);
  });
  it('includes Christmas in the newly active edition independent of the calendar year', async () => {
    const result = await service.overview({
      _id: userId,
      role: 'ADMIN',
    } as UserDocument);
    expect(result.year).toBe(2027);
    expect(events.find).toHaveBeenCalledWith({ editionId });
    expect(result.events[0].hasVoted).toBe(true);
    expect(result.standings[0]).toMatchObject({ name: 'Saved', rank: 1 });
  });
  it('starts from zero when only previous edition snapshots exist', async () => {
    snapshots.latest.mockResolvedValue({
      editions: { [oldId.toHexString()]: [entry] },
    });
    expect(
      (await service.overview({ _id: userId, role: 'ADMIN' } as UserDocument))
        .standings,
    ).toEqual([]);
  });
  it('returns all-time totals instead of a single edition for participants', async () => {
    snapshots.latest.mockResolvedValue({
      generalRanking: { entries: [{ ...entry, points: 13 }] },
      editions: {
        [oldId.toHexString()]: [{ ...entry, points: 8 }],
        [editionId.toHexString()]: [entry],
      },
    });
    const result = await service.overview(
      { _id: userId, role: 'USER' } as UserDocument,
      'global',
    );
    expect(result).toMatchObject({
      scope: 'global',
      edition: null,
      publication: { state: 'published' },
      standings: [{ id: entry.id, points: 13, rank: 1 }],
    });
  });
  it('reads previous final rankings and historical totals', async () => {
    editions.find.mockResolvedValue({
      ...edition,
      _id: oldId,
      status: 'closed',
      finalRanking: { entries: [entry] },
    });
    expect(
      (
        await service.overview(
          { _id: userId, role: 'ADMIN' } as UserDocument,
          oldId.toHexString(),
        )
      ).standings[0].name,
    ).toBe('Saved');
    snapshots.latest.mockResolvedValue({
      generalRanking: { entries: [entry] },
    });
    expect(
      (
        await service.overview(
          { _id: userId, role: 'ADMIN' } as UserDocument,
          'global',
        )
      ).scope,
    ).toBe('global');
  });
  it('reads final event names and photos without users or ballots, including earlier editions', async () => {
    events.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(event),
    });
    snapshots.forEvent.mockResolvedValue({
      event: { name: 'Original', image: 'original.jpg' },
      eventRanking: { entries: [entry] },
    });
    expect(await service.results(eventId.toHexString(), 'ADMIN')).toMatchObject(
      {
        name: 'Original',
        image: 'original.jpg',
        editionId: editionId.toHexString(),
        standings: [{ ...entry, rank: 1 }],
      },
    );
  });
  it('does not expose results while voting is open', async () => {
    events.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ ...event, status: 'open' }),
    });
    await expect(
      service.results(eventId.toHexString(), 'ADMIN'),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(snapshots.forEvent).not.toHaveBeenCalled();
  });
  it('does not recalculate a missing final snapshot', async () => {
    events.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(event),
    });
    snapshots.forEvent.mockResolvedValue(null);
    await expect(
      service.results(eventId.toHexString(), 'ADMIN'),
    ).rejects.toMatchObject({
      status: 503,
    });
  });
  it('rejects malformed and unassigned event IDs', async () => {
    await expect(service.results('invalid', 'ADMIN')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    events.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.results(eventId.toHexString(), 'ADMIN'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
  it('does not expose test results as a partial classification', async () => {
    events.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ ...event, isTest: true }),
    });
    await expect(
      service.results(eventId.toHexString(), 'ADMIN'),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(snapshots.forEvent).not.toHaveBeenCalled();
  });
});
