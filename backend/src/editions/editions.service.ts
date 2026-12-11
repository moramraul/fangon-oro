import {
  DEFAULT_REVEAL_INTERVAL_SECONDS,
  galaPublication,
  publication,
  REVEAL_BATCH_SIZE,
} from '../rankings/publication';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { Edition } from './edition.schema';
import { Event, EventStatus } from '../events/schemas/event.schema';
import { RankingSnapshotsService } from '../rankings/snapshots/ranking-snapshots.service';
import { Ranking } from '../rankings/models/ranking.model';
import { editionYear } from '../votes/edition';
import { editionAwards } from './awards';

@Injectable()
export class EditionsService implements OnModuleInit {
  constructor(
    @InjectModel(Edition.name) private readonly editions: Model<Edition>,
    @InjectModel(Event.name) private readonly events: Model<Event>,
    @InjectConnection() private readonly connection: Connection,
    private readonly snapshots: RankingSnapshotsService,
  ) {}

  async onModuleInit() {
    await this.editions.init();
    if (await this.editions.exists({ status: 'open' }).exec()) return;
    const last = await this.editions.findOne().sort({ number: -1 }).exec();
    const now = new Date();
    const number = Math.max(editionYear(now), (last?.number ?? 0) + 1);
    try {
      await this.editions.create(this.newEdition(number, now));
    } catch (error: unknown) {
      if (!(
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000 &&
        (await this.editions.exists({ status: 'open' }).exec())
      ))
        throw error;
    }
  }

  private newEdition(number: number, opensAt: Date) {
    return {
      name: `Fangón de Oro ${number}`,
      number,
      status: 'open' as const,
      opensAt,
      expectedEndsAt: new Date(`${number}-12-31T23:59:59.999+01:00`),
    };
  }

  async current() {
    const edition = await this.editions.findOne({ status: 'open' }).exec();
    if (!edition) throw new ConflictException('No hay una edición abierta');
    return edition;
  }

  async find(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid edition ID');
    const edition = await this.editions.findById(id).exec();
    if (!edition) throw new NotFoundException('Edition not found');
    return edition;
  }

  async list() {
    const editions = await this.editions.find().sort({ number: -1 }).exec();
    const now = Date.now();
    return editions.map((edition) => ({
      ...this.summary(edition),
      resultsPublished: publication(edition, now).state === 'published',
    }));
  }

  async gala(id: string) {
    const edition = await this.find(id);
    const now = Date.now();
    const release = galaPublication(edition, now);
    const {
      state,
      totalParticipants,
      totalBatches,
      currentBatch,
      revealedCount,
      nextRevealAt,
      resultsAvailableAt,
      nextPositions,
    } = release;
    const entries = release.entries;
    const ranking =
      edition.finalRanking && entries.length
        ? await this.snapshots.withProfiles({
            ...edition.finalRanking,
            entries: entries.map(({ entry }) => entry),
          })
        : null;
    return {
      edition: this.summary(edition),
      status: {
        hidden: 'HIDDEN',
        revealing: 'REVEALING',
        published: 'COMPLETE',
      }[state],
      totalParticipants,
      totalBatches,
      currentBatch,
      revealedCount,
      nextRevealAt,
      resultsAvailableAt,
      nextPositions,
      serverNow: new Date(now).toISOString(),
      ranking:
        ranking?.entries.map((entry, index) => ({
          id: entry.id,
          slot: entries[index].slot,
          position: entry.position,
          name: entry.name,
          points: entry.points,
        })) ?? [],
    };
  }

  async winners(id: string, role = 'USER') {
    const edition = await this.find(id);
    const preview = edition.status === 'open';
    if (role !== 'ADMIN' && publication(edition).state !== 'published')
      throw new NotFoundException(
        'Los premios se publicarán al terminar la revelación de la clasificación',
      );
    if ((preview && role !== 'ADMIN') || (!preview && !edition.finalRanking))
      throw new NotFoundException(
        'Los premios solo están disponibles después del cierre',
      );
    const snapshot = preview ? await this.snapshots.latest() : null;
    const entries = snapshot?.editions?.[edition._id.toHexString()] ?? [];
    const sourceRanking = preview
      ? Ranking.from(
          entries.map((entry) => ({ ...entry, name: '' })),
          entries.reduce((sum, entry) => sum + entry.points, 0),
        )
      : edition.finalRanking!;
    // Preview never persists awards or performs the final random draw.
    let awards = preview
      ? editionAwards(sourceRanking, () => 0)
      : edition.awards;
    if (!awards) {
      // Persist legacy awards once, so concurrent readers cannot reroll a tie.
      const saved = await this.editions
        .findOneAndUpdate(
          { _id: edition._id, status: 'closed', awards: { $exists: false } },
          { $set: { awards: editionAwards(sourceRanking) } },
          { new: true },
        )
        .exec();
      awards = saved?.awards ?? (await this.find(id)).awards;
      if (!awards)
        throw new ConflictException('No se han podido guardar los premios');
    }
    const ranking = await this.snapshots.withProfiles(sourceRanking);
    const profiles = new Map(ranking.entries.map((entry) => [entry.id, entry]));
    const resolve = (entries: typeof awards.gold) =>
      entries.map((entry) => ({
        ...entry,
        name: profiles.get(entry.id)?.name ?? 'Usuario eliminado',
        avatar: profiles.get(entry.id)?.avatar ?? null,
      }));
    return {
      edition: this.summary(edition),
      preview,
      awards: {
        gold: resolve(awards.gold),
        silver: resolve(awards.silver),
        bronze: resolve(awards.bronze),
        goldenUnderpants: resolve(awards.goldenUnderpants),
      },
    };
  }

  summary(edition: Edition & { _id: Types.ObjectId }) {
    return {
      id: edition._id.toHexString(),
      name: edition.name,
      number: edition.number,
      status: edition.status,
      opensAt: edition.opensAt.toISOString(),
      expectedEndsAt: edition.expectedEndsAt.toISOString(),
      closedAt: edition.closedAt?.toISOString() ?? null,
    };
  }

  async createEvent(data: Omit<Partial<Event>, 'editionId'>) {
    if (data.isTest) {
      // No edition revision or saved result is modified for test events.
      const edition = await this.current();
      return this.events.create({ ...data, editionId: edition._id });
    }
    return this.connection.transaction(async (session) => {
      // Event creation and edition closure write the same document, so a
      // concurrent creation can never slip into a finalized edition.
      const edition = await this.editions
        .findOneAndUpdate(
          { status: 'open', opensAt: { $lte: new Date() } },
          { $inc: { revision: 1 } },
          { session, new: true },
        )
        .exec();
      if (!edition)
        throw new ConflictException(
          'La nueva edición todavía no ha comenzado. Espera a su hora de apertura.',
        );
      const [event] = await this.events.create(
        [{ ...data, editionId: edition._id }],
        { session },
      );
      if (event.status === EventStatus.CLOSED)
        await this.snapshots.capture(event._id.toHexString(), session);
      return event;
    });
  }

  private async closedResult(
    edition: Edition & { _id: Types.ObjectId },
    session?: ClientSession,
  ) {
    const query = this.editions
      .findOne({ number: { $gt: edition.number } })
      .sort({ number: 1 });
    if (session) query.session(session);
    const next = await query.exec();
    return {
      closed: {
        ...this.summary(edition),
        finalRanking: edition.finalRanking,
        awards: edition.awards,
      },
      opened: next ? this.summary(next) : null,
    };
  }

  async close(id: string, closedBy: Types.ObjectId) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid edition ID');
    const existing = await this.find(id);
    if (existing.status === 'closed') return this.closedResult(existing);
    await this.snapshots.initialize();
    return this.connection.transaction(async (session) => {
      const now = new Date();
      const edition = await this.editions
        .findOneAndUpdate(
          { _id: id, status: 'open', opensAt: { $lte: now } },
          {
            $set: { status: 'closed', closedAt: now, closedBy },
            $inc: { revision: 1 },
          },
          { session, new: true },
        )
        .exec();
      if (!edition) {
        const current = await this.editions
          .findById(id)
          .session(session)
          .exec();
        if (current?.status === 'closed')
          return this.closedResult(current, session);
        throw new ConflictException('La edición todavía no ha comenzado');
      }
      await this.events
        .updateMany(
          {
            editionId: edition._id,
            status: EventStatus.OPEN,
            $or: [{ isTest: { $ne: true } }, { endDate: { $lte: now } }],
          },
          { $set: { status: EventStatus.CLOSED } },
          { session },
        )
        .exec();
      const closed = await this.events
        .find({
          editionId: edition._id,
          status: EventStatus.CLOSED,
          isTest: { $ne: true },
        })
        .session(session)
        .sort({ endDate: 1, _id: 1 })
        .exec();
      for (const event of closed)
        await this.snapshots.capture(event._id.toHexString(), session);
      const snapshot = await this.snapshots.latest(session);
      const entries = snapshot?.editions?.[edition._id.toHexString()] ?? [];
      const {
        scope,
        totalPoints,
        entries: rankedEntries,
        leaderIds,
      } = Ranking.from(
        entries.map((entry) => ({ ...entry, name: '' })),
        entries.reduce((sum, entry) => sum + entry.points, 0),
      );
      const finalRanking = this.snapshots.withoutProfiles({
        scope,
        totalPoints,
        entries: rankedEntries,
        leaderIds,
      });
      const awards = editionAwards(finalRanking);
      const revealStartedAt = new Date();
      const configured = Number(process.env.RANKING_REVEAL_INTERVAL_SECONDS);
      const revealIntervalSeconds =
        Number.isSafeInteger(configured) &&
        configured > 0 &&
        configured <= 2147483647
          ? configured
          : DEFAULT_REVEAL_INTERVAL_SECONDS;
      const revealBatchSize = REVEAL_BATCH_SIZE;
      await this.editions
        .updateOne(
          { _id: edition._id },
          {
            $set: {
              finalRanking,
              awards,
              revealStartedAt,
              revealIntervalSeconds,
              revealBatchSize,
            },
          },
          { session },
        )
        .exec();
      const opensAt = new Date(now.getTime() + 60000);
      const nextNumber = Math.max(edition.number + 1, editionYear(opensAt));
      const [next] = await this.editions.create(
        [this.newEdition(nextNumber, opensAt)],
        { session },
      );
      return {
        closed: { ...this.summary(edition), finalRanking, awards },
        opened: this.summary(next),
      };
    });
  }
}
