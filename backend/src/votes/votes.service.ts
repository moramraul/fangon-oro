import { RankingSnapshotsService } from '../rankings/snapshots/ranking-snapshots.service';
import { RankingEntry } from '../rankings/models/ranking.model';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { EventsService } from '../events/events.service';
import {
  Event,
  EventStatus,
  EventSummaryStatus,
} from '../events/schemas/event.schema';
import { UserDocument } from '../users/schemas/user.schema';
import { Vote } from './schemas/vote.schema';
import { EditionsService } from '../editions/editions.service';
import { publication } from '../rankings/publication';
import { requireClosedEvent } from '../events/require-closed-event';

export interface EventResults {
  eventId: string;
  status: EventSummaryStatus;
  calculatedAt?: string | null;
  totalVotes: number | null;
  totalPoints: number;
  participantCount: number;
  participationPercentage: number | null;
  candidates: (Omit<RankingEntry, 'position'> & { position?: number })[];
  leaderIds: string[];
}

@Injectable()
export class VotesService implements OnModuleInit {
  private readonly logger = new Logger(VotesService.name);

  constructor(
    @InjectModel(Vote.name) private readonly voteModel: Model<Vote>,
    @InjectModel(Event.name) private readonly eventModel: Model<Event>,
    @InjectConnection() private readonly connection: Connection,
    private readonly eventsService: EventsService,
    private readonly snapshots: RankingSnapshotsService,
    private readonly editions: EditionsService,
  ) {}

  async onModuleInit() {
    // Wait for the unique index before accepting requests.
    await this.voteModel.init();
  }

  async cast(
    eventId: string,
    candidateIds: string[],
    user: UserDocument,
    justifications?: string[],
  ) {
    const logContext = { eventId, voterId: user._id.toHexString() };
    this.logger.log({ message: 'Vote submission received', ...logContext });
    const detail = await this.eventsService.getDetail(eventId, user);
    if (
      !detail.participants.some(
        (participant) => participant.id === user._id.toHexString(),
      )
    ) {
      throw new ForbiddenException('Only participants can vote');
    }
    if (
      !Array.isArray(candidateIds) ||
      candidateIds.length !== 3 ||
      candidateIds.some((id) => !Types.ObjectId.isValid(id))
    )
      throw new BadRequestException('Select exactly three valid candidates');
    const ids = candidateIds.map((id) => new Types.ObjectId(id));
    if (new Set(ids.map((id) => id.toHexString())).size !== 3)
      throw new BadRequestException('Candidates must be distinct');
    if (ids.some((id) => id.equals(user._id)))
      throw new BadRequestException('You cannot vote for yourself');
    if (
      ids.some(
        (id) =>
          !detail.participants.some(
            (participant) => participant.id === id.toHexString(),
          ),
      )
    )
      throw new BadRequestException('Candidates must participate in the event');
    if (
      justifications != null &&
      (!Array.isArray(justifications) ||
        justifications.length !== 3 ||
        justifications.some(
          (text) => typeof text !== 'string' || text.length > 500,
        ))
    )
      throw new BadRequestException(
        'Justifications must contain three texts of at most 500 characters',
      );
    const allocations = ids.map((id, index) => ({
      votedUserId: id,
      points: [5, 3, 1][index],
      ...(justifications?.[index]?.trim()
        ? { justification: justifications[index].trim() }
        : {}),
    }));
    try {
      const result = await this.connection.transaction(async (session) => {
        const event = await this.eventModel
          .findOneAndUpdate(
            {
              _id: eventId,
              status: EventStatus.OPEN,
              startDate: { $lte: new Date() },
              endDate: { $gt: new Date() },
              participants: { $all: [user._id, ...ids] },
            },
            { $inc: { votingRevision: 1 } },
            { session, new: true },
          )
          .exec();
        if (!event) throw new ConflictException('Voting is not open');
        const [vote] = await this.voteModel.create(
          [{ eventId: event._id, voterId: user._id, allocations }],
          { session },
        );
        const totalVotes = await this.voteModel
          .countDocuments({
            eventId: event._id,
            voterId: { $in: event.participants },
          })
          .session(session)
          .exec();
        if (totalVotes === event.participants.length) {
          await this.eventModel
            .updateOne(
              { _id: event._id, status: EventStatus.OPEN },
              { $set: { status: EventStatus.CLOSED } },
              { session },
            )
            .exec();
        }
        if (totalVotes === event.participants.length && !event.isTest)
          await this.snapshots.capture(eventId, session);
        return this.response(vote);
      });
      this.logger.log({ message: 'Vote saved', ...logContext });
      return result;
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      ) {
        throw new ConflictException('You have already voted in this event');
      }
      throw error;
    }
  }

  async mine(eventId: string, user: UserDocument) {
    await this.eventsService.getDetail(eventId, user);
    const vote = await this.voteModel
      .findOne({ eventId, voterId: user._id })
      .exec();
    return vote ? this.response(vote) : null;
  }

  async results(eventId: string, user: UserDocument): Promise<EventResults> {
    const event = await this.eventsService.getDetail(eventId, user);
    requireClosedEvent(event);
    if (event.isTest)
      throw new ConflictException('Test events do not have rankings');
    await this.requirePublished(event.editionId, user.role);
    if (event.status === EventStatus.CLOSED) {
      const snapshot = await this.snapshots.forEvent(event.id);
      if (!snapshot?.eventRanking)
        throw new ServiceUnavailableException(
          'Event snapshot is not available yet',
        );
      const ranking = snapshot.eventRanking;
      const candidates: RankingEntry[] = ranking.entries;
      // Older snapshots preserve scores but did not record participation counts.
      const totalVotes = snapshot.totalVotes ?? null;
      const participantCount =
        snapshot.participantCount ?? ranking.entries.length;
      return {
        eventId: event.id,
        status: EventStatus.CLOSED,
        calculatedAt: snapshot.calculatedAt?.toISOString() ?? null,
        totalVotes,
        totalPoints: ranking.totalPoints,
        participantCount,
        participationPercentage:
          totalVotes === null
            ? null
            : participantCount
              ? Math.round((totalVotes / participantCount) * 10000) / 100
              : 0,
        candidates,
        leaderIds: ranking.leaderIds,
      };
    }
    throw new ConflictException(
      'Results are only available after the event closes',
    );
  }

  private async requirePublished(editionId: string | undefined, role: string) {
    if (
      role !== 'ADMIN' &&
      editionId &&
      publication(await this.editions.find(editionId)).state !== 'published'
    )
      throw new ConflictException(
        'Results are available after the season winner is revealed',
      );
  }

  async responses(eventId: string, role = 'USER') {
    const event = await this.eventsService.getResponsesDetail(eventId);
    requireClosedEvent(event);
    if (!event.isTest) await this.requirePublished(event.editionId, role);
    // Project each allocation separately, discarding all ballot/author metadata.
    const entries = await this.voteModel
      .aggregate<{
        candidateId: Types.ObjectId;
        points: number;
        justification: string;
      }>([
        { $match: { eventId: new Types.ObjectId(event.id) } },
        { $unwind: '$allocations' },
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
      ])
      .exec();
    const snapshot = await this.snapshots.forEvent(event.id);
    const names = new Map(
      (snapshot?.eventRanking?.entries ?? event.participants).map(
        (participant) => [participant.id, participant.name],
      ),
    );
    return entries
      .map((entry) => ({
        participantName:
          names.get(entry.candidateId.toHexString()) ?? 'Participante',
        points: entry.points,
        justification: entry.justification.trim(),
        // Stable content ordering must not reveal ballot grouping or insertion order.
      }))
      .sort(
        (a, b) =>
          a.participantName.localeCompare(b.participantName) ||
          b.points - a.points ||
          a.justification.localeCompare(b.justification),
      );
  }

  private response(vote: Vote) {
    return {
      eventId: vote.eventId.toHexString(),
      allocations: (
        vote.allocations ??
        (vote.votedUserId ? [{ votedUserId: vote.votedUserId, points: 1 }] : [])
      ).map((entry) => ({
        votedUserId: entry.votedUserId.toHexString(),
        points: entry.points,
        ...('justification' in entry && entry.justification
          ? { justification: entry.justification }
          : {}),
      })),
      createdAt: vote.createdAt.toISOString(),
    };
  }
}
