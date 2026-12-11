const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const uri = process.env.GALA_TEST_MONGODB_URI ?? '';
if (
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/fangon_gala_[a-z0-9_]+\?replicaSet=[a-zA-Z0-9_-]+$/.test(
    uri,
  )
) {
  throw new Error(
    'Use GALA_TEST_MONGODB_URI con un replica set local y una base fangon_gala_*',
  );
}

async function seed() {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  const editions = db.collection('editions');
  const users = db.collection('users');
  const events = db.collection('events');
  const votes = db.collection('votes');
  const now = new Date();
  const editionId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const password = 'Gala-local-2026!';
  const passwordHash = await bcrypt.hash(password, 10);
  const people = Array.from({ length: 25 }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    name: `Participante ${String(i + 1).padStart(2, '0')}`,
    email: `gala.${i + 1}@example.com`,
    role: i === 0 ? 'ADMIN' : 'USER',
    isActive: true,
    sessionVersion: 0,
    passwordPromptSeen: true,
    passwordHash,
    createdAt: now,
    updatedAt: now,
  }));
  const participants = people.map((user) => user._id);
  await mongoose.connection.transaction(async (session) => {
    for (const collection of [editions, users, events, votes]) {
      if (await collection.findOne({}, { session, projection: { _id: 1 } })) {
        throw new Error(
          'La base de prueba debe estar vacía y el backend debe estar apagado.',
        );
      }
    }
    await editions.insertOne(
      {
        _id: editionId,
        name: 'Fangón de Oro 2026',
        number: 2026,
        status: 'open',
        opensAt: new Date(+now - 3600000),
        expectedEndsAt: new Date(+now + 7200000),
        revision: 0,
        createdAt: now,
        updatedAt: now,
      },
      { session },
    );
    await users.insertMany(people, { session });
    await events.insertOne(
      {
        _id: eventId,
        editionId,
        name: 'Votación local para la gala',
        status: 'open',
        startDate: new Date(+now - 600000),
        endDate: new Date(+now + 3600000),
        participants,
        createdBy: participants[0],
        votingRevision: 0,
        createdAt: now,
        updatedAt: now,
      },
      { session },
    );
    const selections = [
      [0, 1, 2],
      [0, 1, 3],
      [0, 2, 4],
      [0, 3, 5],
      [2, 3, 4],
    ];
    await votes.insertMany(
      selections.map((ballot, index) => ({
        eventId,
        voterId: participants[19 + index],
        createdAt: now,
        allocations: ballot.map((selected, rank) => ({
          votedUserId: participants[selected],
          points: [5, 3, 1][rank],
          justification: 'Voto de prueba local',
        })),
      })),
      { session },
    );
  });

  console.log(
    JSON.stringify(
      {
        editionId,
        eventId,
        admin: people[0].email,
        user: people[1].email,
        password,
      },
      null,
      2,
    ),
  );
}

seed()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
