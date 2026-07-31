// Seeds the service catalog: the firm's 20 services across three categories,
// each with its fixed, ordered stage template. Assignment creation copies a
// service's template into Stage rows (see createAssignment) — that mechanism is
// untouched here; this file only supplies the catalog it reads from.
//
// Idempotent, so it is safe to re-run: services are upserted by name, stage
// templates by (serviceId, order), and any template left over from a longer
// previous list is deleted. Editing a list below and re-running converges the
// database to exactly what is written here.
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import type { ServiceCategory } from "../generated/prisma/enums";

// ---------------------------------------------------------------------------
// DRAFT DEFAULTS — NOT CONFIRMED WORKFLOW.
//
// Every stage list below except Accounting & Bookkeeping's is a provisional
// first cut. They exist so each service has a working template and assignments
// can be created against it; they have NOT been reviewed with the manager, and
// the real stages for several of these services are likely to differ in count,
// naming and order. Confirm each list with the manager before the firm's real
// work is tracked against it, then edit here and re-run the seed.
//
// Accounting & Bookkeeping (Data Entry -> Review -> MIS) is the exception: it
// is the one list confirmed in the brief, and it is unchanged.
//
// Editing a list only affects assignments created afterwards. Stages are copied
// at creation time, so assignments already in flight keep the stages they were
// generated with — which is what makes revising these lists later safe.
// ---------------------------------------------------------------------------

type ServiceDefinition = {
  name: string;
  category: ServiceCategory;
  stages: string[];
};

const SERVICES: ServiceDefinition[] = [
  // --- Accounting ----------------------------------------------------------
  {
    // Confirmed in the brief. Renamed from "Accounting"; stages unchanged.
    name: "Accounting & Bookkeeping",
    category: "accounting",
    stages: ["Data Entry", "Review", "MIS"],
  },
  {
    name: "Accounts Payable Outsourcing",
    category: "accounting",
    stages: ["Invoice Collection", "Data Entry", "Review", "Payment Processing"],
  },
  {
    name: "Accounting System Analysis",
    category: "accounting",
    stages: ["Information Gathering", "Analysis", "Recommendations", "Report Delivery"],
  },
  {
    name: "Updating Backlog Accounts",
    category: "accounting",
    stages: ["Document Collection", "Data Entry", "Reconciliation", "Review"],
  },
  {
    name: "Accounting Supervision",
    category: "accounting",
    stages: ["Review Setup", "Periodic Review", "Sign-off"],
  },
  {
    name: "Inventory Verification & Asset Tagging",
    category: "accounting",
    stages: ["Site Visit Scheduling", "Physical Verification", "Tagging", "Report Delivery"],
  },
  {
    name: "MIS Reporting",
    category: "accounting",
    stages: ["Data Collection", "Report Preparation", "Review", "Delivery"],
  },
  {
    name: "Review and Verification of Payment",
    category: "accounting",
    stages: ["Payment Request Received", "Verification", "Approval", "Processed"],
  },

  // --- Tax consultancy -----------------------------------------------------
  {
    name: "VAT",
    category: "tax_consultancy",
    stages: ["Data Collection", "Return Preparation", "Review", "Filing"],
  },
  {
    name: "Corporate Tax",
    category: "tax_consultancy",
    stages: ["Data Collection", "Computation", "Review", "Filing"],
  },
  {
    name: "Transfer Pricing",
    category: "tax_consultancy",
    stages: ["Information Gathering", "Documentation", "Review", "Filing"],
  },
  {
    name: "Economic Substance Regulations (ESR)",
    category: "tax_consultancy",
    stages: ["Data Collection", "Assessment", "Report Filing", "Confirmation"],
  },
  {
    name: "E-Invoicing Service",
    category: "tax_consultancy",
    stages: ["Setup", "Testing", "Go-Live", "Support"],
  },

  // --- Business consultancy ------------------------------------------------
  {
    name: "Mainland Company Incorporation",
    category: "business_consultancy",
    stages: ["Document Collection", "Application Submission", "Approval Pending", "License Issued"],
  },
  {
    name: "Free Zone Business Setup",
    category: "business_consultancy",
    stages: ["Document Collection", "Application Submission", "Approval Pending", "License Issued"],
  },
  {
    name: "Company Secretarial Services",
    category: "business_consultancy",
    stages: ["Request Received", "Document Preparation", "Filing", "Completed"],
  },
  {
    name: "Liquidation/De-registration",
    category: "business_consultancy",
    stages: ["Application", "Clearance Collection", "Filing", "Deregistered"],
  },
  {
    name: "Ultimate Beneficial Ownership",
    category: "business_consultancy",
    stages: ["Data Collection", "Filing", "Confirmation"],
  },
  {
    name: "ADGM Regulated License",
    category: "business_consultancy",
    stages: ["Application", "Regulator Review", "License Issued"],
  },
  {
    name: "Contractor Classification",
    category: "business_consultancy",
    stages: ["Assessment", "Documentation", "Confirmation"],
  },
  {
    name: "PRO Services in Abu Dhabi",
    category: "business_consultancy",
    stages: ["Request Received", "Processing", "Completed"],
  },
];

// Stage 1 seeded a single service called "Accounting", and existing assignments
// reference it by id. Renaming that row keeps them pointing at the same
// service; upserting "Accounting & Bookkeeping" on its own would insert a
// second row and strand them under the old name. Runs before the upserts so the
// rename cannot collide with the unique index on name.
async function renameLegacyAccountingService() {
  const renamed = await prisma.service.updateMany({
    where: { name: "Accounting" },
    data: { name: "Accounting & Bookkeeping" },
  });

  if (renamed.count > 0) {
    console.log('Renamed service "Accounting" -> "Accounting & Bookkeeping".');
  }
}

async function seedService({ name, category, stages }: ServiceDefinition) {
  const service = await prisma.service.upsert({
    where: { name },
    update: { category },
    create: { name, category },
  });

  for (const [order, stageName] of stages.entries()) {
    await prisma.stageTemplate.upsert({
      where: { serviceId_order: { serviceId: service.id, order } },
      update: { name: stageName },
      create: { serviceId: service.id, name: stageName, order },
    });
  }

  // Drop templates past the end of the list, so shortening a list does not
  // leave a trailing stage behind that nothing here declares.
  await prisma.stageTemplate.deleteMany({
    where: { serviceId: service.id, order: { gte: stages.length } },
  });
}

async function main() {
  await renameLegacyAccountingService();

  for (const definition of SERVICES) {
    await seedService(definition);
  }

  const stageCount = SERVICES.reduce((total, service) => total + service.stages.length, 0);
  console.log(`Seeded ${SERVICES.length} services with ${stageCount} stage templates.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
