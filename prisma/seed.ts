// Seeds the service catalog. Stage 1 only confirms the Accounting stage list
// (brief section 2); other service types get their stage templates added
// once confirmed, per the brief's "out of scope: editable templates" note.
import "dotenv/config";
import { prisma } from "../src/lib/prisma";

const ACCOUNTING_STAGES = ["Data Entry", "Review", "MIS"];

async function main() {
  const accounting = await prisma.service.upsert({
    where: { name: "Accounting" },
    update: {},
    create: { name: "Accounting" },
  });

  for (const [index, name] of ACCOUNTING_STAGES.entries()) {
    await prisma.stageTemplate.upsert({
      where: { serviceId_order: { serviceId: accounting.id, order: index } },
      update: { name },
      create: { serviceId: accounting.id, name, order: index },
    });
  }

  console.log(`Seeded service "${accounting.name}" with ${ACCOUNTING_STAGES.length} stages.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
