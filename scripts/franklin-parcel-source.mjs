export const FRANKLIN_PARCELS = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0';

const parcelPattern = /^29[A-Z0-9]{14,28}$/;
const fields = 'CO_NO,PARCEL_ID,PHY_ADDR1,PHY_ADDR2,PHY_CITY,PHY_ZIPCD,ASMNT_YR';

export const franklinParcelSource = {
  jurisdiction: '12037',
  county: 'Franklin',
  state: 'FL',
  label: 'Florida Department of Revenue · Franklin County assessment roll',
  url: FRANKLIN_PARCELS,
  batchLimit: 5,
  normalizeId: (value) => typeof value === 'string' ? value.trim().toUpperCase().replace(/[ -]/g, '') : '',
  validId: (id) => typeof id === 'string' && parcelPattern.test(id),
  async search({ term, parcelId }, query) {
    const id = parcelId || this.normalizeId(term);
    if (!this.validId(id)) {
      throw Object.assign(new Error('Enter a Franklin County state parcel ID beginning with 29.'), { status: 400 });
    }
    const result = await query(FRANKLIN_PARCELS, {
      where: `CO_NO = 29 AND PARCEL_ID = '${id}'`, outFields: fields,
      returnGeometry: false, resultRecordCount: 3,
    });
    const rows = result.features.flatMap(({ attributes: row }) => {
      if (row?.CO_NO !== 29 || row.PARCEL_ID !== id) return [];
      const street = String(row.PHY_ADDR1 || '').trim();
      const unit = String(row.PHY_ADDR2 || '').trim();
      const city = String(row.PHY_CITY || '').trim();
      const recordZip = String(row.PHY_ZIPCD || '').match(/^(\d{5})(?:-?\d{4})?$/)?.[1];
      if (!/^\d/.test(street) || !city || !recordZip) return [];
      const line1 = unit ? `${street} ${unit}` : street;
      const rollYear = /^\d{4}$/.test(String(row.ASMNT_YR)) ? Number(row.ASMNT_YR) : null;
      return [{ parcelId: row.PARCEL_ID, line1, city, zip: recordZip, rollYear }];
    });
    const ambiguous = result.features.length > 1 || Boolean(result.exceededTransferLimit);
    if (ambiguous) {
      throw Object.assign(new Error('The state source returned multiple rows for that parcel. Check the county record.'), { status: 409 });
    }
    return { rows, truncated: false };
  },
};
