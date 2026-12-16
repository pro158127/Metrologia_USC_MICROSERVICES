// Temporary UI account for isolated local QA. Run `create` before inspecting
// the UI and `remove` afterwards. Never use this account outside QA Compose.
const argon2 = require('../Backend/node_modules/argon2');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');

const prisma = new PrismaClient();
const email = 'qa.ui.director.20261209@example.invalid';
const password = 'QA-Only-2026!Metrologia';

async function main() {
  const mode = process.argv[2];
  if (mode === 'create') {
    const role = await prisma.roles.findFirst({ where: { NOMBRE_ROL: 'Director Técnico' } });
    if (!role) throw new Error('No se encontró el rol Director Técnico en QA.');
    const hash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
    await prisma.usuarios.upsert({
      where: { CORREO_INSTITUCION: email },
      create: {
        NOMBRE_COMPLETO: 'Director QA temporal',
        contrase_a: hash,
        ID_ROL_FK: role.ID_ROL_INCREMENT,
        CORREO_INSTITUCION: email,
        ESTADO: true,
        UPDATE_AT: new Date(),
        elminado: false,
        intentos: 0,
      },
      update: {
        NOMBRE_COMPLETO: 'Director QA temporal',
        contrase_a: hash,
        ID_ROL_FK: role.ID_ROL_INCREMENT,
        ESTADO: true,
        UPDATE_AT: new Date(),
        elminado: false,
        intentos: 0,
      },
    });
    console.log('QA UI account created');
  } else if (mode === 'remove') {
    const row = await prisma.usuarios.findUnique({ where: { CORREO_INSTITUCION: email } });
    if (row) {
      await prisma.audit_logs.deleteMany({ where: { USER_ID: row.ID_USUARIO_AUTO_INCREMENT } });
      await prisma.usuarios.delete({ where: { ID_USUARIO_AUTO_INCREMENT: row.ID_USUARIO_AUTO_INCREMENT } });
    }
    console.log('QA UI account removed');
  } else {
    throw new Error('Use create or remove.');
  }
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA UI account operation failed: ${error.message}`);
  process.exitCode = 1;
});
