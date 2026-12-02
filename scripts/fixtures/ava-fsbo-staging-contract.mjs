export const fsboStagingFlag = '--fsbo-staging-fixture';
export const fsboMockUrl = 'https://fsbo-staging.invalid/authorized-feed';
export const validFsboToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

export function fsboMockPayload() {
  const checkedAt = new Date().toISOString();
  const facts = { state: 'CA', homeType: 'single_family', condition: 'maintained', beds: 2, baths: 1,
    sqft: 1200, lat: 34, lon: -118 };
  return {
    source: 'Authorized staging mock', scope: { type: 'zip', value: '90221' }, complete: true,
    listings: Array.from({ length: 6 }, (_, i) => ({
      ...facts, id: 'home-' + i, address: i + ' Fixture Way, Example, CA', zip: '90221',
      url: 'https://fsbo-staging.invalid/listings/' + i, listingType: 'fsbo', status: 'active', askingPrice: 300000, checkedAt,
      occupancy: { status: 'owner_occupied', basis: 'seller_confirmed', checkedAt, url: 'https://fsbo-staging.invalid/occupancy/' + i },
      comps: [400000, 425000, 450000].map((price, n) => ({
        ...facts, id: 'sale-' + n, address: n + ' Fixture Closed Sale Way', url: 'https://fsbo-staging.invalid/sales/' + n,
        status: 'closed', soldAt: checkedAt, price,
      })),
    })),
  };
}
