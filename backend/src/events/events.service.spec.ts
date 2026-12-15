import { EditionsService } from '../editions/editions.service';
import { RankingSnapshotsService } from '../rankings/snapshots/ranking-snapshots.service';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { UserDocument } from '../users/schemas/user.schema';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsService } from './events.service';
import { Event, EventStatus } from './schemas/event.schema';
import { Vote } from '../votes/schemas/vote.schema';

describe('EventsService permissions and state rules', () => {
  const userId = new Types.ObjectId();
  const eventId = new Types.ObjectId();
  const user = { _id: userId, role: 'USER' } as UserDocument;
  const event = {
    _id: eventId,
    name: 'Albacete',
    startDate: new Date('2099-10-01T12:00:00Z'),
    endDate: new Date('2099-10-02T12:00:00Z'),
    status: EventStatus.OPEN,
    createdBy: new Types.ObjectId(),
    participants: [userId],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const model = {
    aggregate: jest.fn(),
    findOneAndDelete: jest.fn(),
    updateMany: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    create: jest.fn(),
    find: jest.fn(),
  };
  const users = { findSummariesByIds: jest.fn() };
  const notifications = { eventIncluded: jest.fn() };
  const votes = {
    deleteMany: jest.fn(),
    distinct: jest.fn(),
    collection: { name: 'votes' },
  };
  const session = {} as ClientSession;
  const connection = { transaction: jest.fn() };
  const snapshots = {
    initialize: jest.fn(),
    reconcile: jest.fn(),
    capture: jest.fn(),
  };
  let service: EventsService;

  beforeEach(() => {
    jest.resetAllMocks();
    connection.transaction.mockImplementation(
      (callback: (session: ClientSession) => Promise<unknown>) =>
        callback(session),
    );
    model.findOneAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(event),
    });
    votes.deleteMany.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ deletedCount: 2 }),
    });
    model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    votes.distinct.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    model.updateMany.mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    model.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(event),
    });
    users.findSummariesByIds.mockResolvedValue([
      { id: userId.toHexString(), name: 'Davo' },
    ]);
    service = new EventsService(
      model as unknown as Model<Event>,
      users as unknown as UsersService,
      notifications as unknown as NotificationsService,
      votes as unknown as Model<Vote>,
      snapshots as unknown as RankingSnapshotsService,
      {
        createEvent: (data: unknown) => model.create(data) as Promise<unknown>,
      } as unknown as EditionsService,
      connection as unknown as Connection,
    );
  });

  it('hides events from nonparticipants', async () => {
    await expect(
      service.getDetail(eventId.toHexString(), {
        _id: new Types.ObjectId(),
        role: 'USER',
      } as UserDocument),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allows response details without participation', async () => {
    const result = await service.getResponsesDetail(eventId.toHexString());
    expect(result.id).toBe(eventId.toHexString());
    expect(result.participants).toEqual([
      { id: userId.toHexString(), name: 'Davo' },
    ]);
  });

  it('lists all closed events without a participation filter', async () => {
    const closed = { ...event, status: EventStatus.CLOSED, participants: [] };
    model.find.mockReturnValue({
      sort: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue([closed]) }),
    });
    const result = await service.listClosed();
    expect(model.find).toHaveBeenCalledWith({ status: EventStatus.CLOSED });
    expect(result).toEqual([
      expect.objectContaining({ id: eventId.toHexString() }),
    ]);
  });

  it('marks only closed events with nonblank justifications as having responses', async () => {
    const emptyId = new Types.ObjectId();
    model.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([
          { ...event, status: EventStatus.CLOSED },
          { ...event, _id: emptyId, status: EventStatus.CLOSED },
        ]),
      }),
    });
    votes.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue([eventId]),
    });
    const result = await service.listClosed();
    expect(votes.distinct).toHaveBeenCalledWith('eventId', {
      eventId: { $in: [eventId, emptyId] },
      'allocations.justification': { $type: 'string', $regex: /\S/ },
    });
    expect(result.map((item) => item.hasResponses)).toEqual([true, false]);
  });

  it('allows another ADMIN to manage the detail without participation', async () => {
    const result = await service.getDetail(eventId.toHexString(), {
      _id: new Types.ObjectId(),
      role: 'ADMIN',
    } as UserDocument);
    expect(result.participants).toEqual([
      { id: userId.toHexString(), name: 'Davo' },
    ]);
    expect(result).not.toHaveProperty('passwordHash');
  });

  it('filters personal listings by participation even for ADMIN', async () => {
    const exec = jest.fn().mockResolvedValue([event]);
    model.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ exec }) });
    await service.listMine({ ...user, role: 'ADMIN' } as UserDocument);
    expect(model.find).toHaveBeenCalledWith({ participants: userId });
  });

  it('repairs open events with ballots from every participant before listing them', async () => {
    model.aggregate.mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ _id: eventId }]),
    });
    model.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        exec: jest
          .fn()
          .mockResolvedValue([{ ...event, status: EventStatus.CLOSED }]),
      }),
    });
    const result = await service.listMine(user);
    expect(model.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $match: {
            status: EventStatus.OPEN,
            startDate: { $lte: expect.any(Date) as Date },
            'participants.0': { $exists: true },
          },
        },
        {
          $match: {
            $expr: { $setIsSubset: ['$participants', '$ballots.voterId'] },
          },
        },
      ]),
    );
    expect(model.updateMany).toHaveBeenLastCalledWith(
      { _id: { $in: [eventId] }, status: EventStatus.OPEN },
      { $set: { status: EventStatus.CLOSED } },
    );
    expect(result[0].status).toBe('closed');
  });

  it('keeps events open when participation is incomplete', async () => {
    await service.closeExpired();
    expect(model.updateMany).toHaveBeenCalledTimes(1);
  });

  it('marks personal events when the current user has already voted', async () => {
    model.find.mockReturnValue({
      sort: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue([event]) }),
    });
    expect((await service.listMine(user))[0].hasVoted).toBe(false);
    votes.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue([eventId]),
    });
    expect((await service.listMine(user))[0].hasVoted).toBe(true);
    expect(votes.distinct).toHaveBeenCalledWith('eventId', { voterId: userId });
  });

  it('lists legacy events alongside current events without missing-date errors', async () => {
    const legacy = {
      ...event,
      date: event.startDate,
      startDate: undefined,
      endDate: undefined,
      status: 'DRAFT',
    };
    model.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([legacy, event]),
      }),
    });
    const result = await service.listMine(user);
    expect(result[0]).toMatchObject({
      startDate: event.startDate.toISOString(),
      endDate: null,
      status: 'draft',
    });
    expect(result[1]).toMatchObject({
      startDate: event.startDate.toISOString(),
      endDate: event.endDate.toISOString(),
      status: 'open',
    });
  });

  it('rejects unknown participants before saving', async () => {
    users.findSummariesByIds.mockResolvedValue([]);
    await expect(
      service.create(
        {
          name: 'Test',
          image: 'data:image/jpeg;base64,/9j/2Q==',
          startDate: '2099-10-01T12:00:00Z',
          endDate: '2099-10-02T12:00:00Z',
          participantIds: [userId.toHexString()],
        },
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate participants before saving', async () => {
    await expect(
      service.setParticipants(eventId.toHexString(), [
        userId.toHexString(),
        userId.toHexString(),
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('edits dates and participants together after the start before anyone votes', async () => {
    const started = { ...event, startDate: new Date('2020-01-01') };
    model.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(started),
    });
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(started),
    });
    const startDate = '2021-01-01T00:00:00Z';
    await service.update(eventId.toHexString(), {
      name: 'Nuevo',
      startDate,
      participantIds: [userId.toHexString()],
    });
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        $or: [{ votingRevision: 0 }, { votingRevision: { $exists: false } }],
      }),
      {
        $set: {
          name: 'Nuevo',
          startDate: new Date(startDate),
          participants: [userId],
        },
      },
      expect.anything(),
    );
  });

  it('blocks both edit endpoints after a vote, including legacy ballots', async () => {
    votes.distinct.mockReturnValue({
      exec: jest.fn().mockResolvedValue([eventId]),
    });
    await expect(
      service.update(eventId.toHexString(), { name: 'Nuevo' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.setParticipants(eventId.toHexString(), []),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('checks for a concurrent first vote atomically when editing participants', async () => {
    users.findSummariesByIds.mockResolvedValue([]);
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.setParticipants(eventId.toHexString(), []),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: eventId.toHexString(),
        status: EventStatus.OPEN,
        startDate: event.startDate,
        endDate: event.endDate,
        $or: [{ votingRevision: 0 }, { votingRevision: { $exists: false } }],
        participants: [userId],
      },
      expect.anything(),
      expect.anything(),
    );
  });

  it('does not reopen closed events', async () => {
    model.findById.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ ...event, status: EventStatus.CLOSED }),
    });
    await expect(
      service.setStatus(eventId.toHexString(), EventStatus.OPEN),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it('rejects an end date before the start', async () => {
    await expect(
      service.update(eventId.toHexString(), {
        endDate: '2099-09-01T12:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('saves a snapshot after a manual closure', async () => {
    model.findOneAndUpdate.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ ...event, status: EventStatus.CLOSED }),
    });
    await service.setStatus(eventId.toHexString(), EventStatus.CLOSED);
    expect(snapshots.capture).toHaveBeenCalledWith(eventId.toHexString());
  });

  it('recovers missing snapshots after automatic closures', async () => {
    await service.closeExpired();
    expect(snapshots.reconcile).toHaveBeenCalled();
  });

  it('closes expired open events', async () => {
    await service.closeExpired();
    expect(model.updateMany).toHaveBeenCalledWith(
      { status: EventStatus.OPEN, endDate: { $lte: expect.any(Date) as Date } },
      { $set: { status: EventStatus.CLOSED } },
    );
  });
  it('allows manual closure', async () => {
    model.findOneAndUpdate.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ ...event, status: EventStatus.CLOSED }),
    });
    expect(
      (await service.setStatus(eventId.toHexString(), EventStatus.CLOSED))
        .status,
    ).toBe(EventStatus.CLOSED);
  });
  it('notifies participants after creating the event', async () => {
    model.create.mockResolvedValue(event);
    await service.create(
      {
        name: 'Test',
        image: 'data:image/jpeg;base64,/9j/2Q==',
        startDate: event.startDate.toISOString(),
        endDate: event.endDate.toISOString(),
        participantIds: [userId.toHexString()],
      },
      user,
    );
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({ image: 'data:image/jpeg;base64,/9j/2Q==' }),
    );
    expect(notifications.eventIncluded).toHaveBeenCalledWith(event, [userId]);
    expect(model.create.mock.invocationCallOrder[0]).toBeLessThan(
      notifications.eventIncluded.mock.invocationCallOrder[0],
    );
  });
  it('notifies only newly added participants', async () => {
    const newId = new Types.ObjectId();
    users.findSummariesByIds.mockResolvedValue([
      { id: userId.toHexString(), name: 'Old' },
      { id: newId.toHexString(), name: 'New' },
    ]);
    const updated = { ...event, participants: [userId, newId] };
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(updated),
    });
    await service.setParticipants(eventId.toHexString(), [
      userId.toHexString(),
      newId.toHexString(),
    ]);
    expect(notifications.eventIncluded).toHaveBeenCalledWith(updated, [newId]);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ participants: event.participants }),
      expect.anything(),
      expect.anything(),
    );
  });
  it('does not notify existing participants again', async () => {
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(event),
    });
    await service.setParticipants(eventId.toHexString(), [
      userId.toHexString(),
    ]);
    expect(notifications.eventIncluded).toHaveBeenCalledWith(event, []);
  });
  it('does not notify when the participant update conflicts', async () => {
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.setParticipants(eventId.toHexString(), [userId.toHexString()]),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(notifications.eventIncluded).not.toHaveBeenCalled();
  });
  it('does not notify when saving the event fails', async () => {
    model.create.mockRejectedValue(new Error('Database unavailable'));
    await expect(
      service.create(
        {
          name: 'Test',
          image: 'data:image/jpeg;base64,/9j/2Q==',
          startDate: event.startDate.toISOString(),
          endDate: event.endDate.toISOString(),
          participantIds: [userId.toHexString()],
        },
        user,
      ),
    ).rejects.toThrow('Database unavailable');
    expect(notifications.eventIncluded).not.toHaveBeenCalled();
  });
  it('creates test events with the immutable tag and no invitations', async () => {
    model.create.mockResolvedValue({ ...event, isTest: true });
    const result = await service.create(
      {
        name: 'Test',
        image: 'data:image/jpeg;base64,/9j/2Q==',
        startDate: event.startDate.toISOString(),
        endDate: event.endDate.toISOString(),
        isTest: true,
        participantIds: [userId.toHexString()],
      },
      user,
    );
    expect(result.isTest).toBe(true);
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({ isTest: true }),
    );
    expect(notifications.eventIncluded).not.toHaveBeenCalled();
  });

  it('does not snapshot a manually closed test event', async () => {
    const closed = { ...event, isTest: true, status: EventStatus.CLOSED };
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(closed),
    });
    await service.setStatus(eventId.toHexString(), EventStatus.CLOSED);
    expect(snapshots.capture).not.toHaveBeenCalled();
  });

  it.each([EventStatus.OPEN, EventStatus.CLOSED])(
    'deletes %s test events and all ballots in one transaction',
    async (status) => {
      model.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ ...event, isTest: true, status }),
      });
      await service.remove(eventId.toHexString());
      expect(connection.transaction).toHaveBeenCalledTimes(1);
      expect(model.findOneAndDelete).toHaveBeenCalledWith(
        { _id: eventId.toHexString(), isTest: true },
        { session },
      );
      expect(votes.deleteMany).toHaveBeenCalledWith({ eventId }, { session });
      expect(snapshots.capture).not.toHaveBeenCalled();
    },
  );

  it('propagates ballot deletion failure to abort the transaction', async () => {
    model.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ ...event, isTest: true }),
    });
    votes.deleteMany.mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('delete failed')),
    });
    await expect(service.remove(eventId.toHexString())).rejects.toThrow(
      'delete failed',
    );
  });

  it('cannot cascade-delete official events after voting starts', async () => {
    model.findOneAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.remove(eventId.toHexString())).rejects.toMatchObject({
      status: 409,
    });
    expect(connection.transaction).not.toHaveBeenCalled();
    expect(votes.deleteMany).not.toHaveBeenCalled();
    expect(model.findOneAndDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        status: EventStatus.OPEN,
        startDate: { $gt: expect.any(Date) as Date },
      }),
    );
  });

  it('does not email newly added test participants', async () => {
    model.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ ...event, isTest: true }),
    });
    await service.setParticipants(eventId.toHexString(), [
      userId.toHexString(),
    ]);
    expect(notifications.eventIncluded).not.toHaveBeenCalled();
  });
});
