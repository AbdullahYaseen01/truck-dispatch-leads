// Tells mobile numbers apart from landline and internet (VoIP) numbers such as Google Voice, for free.
// Source: NANPA's public number-block files, which name the carrier each block of 1,000 numbers (NPA-NXX-X)
// was given to. Google Voice, TextNow and similar apps get their numbers from VoIP carriers such as Bandwidth,
// Onvoy/Inteliquent, Level 3 and Peerless. Limit: a number ported later (say, a T-Mobile number moved to Google Voice)
// still shows its original carrier; only a paid lookup can see ports.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BASE = 'https://reports.nanpa.com/public/';
const BLOCKS = 'ThousandsBlockAssignment_All_Augmented.zip';
const CODES = 'CoCodeAssignment_Utilized_AllStates_Public.zip';

const VOIP = /BANDWIDTH|ONVOY|INTELIQUENT|NEUTRAL TANDEM|LEVEL 3|GOOGLE|TWILIO|PEERLESS|TELNYX|TEXTNOW|ENFLICK|YMAX|MAGICJACK|VONAGE|OOMA|TELIAX|SINCH|INTELEPEER|VOXBONE|COMMIO|THINQ|VOIP|BROADVOICE|8X8|RINGCENTRAL|O1 COMM|SKYPE|NEXTIVA|DIALPAD|BRIGHTLINK|ISOMEDIA|NUSO|VOXOX|FRACTEL|ZIPWHIP|ANVEO|TON80/;
const MOBILE = /WIRELESS|CELLULAR|CINGULAR|CELLCO|OMNIPOINT|T-MOBILE|MOBILE|SPRINT SPECTRUM|SPRINTCOM|STPCS|METRO ?PCS|POWERTEL|AERIAL COMM|\bPCS\b|SUNCOM|NEXTEL|CRICKET|VOICESTREAM|ALLTEL|BOOST/;
const PAGER = /SPOK|AMERICAN MESSAGING|PAGING|ARCH WIRELESS|METROCALL/;

/** 'mobile' | 'voip' | 'pager' | 'landline' | 'unknown' for a carrier name from NANPA. */
export function lineType(carrier) {
  const c = String(carrier || '').toUpperCase().trim();
  if (!c || c === 'MULTIPLE OCN LISTING') return 'unknown';
  if (VOIP.test(c)) return 'voip';
  if (PAGER.test(c)) return 'pager';
  if (MOBILE.test(c)) return 'mobile';
  return 'landline';
}

// The NANPA files are zips holding one text file each; read that file without a zip library.
function unzipFirst(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const cd = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cd + 10), size = buf.readUInt32LE(cd + 20), local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + size);
  return (method === 8 ? zlib.inflateRawSync(data) : data).toString('latin1');
}

async function download(name, cacheDir, maxAgeDays) {
  const file = path.join(cacheDir, name);
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < maxAgeDays * 864e5) return fs.readFileSync(file);
  const res = await fetch(BASE + name);
  if (!res.ok) throw new Error(`NANPA ${name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, buf);
  return buf;
}

const splitCsv = (line) => [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => m[2] ?? m[1]).slice(0, -1);

/** Loads NANPA's block and code holders once; returns lookup(phone) -> { line, carrier }. */
export async function loadPhoneLines({ cacheDir = 'data/nanpa', maxAgeDays = 7 } = {}) {
  const blocks = new Map(); // 'NPANXXX' (7 digits) -> carrier
  for (const line of unzipFirst(await download(BLOCKS, cacheDir, maxAgeDays)).split(/\r?\n/).slice(1)) {
    const f = splitCsv(line); // Region,State,NPA,NXX,X,STATUS,Code Holder,...,Assigned To(12),OCN(13)
    if (f.length > 12) blocks.set(f[2] + f[3] + f[4], (f[12] || f[6] || '').trim());
  }
  const codes = new Map(); // 'NPANXX' -> carrier holding the whole code
  for (const line of unzipFirst(await download(CODES, cacheDir, maxAgeDays)).split(/\r?\n/).slice(1)) {
    const f = line.split('\t'); // State, NPA-NXX, OCN, Company, ...
    if (f[1]) codes.set(f[1].trim().replace('-', ''), (f[3] || '').replace(/"/g, '').trim());
  }
  return (phone) => {
    let d = String(phone || '').replace(/\D/g, '');
    if (d.length === 11 && d[0] === '1') d = d.slice(1);
    if (d.length !== 10) return { line: 'unknown', carrier: '' };
    const carrier = blocks.get(d.slice(0, 7)) || codes.get(d.slice(0, 6)) || '';
    return { line: lineType(carrier), carrier };
  };
}
