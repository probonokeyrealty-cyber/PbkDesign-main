import { projectAttomMcpSection } from '../../src/app/utils/attomMcpSections.mjs';
export const addressParts = { street: '24 Sample Oak Lane', city: 'Example City', state: 'CA', zip: '90210' };
export const address = '24 Sample Oak Lane, Example City, CA 90210';
export const captured = '2026-11-17T12:00:00Z', older = '2026-11-15T12:00:00Z';
export const notes = 'Fixture call notes must remain unchanged.';
export const photo = 'https://ap.rdcpix.com/copy-fixture-front.jpg';
const sections = [
  projectAttomMcpSection('tax-history', [{ taxYear: 2025, tax: 2500 }], 'ok', captured),
  { ...projectAttomMcpSection('ownership', { names: ['Fixture owner'], ownerOccupied: false }, 'ok', older), refreshStatus: { status: 'timed_out', checkedAt: captured } },
  projectAttomMcpSection('valuation', { valuation: { value: 250000 } }, 'ok', captured),
  projectAttomMcpSection('permits', undefined, 'not_entitled', captured),
];
export const lead = {
  id: 'deal-copy-fixture', leadId: 'deal-copy-fixture', notes,
  seller: { name: 'Fixture Seller', email: 'seller@example.invalid' },
  property: { address: addressParts.street, city: addressParts.city, state: addressParts.state, zip: addressParts.zip, beds: 3, baths: 2, sqft: 1800, arv: 250000 },
  assignment: { stage: 'new' }, compliance: { dncStatus: 'blocked', tcpaConsent: 'unknown' },
  analyzer: { recordedSales: { provider: 'ATTOM', review: 'suggested', selectedIds: ['sale-a'], address: addressParts, retrievedAt: captured, sales: [
    { id: 'sale-a', address: '86 Sample Cedar Drive', soldDate: '2026-11-12', price: 240000 },
    { id: 'sale-b', address: '88 Sample Cedar Drive', soldDate: '2026-11-13', price: 260000 },
  ] } },
  deal: {
    notes,
    propertyRecordSnapshot: { source: 'attom', address, retrievedAt: captured, facts: { apn: 'FIXTURE-24', beds: 3 }, sections },
    listingSnapshot: { source: 'apify-for-sale', address, retrievedAt: captured, photoUrls: [photo], sourceLinks: [] },
  },
};
