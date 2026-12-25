export interface AgencyConfig {
  id: string;
  name: string;
  city: string;
  gtfs: string;
  /** GTFS-realtime, where the agency publishes it without a key. */
  positions?: string;
  updates?: string;
  /** Keep only these routes, matched on route_long_name. */
  only?: RegExp;
}

/**
 * Every Texas agency with an open, current GTFS feed.
 * The compiler skips feeds that are unreachable or whose calendar has run out, so a dead URL is harmless.
 */
export const AGENCIES: AgencyConfig[] = [
  {
    id: 'capmetro',
    name: 'CapMetro',
    city: 'Austin',
    gtfs: 'https://data.texas.gov/download/r4v4-vz24/application/zip',
    positions: 'https://data.texas.gov/download/eiei-9rpf/application%2Foctet-stream',
    updates: 'https://data.texas.gov/download/rmk2-acnw/application%2Foctet-stream',
  },
  {
    id: 'via',
    name: 'VIA',
    city: 'San Antonio',
    gtfs: 'https://www.viainfo.net/BusService/google_transit.zip',
    positions: 'http://gtfs.viainfo.net/vehicle/vehiclepositions.pb',
    updates: 'http://gtfs.viainfo.net/tripupdate/tripupdates.pb',
  },
  { id: 'dart', name: 'DART', city: 'Dallas', gtfs: 'https://www.dart.org/transitdata/latest/google_transit.zip' },
  { id: 'metro', name: 'METRO', city: 'Houston', gtfs: 'https://metro.resourcespace.com/pages/download.php?ref=4835&ext=zip' },
  { id: 'trinity', name: 'Trinity Metro', city: 'Fort Worth', gtfs: 'https://gtfsdata.ridetm.org/gtfs/fwtatransitdata.zip' },
  {
    id: 'amtrak',
    name: 'Amtrak',
    city: 'Texas',
    gtfs: 'https://content.amtrak.com/content/gtfs/GTFS.zip',
    only: /^(Texas Eagle|Sunset Limited|Heartland Flyer)$/,
  },
  { id: 'sunmetro', name: 'Sun Metro', city: 'El Paso', gtfs: 'https://transit.sunmetro.net/google_transit/google_transit.zip' },
  { id: 'laredo', name: 'El Metro', city: 'Laredo', gtfs: 'https://gtfs.remix.com/el_metro_laredo_transit_us.zip' },
  { id: 'lubbock', name: 'Citibus', city: 'Lubbock', gtfs: 'https://api.us.sparelabs.com/v1/fixedRoute/public/7d762b49-17a7-400a-b4bc-eeb204534a32/gtfs.zip' },
  { id: 'galveston', name: 'Island Transit', city: 'Galveston', gtfs: 'https://gtfs.remix.com/island_transit_us.zip' },
  { id: 'mcallen', name: 'Metro McAllen', city: 'McAllen', gtfs: 'https://mcallen.net/metro/assets/resources/GTFS%20-%20TransLoc.zip' },
  { id: 'fortbend', name: 'Fort Bend Transit', city: 'Sugar Land', gtfs: 'https://www.fortbendcountytx.gov/sites/default/files/document-central/document-central/public-transportation-documents/FortBendGTFS.Zip' },
  { id: 'ezrider', name: 'EZ-Rider', city: 'Midland-Odessa', gtfs: 'https://nebula.wsimg.com/d1765d43782cc9d2d026c4925e8a189b?AccessKeyId=9E919CD400BCF69A0E80&disposition=0&alloworigin=1' },
  { id: 'thehop', name: 'The HOP', city: 'Killeen-Temple', gtfs: 'https://www.takethehop.com/Google/google_transit.zip' },
  { id: 'concho', name: 'Concho Valley Transit', city: 'San Angelo', gtfs: 'https://passio3.com/conchovt/passioTransit/gtfs/google_transit.zip' },
  { id: 'longview', name: 'Longview Transit', city: 'Longview', gtfs: 'https://cloud.longviewtexas.gov/maps/LongviewTransitGTFS/LongviewTransitGTFS.zip' },
  { id: 'tline', name: 'T-Line', city: 'Texarkana', gtfs: 'https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/11728/texarkanaurbantransit-tx-us.zip' },
  { id: 'star', name: 'STAR Transit', city: 'Balch Springs', gtfs: 'https://data.trilliumtransit.com/gtfs/startransit-tx-us/startransit-tx-us.zip' },
];
