// Display names and ordering for the firm's three service lines.
//
// The catalog is 21 services (see prisma/seed.ts), which is too many for a flat
// dropdown — the category exists so they can be grouped. This file is the one
// place that turns a stored enum value into something a person reads, so a
// category cannot end up labelled "Tax consultancy" on one page and
// "Tax Consultancy" on the next.
//
// Order is the firm's own, not alphabetical: Accounting is the bulk of the work
// and Business Consultancy the least frequent, so the list reads in roughly the
// order someone is looking for something. Alphabetical would open on Accounting
// and then jump to Business Consultancy before Tax.
import type { ServiceCategory } from "../../generated/prisma/enums";

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  accounting: "Accounting",
  tax_consultancy: "Tax Consultancy",
  business_consultancy: "Business Consultancy",
};

// Typed as the enum's keys, so adding a category to the schema without giving
// it a place here is a type error rather than a service that quietly vanishes
// from the dropdown.
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS) as ServiceCategory[];

// Buckets services under their category, in the order above, skipping any
// category with nothing in it. Takes the minimum it needs rather than a Service
// row, so a caller can select just the columns it renders.
export function groupByCategory<T extends { category: ServiceCategory }>(
  services: T[],
): { category: ServiceCategory; label: string; services: T[] }[] {
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    services: services.filter((service) => service.category === category),
  })).filter((group) => group.services.length > 0);
}
