import { RankingSnapshotsService } from '../rankings/snapshots/ranking-snapshots.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { EditionsService } from '../editions/editions.service';
import { EventsService } from '../events/events.service';
import { Event, EventStatus } from '../events/schemas/event.schema';
import { UserDocument } from '../users/schemas/user.schema';
import { Vote, VoteSchema } from './schemas/vote.schema';
import { VotesService } from './votes.service';

describe('VotesService', () => {
  const voterId = new Types.ObjectId();
  const candidateId = new Types.ObjectId();
  const secondId = new Types.ObjectId();
  const thirdId = new Types.ObjectId();
  const selections = [candidateId, secondId, thirdId].map((id) =>
    id.toHexString(),
  );
  const eventId = new Types.ObjectId();
  const user = { _id: voterId, role: 'USER' } as UserDocument;
  const vote = {
    eventId,
    voterId,
    allocations: [candidateId, secondId, thirdId].map((id, i) => ({
      votedUserId: id,
      points: [5, 3, 1][i],
    })),
    createdAt: new Date(),
  };
  const session = {} as ClientSession;
  const votes = {
    create: jest.fn(),
    findOne: jest.fn(),
    aggregate: jest.fn(),
    countDocuments: jest.fn(),
  };
  const events = { findOneAndUpdate: jest.fn(), updateOne: jest.fn() };
  const details = { getDetail: jest.fn(), getResponsesDetail: jest.fn() };
  const connection = { transaction: jest.fn() };
  const snapshots = { capture: jest.fn(), forEvent: jest.fn() };
  const editions = { find: jest.fn() };
  let service: VotesService;
  let log: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    votes.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(2),
      session: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }),
    });
    events.updateOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    details.getDetail.mockResolvedValue({
      id: eventId.toHexString(),
      status: EventStatus.OPEN,
      participantCount: 4,
      participants: [
        { id: voterId.toHexString(), name: 'Davo' },
        { id: candidateId.toHexString(), name: 'Candidate' },
        { id: secondId.toHexString(), name: 'Second' },
        { id: thirdId.toHexString(), name: 'Third' },
      ],
    });
    details.getResponsesDetail.mockImplementation(() => details.getDetail());
    connection.transaction.mockImplementation(
      (callback: (session: ClientSession) => Promise<unknown>) =>
        callback(session),
    );
    events.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: eventId,
        participants: [voterId, candidateId, secondId, thirdId],
      }),
    });
    votes.create.mockResolvedValue([vote]);
    service = new VotesService(
      votes as unknown as Model<Vote>,
      events as unknown as Model<Event>,
      connection as unknown as Connection,
      details as unknown as EventsService,
      snapshots as unknown as RankingSnapshotsService,
      editions as unknown as EditionsService,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('blocks member access to official results and responses during the gala', async () => {
    details.getDetail.mockResolvedValue({
      id: eventId.toHexString(),
      editionId: new Types.ObjectId().toHexString(),
      status: EventStatus.CLOSED,
    });
    editions.find.mockResolvedValue({
      status: 'closed',
      revealStartedAt: new Date(),
      revealBatchSize: 4,
      finalRanking: {
        entries: Array.from({ length: 24 }, (_, i) => ({ position: i + 1 })),
      },
    });
    await expect(
      service.results(eventId.toHexString(), user),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.responses(eventId.toHexString(), user.role),
    ).rejects.toMatchObject({ status: 409 });
    expect(snapshots.forEvent).not.toHaveBeenCalled();
    expect(votes.aggregate).not.toHaveBeenCalled();
    await expect(
      service.results(eventId.toHexString(), {
        _id: voterId,
        role: 'ADMIN',
      } as UserDocument),
    ).rejects.toMatchObject({ status: 503 });
    expect(snapshots.forEvent).toHaveBeenCalled();
  });

  it('logs saving only after the transaction commits, without ballot contents', async () => {
    connection.transaction.mockImplementation(
      async (callback: (session: ClientSession) => Promise<unknown>) => {
        const result = await callback(session);
        expect(log).toHaveBeenCalledTimes(1);
        return result;
      },
    );
    await service.cast(eventId.toHexString(), selections, user);
    const context = {
      eventId: eventId.toHexString(),
      voterId: voterId.toHexString(),
    };
    expect(log.mock.calls).toEqual([
      [{ message: 'Vote submission received', ...context }],
      [{ message: 'Vote saved', ...context }],
    ]);
  });

  it('does not log a saved vote when the transaction fails after insertion', async () => {
    connection.transaction.mockImplementation(
      async (callback: (session: ClientSession) => Promise<unknown>) => {
        await callback(session);
        throw new Error('Commit failed');
      },
    );
    await expect(
      service.cast(eventId.toHexString(), selections, user),
    ).rejects.toThrow('Commit failed');
    expect(votes.create).toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Vote submission received' }),
    );
  });

  it('rejects an ADMIN who is not a participant', async () => {
    await expect(
      service.cast(eventId.toHexString(), selections, {
        _id: new Types.ObjectId(),
        role: 'ADMIN',
      } as UserDocument),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(connection.transaction).not.toHaveBeenCalled();
  });

  it.each(['USER', 'ADMIN'])(
    'rejects self-votes by a %s participant',
    async (role) => {
      await expect(
        service.cast(
          eventId.toHexString(),
          [
            voterId.toHexString().toUpperCase(),
            secondId.toHexString(),
            thirdId.toHexString(),
          ],
          {
            _id: voterId,
            role,
          } as UserDocument,
        ),
      ).rejects.toThrow(
        new BadRequestException('You cannot vote for yourself'),
      );
      expect(connection.transaction).not.toHaveBeenCalled();
      expect(votes.create).not.toHaveBeenCalled();
    },
  );

  it('rejects candidates outside the event', async () => {
    await expect(
      service.cast(
        eventId.toHexString(),
        [
          new Types.ObjectId().toHexString(),
          secondId.toHexString(),
          thirdId.toHexString(),
        ],
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(votes.create).not.toHaveBeenCalled();
  });

  it('checks OPEN and all participants inside the transaction', async () => {
    const result = await service.cast(eventId.toHexString(), selections, user);
    expect(events.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: eventId.toHexString(),
        status: EventStatus.OPEN,
        startDate: { $lte: expect.any(Date) as Date },
        endDate: { $gt: expect.any(Date) as Date },
        participants: { $all: [voterId, candidateId, secondId, thirdId] },
      },
      { $inc: { votingRevision: 1 } },
      { session, new: true },
    );
    expect(votes.create).toHaveBeenCalledWith(
      [{ eventId, voterId, allocations: vote.allocations }],
      { session },
    );
    expect(result).not.toHaveProperty('voterId');
    expect(result.allocations.map((entry) => entry.points)).toEqual([5, 3, 1]);
  });

  it('closes after the last vote', async () => {
    votes.countDocuments.mockReturnValue({
      session: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(4) }),
    });
    await service.cast(eventId.toHexString(), selections, user);
    expect(events.updateOne).toHaveBeenCalledWith(
      { _id: eventId, status: EventStatus.OPEN },
      { $set: { status: EventStatus.CLOSED } },
      { session },
    );
  });
  it('saves the snapshot in the final vote transaction', async () => {
    votes.countDocuments.mockReturnValue({
      session: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(4) }),
    });
    await service.cast(eventId.toHexString(), selections, user);
    expect(snapshots.capture).toHaveBeenCalledWith(
      eventId.toHexString(),
      session,
    );
  });

  it('does not snapshot provisional voting', async () => {
    await service.cast(eventId.toHexString(), selections, user);
    expect(snapshots.capture).not.toHaveBeenCalled();
  });

  it('does not insert a vote when the event has closed', async () => {
    events.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.cast(eventId.toHexString(), selections, user),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(votes.create).not.toHaveBeenCalled();
  });

  it('translates duplicate index errors to 409', async () => {
    votes.create.mockRejectedValue({ code: 11000 });
    await expect(
      service.cast(eventId.toHexString(), selections, user),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(VoteSchema.indexes()).toEqual(
      expect.arrayContaining([
        [{ eventId: 1, voterId: 1 }, expect.objectContaining({ unique: true })],
      ]),
    );
  });

  it('does not query results of an inaccessible event', async () => {
    details.getDetail.mockRejectedValue(new NotFoundException());
    await expect(
      service.results(eventId.toHexString(), user),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(votes.aggregate).not.toHaveBeenCalled();
  });

  it('returns null when the user has not voted', async () => {
    votes.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.mine(eventId.toHexString(), user)).resolves.toBeNull();
    expect(votes.findOne).toHaveBeenCalledWith({
      eventId: eventId.toHexString(),
      voterId,
    });
  });
  it('rejects repeated candidates after normalizing IDs', async () => {
    await expect(
      service.cast(
        eventId.toHexString(),
        [selections[0], selections[0].toUpperCase(), selections[2]],
        user,
      ),
    ).rejects.toThrow('Candidates must be distinct');
    expect(votes.create).not.toHaveBeenCalled();
  });

  it('returns the own ballot with all allocations', async () => {
    votes.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(vote) });
    const result = await service.mine(eventId.toHexString(), user);
    expect(result?.allocations.map((entry) => entry.points)).toEqual([5, 3, 1]);
  });
  it('reads historical single-candidate votes as one point', async () => {
    votes.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        eventId,
        voterId,
        votedUserId: candidateId,
        createdAt: vote.createdAt,
      }),
    });
    expect(
      (await service.mine(eventId.toHexString(), user))?.allocations,
    ).toEqual([{ votedUserId: candidateId.toHexString(), points: 1 }]);
  });
  it.each(['USER', 'ADMIN'])(
    'rejects open results for %s without reading scores',
    async (role) => {
      await expect(
        service.results(eventId.toHexString(), {
          ...user,
          role,
        } as UserDocument),
      ).rejects.toMatchObject({ status: 409 });
      expect(votes.aggregate).not.toHaveBeenCalled();
      expect(snapshots.forEvent).not.toHaveBeenCalled();
    },
  );
  it('reads final results from the snapshot after users are deleted', async () => {
    details.getDetail.mockResolvedValue({
      id: eventId.toHexString(),
      status: EventStatus.CLOSED,
      participants: [],
    });
    const entry = {
      id: candidateId.toHexString(),
      name: 'Original',
      points: 9,
      fivePointVotes: 1,
      threePointVotes: 1,
      percentage: 100,
      position: 1,
    };
    snapshots.forEvent.mockResolvedValue({
      eventRanking: { entries: [entry], totalPoints: 9, leaderIds: [entry.id] },
      totalVotes: 1,
      participantCount: 4,
    });
    const result = await service.results(eventId.toHexString(), user);
    expect(result.candidates).toEqual([entry]);
    expect(result.participationPercentage).toBe(25);
    expect(votes.aggregate).not.toHaveBeenCalled();
  });
  it('associates justifications with the selected candidates without changing points', async () => {
    await service.cast(eventId.toHexString(), selections, user, [
      ' Great ',
      '',
      'Third reason',
    ]);
    expect(votes.create).toHaveBeenCalledWith(
      [
        {
          eventId,
          voterId,
          allocations: vote.allocations.map((entry, index) => ({
            ...entry,
            ...(index === 0
              ? { justification: 'Great' }
              : index === 2
                ? { justification: 'Third reason' }
                : {}),
          })),
        },
      ],
      { session },
    );
  });

  it.each(['USER', 'ADMIN'])(
    'rejects open wall access for %s before querying votes',
    async () => {
      await expect(
        service.responses(eventId.toHexString()),
      ).rejects.toMatchObject({ status: 409 });
      expect(votes.aggregate).not.toHaveBeenCalled();
    },
  );

  it('rejects the wall for nonexistent events', async () => {
    details.getDetail.mockRejectedValue(new NotFoundException());
    await expect(
      service.responses(eventId.toHexString()),
    ).rejects.toMatchObject({ status: 404 });
    expect(votes.aggregate).not.toHaveBeenCalled();
  });

  it('allows nonparticipants and returns only recipient name, points and text in content order', async () => {
    const detail = await details.getDetail();
    editions.find.mockResolvedValue({ status: 'open' });
    details.getResponsesDetail.mockResolvedValue({
      ...detail,
      editionId: new Types.ObjectId().toHexString(),
      status: EventStatus.CLOSED,
    });
    details.getDetail.mockRejectedValue(new NotFoundException());
    const metadata = {
      _id: new Types.ObjectId(),
      voterId,
      email: 'private@example.com',
      createdAt: new Date(),
    };
    votes.aggregate.mockReturnValue({
      exec: jest.fn().mockResolvedValue([
        {
          ...metadata,
          candidateId: thirdId,
          points: 1,
          justification: ' Third ',
        },
        { ...metadata, candidateId, points: 5, justification: ' Good ' },
      ]),
    });
    const entries = await service.responses(eventId.toHexString());
    expect(entries).toEqual([
      { participantName: 'Candidate', points: 5, justification: 'Good' },
      { participantName: 'Third', points: 1, justification: 'Third' },
    ]);
    expect(votes.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $match: {
            'allocations.justification': { $type: 'string', $regex: /\S/ },
          },
        },
        {
          $project: {
            _id: 0,
            candidateId: '$allocations.votedUserId',
            points: '$allocations.points',
            justification: '$allocations.justification',
          },
        },
      ]),
    );
  });

  it('returns an empty wall for historical votes without justifications', async () => {
    details.getDetail.mockResolvedValue({
      id: eventId.toHexString(),
      status: EventStatus.CLOSED,
      participants: [],
    });
    votes.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    await expect(service.responses(eventId.toHexString())).resolves.toEqual([]);
  });
  it('closes on the last test ballot without a snapshot', async () => {
    const testEvent = {
      _id: eventId,
      isTest: true,
      participants: [voterId, candidateId, secondId, thirdId],
    };
    events.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(testEvent),
    });
    votes.countDocuments.mockReturnValue({
      session: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(4) }),
    });
    await service.cast(eventId.toHexString(), selections, user);
    expect(events.updateOne).toHaveBeenCalled();
    expect(snapshots.capture).not.toHaveBeenCalled();
  });
  it('rejects test rankings while allowing the closed anonymous wall', async () => {
    details.getDetail.mockResolvedValue({
      id: eventId.toHexString(),
      isTest: true,
      status: EventStatus.CLOSED,
      participants: [],
    });
    await expect(
      service.results(eventId.toHexString(), user),
    ).rejects.toMatchObject({ status: 409 });
    expect(snapshots.forEvent).not.toHaveBeenCalled();
    votes.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    await expect(service.responses(eventId.toHexString())).resolves.toEqual([]);
  });
});
