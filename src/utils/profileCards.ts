export type AvatarGender = 'male' | 'female' | 'neutral';

export interface CountryInfo {
  name: string;
  dialCode: string;
  flag: string;
}

/**
 * Longest-prefix international calling code table (ITU-T E.164).
 * Covers Africa, Europe, Americas, Asia, Middle East, and Oceania.
 */
const DIAL_CODE_TABLE: ReadonlyArray< readonly [prefix: string, name: string, flag: string] > = [
  // 4-digit NANP / Caribbean / territories
  ['1242', 'Bahamas', '🇧🇸'],
  ['1246', 'Barbados', '🇧🇧'],
  ['1268', 'Antigua & Barbuda', '🇦🇬'],
  ['1284', 'British Virgin Islands', '🇻🇬'],
  ['1340', 'U.S. Virgin Islands', '🇻🇮'],
  ['1345', 'Cayman Islands', '🇰🇾'],
  ['1441', 'Bermuda', '🇧🇲'],
  ['1473', 'Grenada', '🇬🇩'],
  ['1649', 'Turks & Caicos', '🇹🇨'],
  ['1664', 'Montserrat', '🇲🇸'],
  ['1670', 'Northern Mariana Islands', '🇲🇵'],
  ['1671', 'Guam', '🇬🇺'],
  ['1684', 'American Samoa', '🇦🇸'],
  ['1721', 'Sint Maarten', '🇸🇽'],
  ['1758', 'Saint Lucia', '🇱🇨'],
  ['1767', 'Dominica', '🇩🇲'],
  ['1784', 'Saint Vincent', '🇻🇨'],
  ['1787', 'Puerto Rico', '🇵🇷'],
  ['1809', 'Dominican Republic', '🇩🇴'],
  ['1829', 'Dominican Republic', '🇩🇴'],
  ['1849', 'Dominican Republic', '🇩🇴'],
  ['1868', 'Trinidad & Tobago', '🇹🇹'],
  ['1869', 'Saint Kitts & Nevis', '🇰🇳'],
  ['1876', 'Jamaica', '🇯🇲'],
  ['1939', 'Puerto Rico', '🇵🇷'],
  // 3-digit Africa
  ['211', 'South Sudan', '🇸🇸'],
  ['212', 'Morocco', '🇲🇦'],
  ['213', 'Algeria', '🇩🇿'],
  ['216', 'Tunisia', '🇹🇳'],
  ['218', 'Libya', '🇱🇾'],
  ['220', 'Gambia', '🇬🇲'],
  ['221', 'Senegal', '🇸🇳'],
  ['222', 'Mauritania', '🇲🇷'],
  ['223', 'Mali', '🇲🇱'],
  ['224', 'Guinea', '🇬🇳'],
  ['225', 'Côte d’Ivoire', '🇨🇮'],
  ['226', 'Burkina Faso', '🇧🇫'],
  ['227', 'Niger', '🇳🇪'],
  ['228', 'Togo', '🇹🇬'],
  ['229', 'Benin', '🇧🇯'],
  ['230', 'Mauritius', '🇲🇺'],
  ['231', 'Liberia', '🇱🇷'],
  ['232', 'Sierra Leone', '🇸🇱'],
  ['233', 'Ghana', '🇬🇭'],
  ['234', 'Nigeria', '🇳🇬'],
  ['235', 'Chad', '🇹🇩'],
  ['236', 'Central African Republic', 'CF'],
  ['237', 'Cameroon', '🇨🇲'],
  ['238', 'Cape Verde', '🇨🇻'],
  ['239', 'São Tomé & Príncipe', '🇸🇹'],
  ['240', 'Equatorial Guinea', '🇬🇶'],
  ['241', 'Gabon', '🇬🇦'],
  ['242', 'Congo', '🇨🇬'],
  ['243', 'DR Congo', '🇨🇩'],
  ['244', 'Angola', '🇦🇴'],
  ['245', 'Guinea-Bissau', '🇬🇼'],
  ['248', 'Seychelles', '🇸🇨'],
  ['249', 'Sudan', '🇸🇩'],
  ['250', 'Rwanda', '🇷🇼'],
  ['251', 'Ethiopia', '🇪🇹'],
  ['252', 'Somalia', '🇸🇴'],
  ['253', 'Djibouti', '🇩🇯'],
  ['254', 'Kenya', '🇰🇪'],
  ['255', 'Tanzania', '🇹🇿'],
  ['256', 'Uganda', '🇺🇬'],
  ['257', 'Burundi', '🇧🇮'],
  ['258', 'Mozambique', '🇲🇿'],
  ['260', 'Zambia', '🇿🇲'],
  ['261', 'Madagascar', '🇲🇬'],
  ['263', 'Zimbabwe', '🇿🇼'],
  ['264', 'Namibia', '🇳🇦'],
  ['265', 'Malawi', '🇲🇼'],
  ['266', 'Lesotho', '🇱🇸'],
  ['267', 'Botswana', '🇧🇼'],
  ['268', 'Eswatini', '🇸🇿'],
  ['269', 'Comoros', '🇰🇲'],
  // 3-digit Europe
  ['351', 'Portugal', '🇵🇹'],
  ['352', 'Luxembourg', '🇱🇺'],
  ['353', 'Ireland', '🇮🇪'],
  ['354', 'Iceland', '🇮🇸'],
  ['355', 'Albania', '🇦🇱'],
  ['356', 'Malta', '🇲🇹'],
  ['357', 'Cyprus', '🇨🇾'],
  ['358', 'Finland', '🇫🇮'],
  ['359', 'Bulgaria', '🇧🇬'],
  ['370', 'Lithuania', '🇱🇹'],
  ['371', 'Latvia', '🇱🇻'],
  ['372', 'Estonia', '🇪🇪'],
  ['373', 'Moldova', '🇲🇩'],
  ['374', 'Armenia', '🇦🇲'],
  ['375', 'Belarus', '🇧🇾'],
  ['380', 'Ukraine', '🇺🇦'],
  ['381', 'Serbia', '🇷🇸'],
  ['382', 'Montenegro', '🇲🇪'],
  ['385', 'Croatia', '🇭🇷'],
  ['386', 'Slovenia', '🇸🇮'],
  ['387', 'Bosnia & Herzegovina', '🇧🇦'],
  ['389', 'North Macedonia', '🇲🇰'],
  ['420', 'Czechia', '🇨🇿'],
  ['421', 'Slovakia', '🇸🇰'],
  // 3-digit Americas
  ['501', 'Belize', '🇧🇿'],
  ['502', 'Guatemala', '🇬🇹'],
  ['503', 'El Salvador', '🇸🇻'],
  ['504', 'Honduras', '🇭🇳'],
  ['505', 'Nicaragua', '🇳🇮'],
  ['506', 'Costa Rica', '🇨🇷'],
  ['507', 'Panama', '🇵🇦'],
  ['509', 'Haiti', '🇭🇹'],
  ['591', 'Bolivia', '🇧🇴'],
  ['592', 'Guyana', '🇬🇾'],
  ['593', 'Ecuador', '🇪🇨'],
  ['595', 'Paraguay', '🇵🇾'],
  ['597', 'Suriname', '🇸🇷'],
  ['598', 'Uruguay', '🇺🇾'],
  // 3-digit Asia / Middle East / Oceania
  ['670', 'Timor-Leste', '🇹🇱'],
  ['673', 'Brunei', '🇧🇳'],
  ['675', 'Papua New Guinea', '🇵🇬'],
  ['679', 'Fiji', '🇫🇯'],
  ['852', 'Hong Kong', '🇭🇰'],
  ['853', 'Macau', '🇲🇴'],
  ['855', 'Cambodia', '🇰🇭'],
  ['856', 'Laos', '🇱🇦'],
  ['880', 'Bangladesh', '🇧🇩'],
  ['886', 'Taiwan', '🇹🇼'],
  ['960', 'Maldives', '🇲🇻'],
  ['961', 'Lebanon', '🇱🇧'],
  ['962', 'Jordan', '🇯🇴'],
  ['963', 'Syria', '🇸🇾'],
  ['964', 'Iraq', '🇮🇶'],
  ['965', 'Kuwait', '🇰🇼'],
  ['966', 'Saudi Arabia', '🇸🇦'],
  ['967', 'Yemen', '🇾🇪'],
  ['968', 'Oman', '🇴🇲'],
  ['970', 'Palestine', '🇵🇸'],
  ['971', 'United Arab Emirates', '🇦🇪'],
  ['972', 'Israel', '🇮🇱'],
  ['973', 'Bahrain', '🇧🇭'],
  ['974', 'Qatar', '🇶🇦'],
  ['975', 'Bhutan', '🇧🇹'],
  ['976', 'Mongolia', '🇲🇳'],
  ['977', 'Nepal', '🇳🇵'],
  ['992', 'Tajikistan', '🇹🇯'],
  ['993', 'Turkmenistan', '🇹🇲'],
  ['994', 'Azerbaijan', '🇦🇿'],
  ['995', 'Georgia', '🇬🇪'],
  ['996', 'Kyrgyzstan', '🇰🇬'],
  ['998', 'Uzbekistan', '🇺🇿'],
  // 2-digit
  ['20', 'Egypt', '🇪🇬'],
  ['27', 'South Africa', '🇿🇦'],
  ['30', 'Greece', '🇬🇷'],
  ['31', 'Netherlands', '🇳🇱'],
  ['32', 'Belgium', '🇧🇪'],
  ['33', 'France', '🇫🇷'],
  ['34', 'Spain', '🇪🇸'],
  ['36', 'Hungary', '🇭🇺'],
  ['39', 'Italy', '🇮🇹'],
  ['40', 'Romania', '🇷🇴'],
  ['41', 'Switzerland', '🇨🇭'],
  ['43', 'Austria', '🇦🇹'],
  ['44', 'United Kingdom', '🇬🇧'],
  ['45', 'Denmark', '🇩🇰'],
  ['46', 'Sweden', '🇸🇪'],
  ['47', 'Norway', '🇳🇴'],
  ['48', 'Poland', '🇵🇱'],
  ['49', 'Germany', '🇩🇪'],
  ['51', 'Peru', '🇵🇪'],
  ['52', 'Mexico', '🇲🇽'],
  ['53', 'Cuba', '🇨🇺'],
  ['54', 'Argentina', '🇦🇷'],
  ['55', 'Brazil', '🇧🇷'],
  ['56', 'Chile', '🇨🇱'],
  ['57', 'Colombia', '🇨🇴'],
  ['58', 'Venezuela', '🇻🇪'],
  ['60', 'Malaysia', '🇲🇾'],
  ['61', 'Australia', '🇦🇺'],
  ['62', 'Indonesia', '🇮🇩'],
  ['63', 'Philippines', '🇵🇭'],
  ['64', 'New Zealand', '🇳🇿'],
  ['65', 'Singapore', '🇸🇬'],
  ['66', 'Thailand', '🇹🇭'],
  ['81', 'Japan', '🇯🇵'],
  ['82', 'South Korea', '🇰🇷'],
  ['84', 'Vietnam', '🇻🇳'],
  ['86', 'China', '🇨🇳'],
  ['90', 'Turkey', '🇹🇷'],
  ['91', 'India', '🇮🇳'],
  ['92', 'Pakistan', '🇵🇰'],
  ['93', 'Afghanistan', '🇦🇫'],
  ['94', 'Sri Lanka', '🇱🇰'],
  ['95', 'Myanmar', '🇲🇲'],
  ['98', 'Iran', '🇮🇷'],
  // 1-digit
  ['1', 'USA / Canada', '🇺🇸'],
  ['7', 'Russia / Kazakhstan', '🇷🇺'],
];

const SORTED_DIAL_CODES = [...DIAL_CODE_TABLE].sort((a, b) => b[0].length - a[0].length);

// Fix Central African Republic flag neatly
for (let i = 0; i < SORTED_DIAL_CODES.length; i += 1) {
  if (SORTED_DIAL_CODES[i][0] === '236') {
    SORTED_DIAL_CODES[i] = ['236', 'Central African Republic', '🇨🇫'];
  }
}

export function resolveCountryFromPhone(rawPhone: string | null | undefined): CountryInfo | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  for (const [prefix, name, flag] of SORTED_DIAL_CODES) {
    if (digits.startsWith(prefix)) {
      return { name, dialCode: `+${prefix}`, flag };
    }
  }
  return null;
}

export interface CarrierInfo {
  name: string;
  note: string;
}

const CARRIER_NOTE = 'SIM network';

const CARRIER_PREFIX_RULES: ReadonlyArray<{
  countryDial: string;
  carrier: string;
  prefixes: readonly string[];
}> = [
  // Nigeria (+234) — longest prefixes checked automatically via sorted match below
  {
    countryDial: '234',
    carrier: 'MTN Nigeria',
    prefixes: [
      '7025', '7026', '704', '703', '706',
      '803', '806', '810', '813', '814', '816',
      '903', '906', '913', '916',
    ],
  },
  {
    countryDial: '234',
    carrier: 'Airtel Nigeria',
    prefixes: [
      '701', '708',
      '802', '808', '812',
      '901', '902', '904', '907', '911', '912',
    ],
  },
  {
    countryDial: '234',
    carrier: 'Glo Nigeria',
    prefixes: ['705', '805', '807', '811', '815', '905', '915'],
  },
  {
    countryDial: '234',
    carrier: '9mobile',
    prefixes: ['809', '817', '818', '908', '909'],
  },
  // Ghana (+233)
  {
    countryDial: '233',
    carrier: 'MTN Ghana',
    prefixes: ['24', '25', '53', '54', '55', '59'],
  },
  {
    countryDial: '233',
    carrier: 'Telecel Ghana',
    prefixes: ['20', '50'],
  },
  {
    countryDial: '233',
    carrier: 'AirtelTigo Ghana',
    prefixes: ['26', '27', '56', '57'],
  },
  // Kenya (+254)
  {
    countryDial: '254',
    carrier: 'Safaricom Kenya',
    prefixes: [
      '740', '741', '742', '743', '745', '746', '748',
      '757', '758', '759', '768', '769',
      '110', '111', '112', '113', '114', '115',
      '70', '71', '72', '79',
    ],
  },
  {
    countryDial: '254',
    carrier: 'Airtel Kenya',
    prefixes: [
      '750', '751', '752', '753', '754', '755', '756',
      '100', '101', '102',
      '73', '78',
    ],
  },
  {
    countryDial: '254',
    carrier: 'Telkom Kenya',
    prefixes: ['77'],
  },
];

/**
 * Looks up the original assigned mobile carrier from phone number prefix.
 * Always honestly labeled because mobile number portability (MNP) lets users
 * switch networks while keeping their original number prefix.
 */
export function resolveCarrierFromPhone(rawPhone: string | null | undefined): CarrierInfo | null {
  if (!rawPhone) return null;
  let digits = rawPhone.replace(/\D/g, '');
  if (!digits) return null;
  // Normalize local Nigerian 11-digit format (e.g. 0803... -> 234803...)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = `234${digits.slice(1)}`;
  }
  if (digits.length < 10 || digits.length > 15) return null;

  for (const dial of ['234', '233', '254']) {
    if (!digits.startsWith(dial)) continue;
    const local = digits.slice(dial.length);
    let bestCarrier: string | null = null;
    let bestLen = 0;
    for (const rule of CARRIER_PREFIX_RULES) {
      if (rule.countryDial !== dial) continue;
      for (const prefix of rule.prefixes) {
        if (local.startsWith(prefix) && prefix.length > bestLen) {
          bestCarrier = rule.carrier;
          bestLen = prefix.length;
        }
      }
    }
    if (bestCarrier) {
      return { name: bestCarrier, note: CARRIER_NOTE };
    }
    return null;
  }
  return null;
}

const BUSINESS_KEYWORD_RE =
  /\b(ltd|llc|inc|corp|store|shop|market|mart|enterprise|enterprises|agency|studio|media|tech|solutions|services|boutique|salon|spa|kitchen|foods?|bakery|cafe|restaurant|hotel|lounge|bar|club|motors|autos?|gadgets?|phones?|hub|world|global|empire|official|brand|trading|logistics|delivery|dispatch|ventures|group|company|properties|realty|homes|estates|clinic|pharmacy|hospital|academy|school|college|church|mosque|ministry|foundation|ngo|digital|prints?|fashion|couture|wear|collection|collections|luxury|exchange|crypto|forex|pay|wallet|finance|bank|tv|radio|news|network|team|crew|squad)\b/i;

const FEMALE_NAMES = new Set([
  // Nigerian / West African
  'ada', 'adaobi', 'adaeze', 'adanna', 'adaugo', 'afoma', 'amaka', 'amina', 'aminat',
  'anita', 'aisha', 'ayisha', 'ayomide', 'bisi', 'blessing', 'bukola', 'bukky', 'busayo',
  'chioma', 'chidinma', 'chika', 'chinyere', 'chisom', 'damilola', 'deborah', 'dorcas',
  'ebere', 'eunice', 'favour', 'fatima', 'folake', 'folashade', 'funke', 'funmi', 'funmilayo',
  'glory', 'gift', 'grace', 'halima', 'hauwa', 'ifeoma', 'ijeoma', 'imani', 'joy', 'jumoke',
  'kemi', 'khadija', 'lara', 'lillian', 'loveth', 'mabel', 'mary', 'mercy', 'miracle',
  'modupe', 'ngozi', 'nneka', 'nkechi', 'njideka', 'nkoli', 'nonye', 'oge', 'ogechi',
  'oluchi', 'omolara', 'omowumi', 'onyeka', 'onyinye', 'patience', 'peace', 'precious',
  'queen', 'rachel', 'rebecca', 'rita', 'ronke', 'ruth', 'sade', 'salamat', 'salma', 'sandra',
  'segun', 'sharon', 'simi', 'solape', 'stella', 'susan', 'temiloluwa', 'temitope', 'titilayo',
  'tochi', 'tolulope', 'toyin', 'uche', 'ugo', 'ujunwa', 'ukamaka', 'veronica', 'victoria',
  'vivian', 'yemisi', 'yetunde', 'zainab', 'abigail', 'akua', 'ama', 'efua', 'esi', 'naa',
  'femi', 'bisola', 'wunmi', 'morenike', 'enitan', 'kikelomo', 'adeola', 'aderonke', 'bidemi',
  'bosede', 'chiamaka', 'chinaza', 'chinelo', 'chizoba', 'esther', 'evelyn', 'faith',
  'florence', 'folasade', 'hannah', 'helen', 'hope', 'ifiok', 'irene', 'jane', 'janet',
  'jennifer', 'jessica', 'josephine', 'joyce', 'judith', 'juliet', 'kate', 'katherine',
  'linda', 'lois', 'lucy', 'lydia', 'margaret', 'martha', 'maureen', 'melissa', 'monica',
  'nancy', 'naomi', 'natalie', 'ndidi', 'nkoyo', 'nora', 'obianuju', 'okwu', 'olajumoke',
  'oloruntobi', 'omobolanle', 'omolola', 'osarumwense', 'pauline', 'priscilla', 'promise',
  'rahmat', 'rasheedat', 'rhoda', 'rose', 'rosemary', 'sadiya', 'sarah', 'sekina', 'shalom',
  'shukurat', 'sofia', 'sophia', 'success', 'sylvia', 'tabitha', 'tessa', 'theresa', 'tina',
  'titilope', 'tracy', 'umaimah', 'winifred', 'yinka', 'zara', 'zoe', 'diana', 'elizabeth',
  // East / South African
  'akinyi', 'awino', 'nyambura', 'wanjiku', 'wanjiru', 'wambui', 'muthoni', 'njeri', 'nyokabi',
  'atieno', 'adhiambo', 'neema', 'upendo', 'baraka', 'rehema', 'asha', 'salome', 'thandi',
  'thandiwe', 'nomsa', 'lerato', 'palesa', 'mbali', 'zinhle', 'nolwazi', 'sipho', 'lindiwe',
  'zanele', 'busisiwe', 'preety', 'ayanda', 'nonhlanhla',
  // Western / Global
  'alice', 'alicia', 'amanda', 'amber', 'amy', 'andrea', 'angela', 'anna', 'anne', 'annie',
  'ashley', 'audrey', 'barbara', 'bella', 'beth', 'betty', 'bianca', 'brittany', 'camila',
  'caroline', 'carol', 'catherine', 'chloe', 'christina', 'claire', 'clara', 'cynthia',
  'daniela', 'danielle', 'donna', 'elena', 'ella', 'emily', 'emma', 'erica', 'eva', 'fiona',
  'gabriela', 'georgia', 'hannah', 'isabella', 'isabelle', 'jasmine', 'julia', 'karen', 'katie',
  'kelly', 'kimberly', 'laura', 'lauren', 'leah', 'lily', 'lisa', 'lucia', 'madeline', 'maria',
  'marie', 'maya', 'megan', 'melanie', 'mia', 'michelle', 'natasha', 'nicole', 'nina', 'olivia',
  'paula', 'rachel', 'rebecca', 'rosa', 'samantha', 'sara', 'scarlett', 'selena', 'stephanie',
  'tiffany', 'valeria', 'vanessa', 'wendy', 'yasmin', 'anna', 'elisa', 'ines', 'sofia',
  // Arabic / Middle Eastern / South Asian
  'amira', 'aya', 'dalia', 'dina', 'farah', 'hana', 'huda', 'iman', 'layla', 'leila', 'lina',
  'mariam', 'maryam', 'mona', 'nadia', 'noor', 'nour', 'rania', 'reem', 'samar', 'samira',
  'yara', 'yasmeen', 'zahra', 'aarti', 'ananya', 'anjali', 'deepika', 'divya', 'kavita',
  'kavya', 'kriti', 'lakshmi', 'meera', 'neha', 'nisha', 'pooja', 'priya', 'radha', 'rani',
  'rekha', 'riya', 'roshni', 'sakshi', 'shreya', 'simran', 'sneha', 'sonia', 'sunita', 'swati',
  'tanvi', 'vidya', 'ayesha', 'bushra', 'hina', 'iqra', 'maham', 'maria', 'nimra', 'sadia',
  'sana', 'sidra', 'uzma', 'zoya', 'nurul', 'putri', 'siti', 'dewi', 'ratna',
]);

const MALE_NAMES = new Set([
  // Nigerian / West African
  'abdul', 'abdullah', 'abdullahi', 'abdulrahman', 'abiodun', 'abubakar', 'adamu', 'ade',
  'adebayo', 'adekunle', 'ademola', 'adeniyi', 'adewale', 'afolabi', 'ahmad', 'ahmed',
  'akin', 'akindele', 'akinola', 'ali', 'aliyu', 'aminu', 'anthony', 'austin', 'azeez',
  'baba', 'babajide', 'babatunde', 'bashir', 'bello', 'benjamin', 'bernard', 'bode',
  'charles', 'chidi', 'chidiebere', 'chijioke', 'chike', 'chima', 'chinedu', 'chinonso',
  'chibuike', 'chukwudi', 'chukwuemeka', 'chukwuma', 'collins', 'daniel', 'david', 'dayo',
  'deji', 'derek', 'dickson', 'donald', 'ebenezer', 'ebuka', 'edward', 'efosa', 'elijah',
  'emeka', 'emmanuel', 'eric', 'esosa', 'ezekiel', 'felix', 'festus', 'francis', 'frank',
  'franklin', 'friday', 'gabriel', 'gideon', 'godfrey', 'godspower', 'godwin', 'goodluck',
  'gregory', 'habib', 'hamza', 'haruna', 'hassan', 'henry', 'hussaini', 'ibrahim', 'idris',
  'ifeanyi', 'ikem', 'ikenna', 'isaac', 'isaiah', 'ismail', 'israel', 'iyke', 'jabir', 'jacob',
  'jamil', 'james', 'jeremiah', 'jide', 'john', 'johnson', 'jonathan', 'joseph', 'joshua',
  'jude', 'kabiru', 'kalu', 'kamal', 'kayode', 'kelvin', 'kenneth', 'kevin', 'kingsley',
  'kofi', 'kola', 'kolawole', 'kunle', 'kwabena', 'kwaku', 'kwame', 'kwesi', 'lanre',
  'lawrence', 'lukman', 'lucas', 'macaulay', 'mahmud', 'malik', 'mark', 'martin', 'matthew',
  'maxwell', 'michael', 'micheal', 'mikhail', 'mohammed', 'monday', 'moses', 'muhammad',
  'murtala', 'musa', 'mustapha', 'nasir', 'nathaniel', 'nelson', 'nicholas', 'nnamdi',
  'noah', 'nonso', 'nuhu', 'nwabueze', 'obinna', 'oju', 'okechukwu', 'okonkwo', 'oladipupo',
  'oladapo', 'olalekan', 'olamilekan', 'olanrewaju', 'olawale', 'olu', 'olumide', 'oluwaseun',
  'oluwatobi', 'omari', 'onome', 'oscar', 'paul', 'peter', 'philip', 'prince', 'quadri',
  'raphael', 'rasheed', 'raymond', 'richard', 'robert', 'rotimi', 'sadiq', 'salami', 'salihu',
  'sam', 'samson', 'samuel', 'sanusi', 'saheed', 'seun', 'shehu', 'shola', 'simon', 'solomon',
  'stanley', 'stephen', 'suleiman', 'sunday', 'taiwo', 'taofeek', 'tayo', 'thomas', 'timothy',
  'tobi', 'tochukwu', 'tunde', 'ubong', 'uchenna', 'udoh', 'ugochukwu', 'umar', 'umaru',
  'usman', 'uzoma', 'victor', 'vincent', 'wale', 'williams', 'wisdom', 'yakubu', 'yaw',
  'yemi', 'yusuf', 'zack', 'zubair', 'abbah', 'chuks', 'ikechukwu', 'ike', 'ife', 'dami',
  'kazeem', 'lekan', 'mayowa', 'muyiwa', 'nosa', 'obiora', 'ogaga', 'olusegun', 'owolabi',
  'sani', 'seyi', 'tijani', 'titus', 'tony', 'tosin', 'tunji', 'udo', 'ugwu', 'uzor',
  // East / South African
  'otieno', 'omondi', 'ochieng', 'kamau', 'mwangi', 'kipchoge', 'kiptoo', 'kibet', 'juma',
  'bakari', 'hamisi', 'salim', 'thabo', 'bongani', 'kabelo', 'kagiso', 'lwandle', 'mthokozisi',
  'nkosi', 'sibusiso', 'tendai', 'tinashe', 'farai', 'kudakwashe', 'tafadzwa',
  // Western / Global
  'aaron', 'adam', 'adrian', 'alan', 'albert', 'alex', 'alexander', 'andrew', 'andy', 'angel',
  'arthur', 'brandon', 'brian', 'bruce', 'bryan', 'caleb', 'carl', 'carlos', 'chris',
  'christian', 'christopher', 'connor', 'diego', 'dylan', 'edgar', 'edwin', 'eli', 'ethan',
  'evan', 'fernando', 'george', 'harry', 'hector', 'hugo', 'ian', 'ivan', 'jack', 'jackson',
  'jason', 'javier', 'jeff', 'jeffrey', 'jesse', 'jim', 'jimmy', 'joe', 'joel', 'jorge',
  'jose', 'juan', 'julian', 'justin', 'kyle', 'leo', 'leon', 'liam', 'logan', 'louis',
  'luis', 'luke', 'marcus', 'mario', 'mason', 'matt', 'max', 'miguel', 'nathan', 'nick',
  'oliver', 'omar', 'owen', 'patrick', 'pedro', 'rafael', 'raul', 'ray', 'ricardo', 'roger',
  'ronald', 'ryan', 'scott', 'sean', 'sebastian', 'sergio', 'steve', 'steven', 'tom',
  'tommy', 'travis', 'trevor', 'tyler', 'walter', 'wayne', 'william', 'xavier', 'zach',
  // Arabic / Middle Eastern / South Asian
  'adel', 'adil', 'akram', 'amjad', 'anas', 'bilal', 'faisal', 'farid', 'firas', 'hadi',
  'hatem', 'hisham', 'imran', 'jamal', 'karim', 'khalid', 'mahmoud', 'majid', 'mansour',
  'marwan', 'mazen', 'mohamad', 'mohammad', 'mohammed', 'nabil', 'nasser', 'nawaf', 'rami',
  'rashid', 'saad', 'saeed', 'sami', 'samir', 'tariq', 'walid', 'yasser', 'youssef', 'zaid',
  'aakash', 'aarav', 'abhishek', 'aditya', 'ajay', 'akash', 'akhil', 'aman', 'amit', 'anil',
  'ankit', 'arjun', 'arun', 'ashish', 'deepak', 'dev', 'gaurav', 'harsh', 'karan', 'kartik',
  'kunal', 'manish', 'manoj', 'mayank', 'mohit', 'mukesh', 'naveen', 'nikhil', 'nitin',
  'pankaj', 'pranav', 'prashant', 'rahul', 'raj', 'rajesh', 'rakesh', 'ravi', 'rohan', 'rohit',
  'sachin', 'sagar', 'sahil', 'sandeep', 'sanjay', 'saurabh', 'shivam', 'siddharth', 'sumit',
  'sunil', 'suresh', 'tarun', 'tushar', 'varun', 'vijay', 'vikas', 'vikram', 'vinod', 'vishal',
  'vivek', 'yash', 'adnan', 'ahsan', 'arsalan', 'danish', 'fahad', 'faizan', 'hammad',
  'irfan', 'kamran', 'kashif', 'nouman', 'owais', 'salman', 'shahid', 'shoaib', 'sohail',
  'talha', 'umair', 'usama', 'waqas', 'zain', 'zubair', 'budi', 'agus', 'andi', 'rizky',
]);

// Names commonly unisex/ambiguous (especially across West Africa / globally)
const NEUTRAL_OVERRIDE = new Set([
  'alex', 'taylor', 'jordan', 'sam', 'charlie', 'morgan', 'casey', 'riley', 'jamie', 'skyler',
  'chris', 'pat', 'terry', 'robin', 'damilola', 'temitope', 'ayomide', 'oluwaseun', 'seun',
  'tobi', 'tosin', 'yinka', 'ola', 'ade', 'femi', 'korede', 'mayowa', 'micheal', 'favour',
  'precious', 'promise', 'peace', 'miracle', 'success', 'blessing', 'gift', 'wisdom',
  'divine', 'desire', 'destiny', 'excel', 'marvel', 'marvelous', 'praise', 'shalom',
]);

/**
 * Remove Nigerian / gender-skewed ambiguity conservatively so obvious names match well
 * while truly ambiguous names or brands stay neutral.
 */
const STRICT_FEMALE_EXCEPTIONS = new Set(['blessing', 'favour', 'precious', 'peace', 'gift', 'miracle']);
const STRICT_MALE_EXCEPTIONS = new Set(['femi', 'alex', 'chris', 'sam', 'micheal', 'wisdom']);

export function inferAvatarGenderHeuristic(params: {
  name?: string | null;
  country?: string | null;
  businessCategory?: string | null;
}): AvatarGender {
  if (params.businessCategory && params.businessCategory.trim()) {
    return 'neutral';
  }
  const raw = (params.name || '').trim();
  if (!raw) return 'neutral';

  // Skip phone numbers, handles, or pure emoji/symbol names
  if (/^\+?[\d\s().-]+$/.test(raw)) return 'neutral';
  if (BUSINESS_KEYWORD_RE.test(raw)) return 'neutral';

  // Explicit title prefixes
  if (/^(mr|sir|bro|brother|chief|alhaji|pastor|engr|prince|king|lord|uncle|papa|baba)\.?\s/i.test(raw)) {
    return 'male';
  }
  if (/^(mrs|ms|miss|lady|sis|sister|madam|hajiya|princess|queen|auntie|mama|mummy)\.?\s/i.test(raw)) {
    return 'female';
  }

  // Strip emojis, punctuation, diacritics and split into letter tokens
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'neutral';

  const tokens = cleaned
    .split(/[\s'-]+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 'neutral';

  // Check first token first (strongest signal), then second token if first is an initial/title/brand prefix
  const candidates = tokens.slice(0, 2);
  for (const token of candidates) {
    if (NEUTRAL_OVERRIDE.has(token)) {
      if (STRICT_FEMALE_EXCEPTIONS.has(token)) return 'female';
      if (STRICT_MALE_EXCEPTIONS.has(token)) return 'male';
      continue;
    }
    const isFemale = FEMALE_NAMES.has(token);
    const isMale = MALE_NAMES.has(token);
    if (isFemale && !isMale) return 'female';
    if (isMale && !isFemale) return 'male';
  }

  // Subtle suffix heuristic for clear Latin/Arabic/Slavic first names (conservative)
  const first = tokens[0];
  if (first.length >= 5 && !/\d/.test(first)) {
    if (/(?:a|ah|ia|ina|ella|elle|ette|isha|eisha|itha)$/.test(first)) {
      // Avoid obvious male exceptions ending in -a
      const maleEndingA = new Set(['mustapha', 'joshua', 'isaiah', 'elijah', 'jeremiah', 'zechariah', 'noah', 'luca', 'ezra', 'ola', 'chima', 'chika', 'kola', 'tunde', 'saka', 'musa', 'juma', 'hamza', 'baba', 'papa', 'kaka', 'mika', 'aditya', 'krishna', 'arya', 'surya', 'shiva', 'rama', 'nikita', 'sasha']);
      if (!maleEndingA.has(first)) return 'female';
    }
  }

  return 'neutral';
}

export interface FormerAdminRecord {
  jid: string;
  label: string;
  demotedAt: number;
}

export const MAX_FORMER_ADMINS_PER_GROUP = 20;

export function recordFormerAdmin(
  list: FormerAdminRecord[] | undefined,
  entry: FormerAdminRecord
): FormerAdminRecord[] {
  const cleanKey = entry.jid.split('@')[0].split(':')[0];
  const filtered = (list || []).filter(
    (item) => item.jid !== entry.jid && item.jid.split('@')[0].split(':')[0] !== cleanKey
  );
  return [entry, ...filtered].slice(0, MAX_FORMER_ADMINS_PER_GROUP);
}

export function removeFormerAdmin(
  list: FormerAdminRecord[] | undefined,
  jid: string
): FormerAdminRecord[] {
  const cleanKey = jid.split('@')[0].split(':')[0];
  return (list || []).filter(
    (item) => item.jid !== jid && item.jid.split('@')[0].split(':')[0] !== cleanKey
  );
}

const MAX_WHATSAPP_CAPTION_LEN = 1000;

export function truncateCaptionSafely(text: string, maxLen = MAX_WHATSAPP_CAPTION_LEN): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

export type GroupGenderConfidence = 'High' | 'Medium' | 'Low';
export type GroupPhotoMatch = 'match' | 'contrast' | 'non_person' | 'none';

export interface GroupCountryStat {
  name: string;
  flag: string;
  count: number;
  percent: number;
}

export interface GroupActivityStats {
  totalMessages: number;
  uniqueSenders: number;
  textCount: number;
  stickerCount: number;
  mediaCount: number;
  voiceCount: number;
  linkCount: number;
  docCount: number;
  peakWindow?: string | null;
  energyLabel?: string | null;
  linkSharePercent?: number;
  topKeywords?: string[];
}

export interface GroupReportAssessment {
  source: 'ai' | 'local';
  analysisMode: 'profile+chats' | 'profile_only';
  category: string;
  purpose: string;
  audienceLabel: string;
  malePercent: number;
  femalePercent: number;
  confidence: GroupGenderConfidence;
  namedMembersCount: number;
  topCountries: GroupCountryStat[];
  languageRegionHint: string | null;
  activityLine: string;
  activityStyle: string | null;
  energyLabel: string | null;
  peakWindow: string | null;
  uniqueSenders: number;
  totalMessages: number;
  topics: string[];
  extractedRules: string[];
  photoMatch: GroupPhotoMatch;
  photoNote: string | null;
  strictnessLabel: string;
  moderationRatioLabel: string;
  nameUpdatedLabel: string | null;
  descUpdatedLabel: string | null;
  communityLabel: string | null;
  safetyNote: string | null;
  reportSummary: string;
  deepSummary: string | null;
  recommendation: string | null;
  checkedSignals: string[];
}

export function formatRelativeUpdateAge(
  epochSec?: number | null,
  nowMs = Date.now()
): string | null {
  if (typeof epochSec !== 'number' || !Number.isFinite(epochSec) || epochSec <= 0) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - epochSec * 1000);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return mins <= 1 ? 'Just now' : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(months / 12);
  return `${years}y ago`;
}

export function computeModerationRatio(totalMembers: number, adminCount: number): string {
  const safeTotal = Math.max(0, Math.floor(totalMembers));
  const safeAdmins = Math.max(0, Math.floor(adminCount));
  if (safeAdmins <= 0) return 'No admins listed';
  const ratio = Math.max(1, Math.round(safeTotal / safeAdmins));
  const grade =
    ratio <= 15
      ? 'Tightly staffed'
      : ratio <= 50
      ? 'Well moderated'
      : ratio <= 120
      ? 'Lightly staffed'
      : 'Stretched';
  return `1:${ratio} (${grade})`;
}

export function computeStrictnessProfile(params: {
  messagingAdminsOnly: boolean;
  editInfoAdminsOnly: boolean;
  joinApproval: boolean;
  memberAddMode?: string | null;
  ephemeralLabel?: string | null;
  antiLink?: boolean;
  antiSpam?: boolean;
}): string {
  const score =
    (params.messagingAdminsOnly ? 2 : 0) +
    (params.editInfoAdminsOnly ? 1 : 0) +
    (params.joinApproval ? 2 : 0) +
    (params.memberAddMode === 'Admins only' ? 1 : 0) +
    (params.antiLink ? 1 : 0) +
    (params.antiSpam ? 1 : 0);

  const level =
    params.messagingAdminsOnly
      ? 'Broadcast / Admins-Only'
      : score >= 5
      ? 'Strictly controlled'
      : score >= 3
      ? 'Moderated'
      : 'Open community';

  const tags: string[] = [];
  if (params.joinApproval) tags.push('Approval ON');
  if (params.memberAddMode === 'Admins only') tags.push('Admin-add');
  if (params.ephemeralLabel && params.ephemeralLabel !== 'OFF') {
    tags.push(`Disap ${params.ephemeralLabel}`);
  }
  return tags.length > 0 ? `${level} (${tags.join(', ')})` : level;
}

export function extractRulesFromDescription(desc?: string | null): string[] {
  if (!desc?.trim()) return [];
  const lower = desc.toLowerCase();
  const rules: string[] = [];
  const checks: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\bno\s+(?:external\s+)?links?\b|\bdon'?t\s+send\s+links?\b|\bno\s+urls?\b/i, label: 'No links' },
    { pattern: /\bno\s+(?:ads?|advert(?:s|ising)?|promos?|promotion|self[-\s]?promo)\b/i, label: 'No ads/promo' },
    { pattern: /\bno\s+stickers?\b/i, label: 'No stickers' },
    { pattern: /\bno\s+spam(?:ming)?\b|\bno\s+flood/i, label: 'No spam' },
    { pattern: /\bno\s+forward(?:s|ed|ing)?\b/i, label: 'No forwards' },
    { pattern: /\bno\s+nsfw\b|\bno\s+porn|\bno\s+18\+\s*content/i, label: 'No NSFW' },
    { pattern: /\b18\+\s*only\b|\badults?\s+only\b/i, label: '18+ only' },
    { pattern: /\b(?:girls?|ladies|females?|women)\s+only\b/i, label: 'Females only' },
    { pattern: /\b(?:boys?|guys|males?|men)\s+only\b/i, label: 'Males only' },
    { pattern: /\bno\s+fighting\b|\bno\s+insults?\b|\bno\s+abuse|\bbe\s+respectful|\brespect\s+each\s+other/i, label: 'Respect required' },
    { pattern: /\bno\s+dm(?:s|ing)?\b|\bdon'?t\s+dm\b/i, label: 'No unsolicited DMs' },
    { pattern: /\bdm\s+(?:for|to)\s+(?:order|orders?|buy|price|info|book)/i, label: 'Orders via DM' },
    { pattern: /\bno\s+voice\s*notes?\b|\bno\s+vn\b/i, label: 'No voice notes' },
    { pattern: /\benglish\s+only\b/i, label: 'English only' },
    { pattern: /\bactive\s+(?:members?\s+)?only\b|\bno\s+ghost(?:s|ing)?\b/i, label: 'Active members only' },
    { pattern: /\bno\s+politics\b/i, label: 'No politics' },
    { pattern: /\bno\s+religion\b/i, label: 'No religious debates' },
    { pattern: /\badmins?\s+only\b/i, label: 'Admins-only posting' },
    { pattern: /\bintroduce\s+yourself\b/i, label: 'Intro required' },
  ];
  for (const c of checks) {
    if (c.pattern.test(lower) && !rules.includes(c.label)) {
      rules.push(c.label);
    }
    if (rules.length >= 6) break;
  }
  return rules;
}

const KEYWORD_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'have', 'from', 'your', 'about', 'they',
  'will', 'would', 'there', 'their', 'what', 'when', 'where', 'which', 'were', 'been',
  'just', 'like', 'know', 'some', 'more', 'very', 'only', 'also', 'into', 'than', 'then',
  'here', 'good', 'guys', 'please', 'thank', 'thanks', 'hello', 'guys', 'everyone', 'group',
  'make', 'time', 'come', 'want', 'need', 'cant', 'dont', 'didnt', 'does', 'doing', 'done',
  'send', 'sent', 'tell', 'said', 'says', 'make', 'made', 'http', 'https', 'www', 'com',
  'morning', 'afternoon', 'evening', 'night', 'today', 'tomorrow', 'yesterday', 'week',
  'yeah', 'okay', 'sure', 'fine', 'well', 'much', 'many', 'even', 'back', 'going', 'still',
  'abeg', 'omo', 'nah', 'sha', 'abi', 'una', 'dey', 'dem', 'wey', 'sef', 'you', 'all', 'are',
  'our', 'not', 'but', 'can', 'has', 'was', 'his', 'her', 'she', 'him', 'out', 'who', 'how',
  'why', 'one', 'two', 'now', 'get', 'got', 'see', 'any', 'let', 'its', 'may', 'new', 'old',
  'use', 'try', 'ask', 'pls', 'plz', 'bro', 'sis', 'lol', 'lmao', 'haha', 'welcome', 'admin',
  'admins', 'member', 'members', 'rules', 'rule', 'join', 'link', 'links', 'message', 'messages',
]);

export function extractTopKeywords(
  snippets: string[],
  subject?: string,
  desc?: string | null
): string[] {
  const counts = new Map<string, number>();
  const addText = (text: string, weight: number) => {
    const words = text
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/);
    for (const w of words) {
      if (w.length < 4 || /^\d+$/.test(w) || KEYWORD_STOPWORDS.has(w)) continue;
      counts.set(w, (counts.get(w) || 0) + weight);
    }
  };
  for (const s of snippets) addText(s, 1);
  if (subject) addText(subject, 2);
  if (desc) addText(desc.slice(0, 260), 1);

  return Array.from(counts.entries())
    .filter(([, count]) => (snippets.length >= 4 ? count >= 2 : count >= 1))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([word]) => word.charAt(0).toUpperCase() + word.slice(1));
}

export function computePeakWindowAndEnergy(
  timestampsSec: number[],
  uniqueSenders: number,
  totalMembers: number
): { peakWindow: string | null; energyLabel: string } {
  const totalMsgs = timestampsSec.length;
  if (totalMsgs <= 0) {
    return { peakWindow: null, energyLabel: 'Quiet / no recent chats' };
  }

  const buckets = {
    'Late nights': 0,
    Mornings: 0,
    Afternoons: 0,
    Evenings: 0,
  };
  let validTs = 0;
  for (const ts of timestampsSec) {
    if (!Number.isFinite(ts) || ts <= 0) continue;
    validTs += 1;
    const hour = new Date(ts * 1000).getUTCHours();
    if (hour >= 0 && hour < 6) buckets['Late nights'] += 1;
    else if (hour >= 6 && hour < 12) buckets.Mornings += 1;
    else if (hour >= 12 && hour < 18) buckets.Afternoons += 1;
    else buckets.Evenings += 1;
  }

  let peakWindow: string | null = null;
  if (validTs >= 3) {
    const sorted = Object.entries(buckets).sort((a, b) => b[1] - a[1]);
    peakWindow = `${sorted[0][0]} (UTC)`;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const recent24h = timestampsSec.filter((ts) => ts > 0 && nowSec - ts <= 86_400).length;
  const senderShare = totalMembers > 0 ? uniqueSenders / totalMembers : 0;

  let energyLabel = 'Low activity';
  if (recent24h >= 50 || (totalMsgs >= 80 && senderShare >= 0.12)) {
    energyLabel = 'Very lively';
  } else if (recent24h >= 15 || totalMsgs >= 40) {
    energyLabel = 'Active';
  } else if (recent24h >= 5 || totalMsgs >= 12) {
    energyLabel = 'Moderate';
  }
  return { peakWindow, energyLabel };
}

export function computeGenderConfidence(params: {
  namedMembersCount: number;
  knownGenderTotal: number;
  totalMembers: number;
  hasPhoto: boolean;
}): GroupGenderConfidence {
  const coverage =
    params.totalMembers > 0 ? params.knownGenderTotal / Math.max(1, params.totalMembers) : 0;
  if (params.knownGenderTotal >= 20 || (params.knownGenderTotal >= 8 && coverage >= 0.35)) {
    return 'High';
  }
  if (params.knownGenderTotal >= 5 || (params.namedMembersCount >= 4 && params.hasPhoto)) {
    return 'Medium';
  }
  return 'Low';
}

export function inferLanguageRegionHint(
  topCountries: GroupCountryStat[],
  combinedText: string
): string | null {
  const lower = combinedText.toLowerCase();
  const hasPidgin = /\b(abeg|omo|dey|wahala|gist|cruise|una|wetin|sabi|japa|sha|no vex)\b/.test(
    lower
  );
  const hasHindi = /\b(bhai|yaar|hai|kaise|nahi|kya|accha|namaste)\b/.test(lower);
  const hasSpanish = /\b(hola|gracias|buenos|grupo|amigo|vamos|bien)\b/.test(lower);
  const hasFrench = /\b(bonjour|merci|salut|groupe|bienvenue|comment)\b/.test(lower);

  const primaryCountry = topCountries[0];
  const lang = hasPidgin
    ? 'English / Pidgin'
    : hasHindi
    ? 'Hindi / English'
    : hasSpanish
    ? 'Spanish'
    : hasFrench
    ? 'French'
    : 'English / Local';

  if (primaryCountry && primaryCountry.percent >= 55) {
    return `Mostly ${primaryCountry.name} · ${lang}`;
  }
  if (topCountries.length >= 2) {
    return `Multi-region (${topCountries[0].flag}/${topCountries[1].flag}) · ${lang}`;
  }
  if (hasPidgin || hasHindi || hasSpanish || hasFrench) {
    return lang;
  }
  return null;
}

export function buildSafetyTrustNote(params: {
  desc?: string | null;
  linkSharePercent: number;
  totalMessages: number;
  antiLink: boolean;
  antiSpam: boolean;
  joinApproval: boolean;
  messagingAdminsOnly: boolean;
  isAdminView: boolean;
}): string {
  const lower = (params.desc || '').toLowerCase();
  const promoHeavy =
    /\b(airdrop|crypto|forex|guaranteed|profit|investment|double your money|cashout|betting|fixed match|odds|giveaway|dm for)\b/.test(
      lower
    );

  if (promoHeavy) {
    return 'Contains promo/money keywords in bio — verify offers before trusting links or DMs.';
  }
  if (params.totalMessages >= 8 && params.linkSharePercent >= 35) {
    return `Link-heavy recent chat (${params.linkSharePercent}% links) — watch for spam or external redirects.`;
  }
  if (params.isAdminView && (params.antiLink || params.antiSpam)) {
    return 'Active PHANTOM shields help keep spam and unwanted links under control.';
  }
  if (params.messagingAdminsOnly && params.joinApproval) {
    return 'Tightly gated announcement setup — low spam risk.';
  }
  if (params.joinApproval) {
    return 'Join approval is ON — admins screen new members before entry.';
  }
  return 'Standard group profile — no obvious spam flags detected.';
}

export function formatActivityBreakdownLine(activity: GroupActivityStats): string {
  if (activity.totalMessages <= 0) return 'No recent chat messages yet';
  const parts: Array<{ label: string; count: number }> = [
    { label: 'text', count: activity.textCount },
    { label: 'stickers', count: activity.stickerCount },
    { label: 'media', count: activity.mediaCount },
    { label: 'voice', count: activity.voiceCount },
    { label: 'docs', count: activity.docCount },
  ]
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  if (parts.length === 0) return `${activity.totalMessages} msgs`;
  const total = activity.totalMessages;
  const pctParts = parts.map((p) => `${Math.round((p.count / total) * 100)}% ${p.label}`);
  return `${pctParts.join(' · ')} (${activity.totalMessages} msgs)`;
}

function detectLocalGroupCategory(text: string): { category: string; defaultPurpose: string } {
  const lower = text.toLowerCase();
  if (
    /\b(school|study|exam|class|course|lecture|uni|university|college|campus|assignment|homework|student|tutorial|academic|faculty|department|cohort|maths?|science|notes?)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Academic & Study',
      defaultPurpose: 'Courses, assignments, notes, and student updates',
    };
  }
  if (
    /\b(code|coding|dev|developer|tech|software|programming|javascript|python|ai|cyber|design|ui|ux|startup|it\b|gadget|laptop|phone)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Tech & Innovation',
      defaultPurpose: 'Tech discussions, building, and product/tool updates',
    };
  }
  if (
    /\b(business|sales?|market|shop|store|promo|vendor|trade|crypto|forex|invest|money|finance|job|hustle|client|order|price|dm|delivery)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Business & Market',
      defaultPurpose: 'Buying, selling, client inquiries, and promo updates',
    };
  }
  if (
    /\b(church|prayer|bible|quran|islam|muslim|christian|pastor|fellowship|faith|gospel|god|blessing|worship|mosque|ministry)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Faith & Fellowship',
      defaultPurpose: 'Prayers, fellowship, teachings, and announcements',
    };
  }
  if (
    /\b(football|soccer|match|goal|club|sport|premier|fifa|bet|game|gaming|anime|movie|music|song)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Sports & Entertainment',
      defaultPurpose: 'Matches, games, clips, and fan banter',
    };
  }
  if (
    /\b(news|update|alert|notice|announcement|official|info|community|estate|family|alumni|neighbors?|association)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Community & Updates',
      defaultPurpose: 'Community notices, coordination, and shared updates',
    };
  }
  if (
    /\b(meme|sticker|cruise|bant|banter|vibes?|fun|gossip|gist|laugh|lol|lmao|chill|hangout|party)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Fun & Banter',
      defaultPurpose: 'Casual chatting, stickers, memes, and hangouts',
    };
  }
  return {
    category: 'General Chat',
    defaultPurpose: 'Everyday conversation and group updates',
  };
}

export function buildLocalGroupReport(params: {
  subject: string;
  desc?: string | null;
  totalMembers: number;
  adminCount?: number;
  maleCount: number;
  femaleCount: number;
  namedMembersCount: number;
  topCountries: GroupCountryStat[];
  activity: GroupActivityStats;
  sampleSnippets: string[];
  hasPhoto: boolean;
  messagingAdminsOnly?: boolean;
  editInfoAdminsOnly?: boolean;
  joinApproval?: boolean;
  memberAddMode?: string | null;
  ephemeralLabel?: string | null;
  nameUpdatedLabel?: string | null;
  descUpdatedLabel?: string | null;
  communityLabel?: string | null;
  antiLink?: boolean;
  antiSpam?: boolean;
  isAdminView?: boolean;
}): GroupReportAssessment {
  const analysisMode: 'profile+chats' | 'profile_only' =
    params.activity.totalMessages >= 3 ? 'profile+chats' : 'profile_only';

  const checkedSignals: string[] = [];
  if (params.hasPhoto) checkedSignals.push('Photo');
  checkedSignals.push('Name');
  if (params.desc?.trim()) checkedSignals.push('Bio');
  if (params.namedMembersCount > 0) checkedSignals.push(`${params.namedMembersCount} Names`);
  else checkedSignals.push('Members');
  if (params.topCountries.length > 0) checkedSignals.push('Countries');
  if (params.activity.totalMessages > 0) {
    checkedSignals.push(`${params.activity.totalMessages} Chats`);
  }

  const knownGenderTotal = params.maleCount + params.femaleCount;
  const { malePercent, femalePercent } =
    knownGenderTotal > 0
      ? normalizeAssessmentPercentages(params.maleCount, params.femaleCount)
      : { malePercent: 50, femalePercent: 50 };

  const confidence = computeGenderConfidence({
    namedMembersCount: params.namedMembersCount,
    knownGenderTotal,
    totalMembers: params.totalMembers,
    hasPhoto: params.hasPhoto,
  });

  let audienceLabel = 'Balanced / unclear mix';
  if (knownGenderTotal >= 3) {
    if (malePercent >= 70) audienceLabel = 'Mainly male';
    else if (femalePercent >= 70) audienceLabel = 'Mainly female';
    else if (malePercent >= 56) audienceLabel = 'Mixed (more male)';
    else if (femalePercent >= 56) audienceLabel = 'Mixed (more female)';
    else audienceLabel = 'Balanced mix';
  } else if (knownGenderTotal > 0) {
    audienceLabel =
      malePercent > femalePercent
        ? 'Leans male (few names)'
        : femalePercent > malePercent
        ? 'Leans female (few names)'
        : 'Balanced (few names)';
  }

  const combinedText = [params.subject, params.desc || '', ...params.sampleSnippets].join(' ');
  const { category, defaultPurpose } = detectLocalGroupCategory(combinedText);
  const extractedRules = extractRulesFromDescription(params.desc);
  const topics =
    params.activity.topKeywords && params.activity.topKeywords.length > 0
      ? params.activity.topKeywords.slice(0, 4)
      : extractTopKeywords(params.sampleSnippets, params.subject, params.desc);
  const activityLine = formatActivityBreakdownLine(params.activity);
  const linkSharePercent =
    typeof params.activity.linkSharePercent === 'number'
      ? params.activity.linkSharePercent
      : params.activity.totalMessages > 0
      ? Math.round((params.activity.linkCount / params.activity.totalMessages) * 100)
      : 0;

  let stylePhrase = params.messagingAdminsOnly ? 'admin announcements' : 'profile-based assessment';
  let activityStyle: string | null = params.messagingAdminsOnly
    ? 'Announcements & updates'
    : null;
  if (params.activity.totalMessages > 0) {
    if (params.activity.stickerCount / params.activity.totalMessages >= 0.35) {
      stylePhrase = 'stickers & casual banter';
      activityStyle = 'Stickers & banter';
    } else if (params.activity.mediaCount / params.activity.totalMessages >= 0.35) {
      stylePhrase = 'photos & video sharing';
      activityStyle = 'Media sharing';
    } else if (params.activity.voiceCount / params.activity.totalMessages >= 0.25) {
      stylePhrase = 'voice notes & discussions';
      activityStyle = 'Voice notes & talk';
    } else if (linkSharePercent >= 25) {
      stylePhrase = 'links & updates';
      activityStyle = 'Links & updates';
    } else {
      stylePhrase = 'active text chatting';
      activityStyle = 'Active text chat';
    }
  }

  const moderationRatioLabel = computeModerationRatio(
    params.totalMembers,
    params.adminCount ?? 0
  );
  const strictnessLabel = computeStrictnessProfile({
    messagingAdminsOnly: Boolean(params.messagingAdminsOnly),
    editInfoAdminsOnly: Boolean(params.editInfoAdminsOnly),
    joinApproval: Boolean(params.joinApproval),
    memberAddMode: params.memberAddMode,
    ephemeralLabel: params.ephemeralLabel,
    antiLink: Boolean(params.antiLink),
    antiSpam: Boolean(params.antiSpam),
  });
  const languageRegionHint = inferLanguageRegionHint(params.topCountries, combinedText);
  const safetyNote = buildSafetyTrustNote({
    desc: params.desc,
    linkSharePercent,
    totalMessages: params.activity.totalMessages,
    antiLink: Boolean(params.antiLink),
    antiSpam: Boolean(params.antiSpam),
    joinApproval: Boolean(params.joinApproval),
    messagingAdminsOnly: Boolean(params.messagingAdminsOnly),
    isAdminView: Boolean(params.isAdminView),
  });

  const purpose = params.messagingAdminsOnly
    ? `Broadcast / updates — ${defaultPurpose.toLowerCase()}`
    : defaultPurpose;

  const summaryAudience =
    knownGenderTotal === 0
      ? `group of ${params.totalMembers} members`
      : malePercent >= 60
      ? `mostly male group (${malePercent}%/${femalePercent}%)`
      : femalePercent >= 60
      ? `mostly female group (${femalePercent}%/${malePercent}%)`
      : `mixed group (${malePercent}% M / ${femalePercent}% F)`;

  const reportSummary =
    analysisMode === 'profile_only'
      ? `${params.totalMembers}-member ${summaryAudience}; profile points to ${category.toLowerCase()} (${strictnessLabel.split(' (')[0].toLowerCase()}).`.slice(
          0,
          140
        )
      : `${params.totalMembers}-member ${summaryAudience}, focused on ${category.toLowerCase()} with ${stylePhrase}.`.slice(
          0,
          140
        );

  const deepSummaryParts = [
    analysisMode === 'profile_only'
      ? `"${params.subject || 'This group'}" is structured as a ${category} community focused on ${purpose.toLowerCase()}.`
      : `Across ${params.activity.totalMessages} recent messages, "${params.subject || 'this group'}" operates as a ${category} community focused on ${purpose.toLowerCase()}.`,
    knownGenderTotal > 0
      ? `Member distribution leans ~${malePercent}% male and ~${femalePercent}% female (${confidence.toLowerCase()} confidence, ${params.namedMembersCount} named).`
      : `Member gender balance is neutral until more display names are recorded.`,
  ];
  if (extractedRules.length > 0) {
    deepSummaryParts.push(`Active guidelines: ${extractedRules.join(', ')}.`);
  }

  return {
    source: 'local',
    analysisMode,
    category,
    purpose,
    audienceLabel,
    malePercent,
    femalePercent,
    confidence,
    namedMembersCount: params.namedMembersCount,
    topCountries: params.topCountries.slice(0, 3),
    languageRegionHint,
    activityLine,
    activityStyle,
    energyLabel: params.activity.energyLabel || (params.activity.totalMessages > 0 ? 'Active' : 'Quiet'),
    peakWindow: params.activity.peakWindow || null,
    uniqueSenders: params.activity.uniqueSenders,
    totalMessages: params.activity.totalMessages,
    topics,
    extractedRules,
    photoMatch: 'none',
    photoNote: params.hasPhoto ? 'Active group photo on file.' : null,
    strictnessLabel,
    moderationRatioLabel,
    nameUpdatedLabel: params.nameUpdatedLabel ?? null,
    descUpdatedLabel: params.descUpdatedLabel ?? null,
    communityLabel: params.communityLabel ?? null,
    safetyNote,
    reportSummary,
    deepSummary: deepSummaryParts.join(' '),
    recommendation:
      analysisMode === 'profile_only'
        ? 'Run .groupreport again after more activity to include message patterns and peak hours.'
        : safetyNote,
    checkedSignals,
  };
}

export function formatGroupReportLines(report: GroupReportAssessment): string[] {
  const modeSuffix = report.analysisMode === 'profile_only' ? ' · Profile' : '';
  const header = `▸ *GROUP REPORT*${modeSuffix}`;
  const lines: string[] = [
    header,
    `┃ *Vibe:* ${report.category} · _${report.audienceLabel}_`,
    `┃ *Mix:* *${report.malePercent}%* M · *${report.femalePercent}%* F _(${report.confidence}${
      report.namedMembersCount > 0 ? ` · ${report.namedMembersCount} named` : ''
    })_`,
  ];
  if (report.topCountries.length > 0) {
    const regions = report.topCountries
      .slice(0, 2)
      .map((c) => `${c.flag} *${c.name}* ${c.percent}%`)
      .join(' · ');
    lines.push(`┃ *Regions:* ${regions}`);
  }
  if (report.totalMessages > 0) {
    const peakTag = report.peakWindow ? ` · _${report.peakWindow.replace(' (UTC)', '')}_` : '';
    lines.push(`┃ *Activity:* ${report.activityLine}${peakTag}`);
  } else if (report.extractedRules.length > 0) {
    lines.push(`┃ *Rules:* ${report.extractedRules.slice(0, 3).join(', ')}`);
  } else {
    lines.push(`┃ *Setup:* ${report.strictnessLabel.split(' (')[0]} · ${report.moderationRatioLabel.split(' (')[0]}`);
  }
  if (report.topics.length > 0 && report.totalMessages > 0) {
    lines.push(`┃ *Topics:* ${report.topics.slice(0, 3).join(', ')}`);
  }
  if (report.reportSummary?.trim()) {
    lines.push(`┃ _${report.reportSummary.trim().replace(/\s+/g, ' ').slice(0, 125)}_`);
  }
  return lines;
}

export interface GroupInfoCardInput {
  subject: string;
  id: string;
  desc?: string | null;
  createdDate: string;
  age: string;
  totalMembers: number;
  adminCount: number;
  ownerTag?: string | null;
  adminTags: string[];
  extraAdminsCount: number;
  formerAdminTags: string[];
  messagingAdminsOnly: boolean;
  editInfoAdminsOnly: boolean;
  joinApproval: boolean;
  ephemeralLabel: string;
  memberAddMode?: string | null;
  showPhantomStatus: boolean;
  antiLink: boolean;
  antiSpam: boolean;
  antiBot: boolean;
  antiStatus: boolean;
  antiDelete: boolean;
  antiEdit: boolean;
  activeWarnings: number;
  warnLimit: number;
  mutedCount: number;
  usingFallbackAvatar: boolean;
  communityLabel?: string | null;
  inviteLink?: string | null;
  inviteLinkUnavailable?: boolean;
  report?: GroupReportAssessment | null;
}

export function formatGroupInfoCard(input: GroupInfoCardInput): string {
  const regularMembers = Math.max(0, input.totalMembers - input.adminCount);
  const compact = Boolean(input.report);
  const lines: string[] = [
    `╭━━━ *${input.subject.trim() || 'WhatsApp Group'}* ━━━╮`,
    `┃ _Group Info · Live Snapshot_`,
    `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
  ];

  if (input.desc?.trim()) {
    const maxDesc = compact ? 65 : 140;
    const cleanDesc = input.desc.trim().replace(/\s+/g, ' ').slice(0, maxDesc);
    lines.push(`_${cleanDesc}${input.desc.trim().length > maxDesc ? '…' : ''}_`);
  }

  lines.push(
    '',
    '▸ *OVERVIEW*',
    `┃ Members: *${input.totalMembers}* (${regularMembers} regular · ${input.adminCount} admins)`,
    `┃ Created: *${input.createdDate}* (${input.age})`
  );
  if (input.communityLabel) {
    lines.push(`┃ Community: *${input.communityLabel}*`);
  }
  if (input.inviteLink) {
    lines.push(`┃ Link: ${input.inviteLink}`);
  } else if (input.inviteLinkUnavailable) {
    lines.push(`┃ Link: _Restricted by group settings_`);
  }
  if (!compact) {
    lines.push(`┃ ID: \`${input.id}\``);
  }

  lines.push('', '▸ *LEADERSHIP*');

  if (input.ownerTag) {
    lines.push(`┃ Owner: ${input.ownerTag}`);
  }

  const maxAdminsShown = compact ? 5 : 12;
  const shownTags = input.adminTags.slice(0, maxAdminsShown);
  const extraAdmins = input.extraAdminsCount + Math.max(0, input.adminTags.length - shownTags.length);
  if (shownTags.length > 0) {
    const suffix = extraAdmins > 0 ? ` +${extraAdmins} more` : '';
    lines.push(`┃ Admins: ${shownTags.join(' ')}${suffix}`);
  } else {
    lines.push('┃ Admins: _None listed_');
  }

  if (input.formerAdminTags.length > 0) {
    lines.push(`┃ Former: ${input.formerAdminTags.slice(0, compact ? 3 : 5).join(', ')}`);
  }

  lines.push(
    '',
    '▸ *RULES*',
    `┃ Chat: *${input.messagingAdminsOnly ? 'Admins' : 'All'}* · Edit: *${input.editInfoAdminsOnly ? 'Admins' : 'All'}* · Approval: *${input.joinApproval ? 'ON' : 'OFF'}* · Disap: *${input.ephemeralLabel}*`
  );
  if (input.memberAddMode && !compact) {
    lines.push(`┃ Add Members: *${input.memberAddMode}*`);
  }

  if (input.showPhantomStatus) {
    lines.push(
      '',
      '▸ *PHANTOM STATUS*',
      `┃ Link *${input.antiLink ? 'ON' : 'OFF'}* · Spam *${input.antiSpam ? 'ON' : 'OFF'}* · Bot *${input.antiBot ? 'ON' : 'OFF'}* · Status *${input.antiStatus ? 'ON' : 'OFF'}*`,
      `┃ Del *${input.antiDelete ? 'ON' : 'OFF'}* · Edit *${input.antiEdit ? 'ON' : 'OFF'}* · Warns *${input.activeWarnings}/${input.warnLimit}* · Muted *${input.mutedCount}*`
    );
  }

  if (input.report) {
    lines.push('', ...formatGroupReportLines(input.report));
  }

  lines.push(
    '',
    input.usingFallbackAvatar
      ? '_No group photo · .groupreport for full report_'
      : input.report
      ? '_Live · .groupreport for full deep report_'
      : '_Fetched live from WhatsApp_'
  );

  return truncateCaptionSafely(lines.join('\n'));
}

export interface FullGroupReportInput {
  subject: string;
  desc?: string | null;
  createdDate: string;
  age: string;
  totalMembers: number;
  adminCount: number;
  formerAdminCount: number;
  report: GroupReportAssessment;
  showPhantomStatus: boolean;
  antiLink: boolean;
  antiSpam: boolean;
  antiBot: boolean;
  antiStatus: boolean;
  antiDelete: boolean;
  antiEdit: boolean;
  linkSharePercent: number;
  inviteLink?: string | null;
  inviteLinkUnavailable?: boolean;
}

export function formatFullGroupReportMessage(input: FullGroupReportInput): string {
  const { report } = input;
  const modeLabel =
    report.analysisMode === 'profile_only'
      ? 'Profile snapshot'
      : `Profile & activity (${report.totalMessages} messages)`;

  const lines: string[] = [
    `╭━━━ *${input.subject.trim() || 'WhatsApp Group'}* ━━━╮`,
    `┃ _Full Group Report_`,
    `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
    '',
    '▸ *PROFILE & PURPOSE*',
    `┃ *Category:* ${report.category}`,
    `┃ *Purpose:* ${report.purpose}`,
    `┃ *Scope:* ${modeLabel}`,
    `┃ *Size:* *${input.totalMembers}* members · *${input.adminCount}* admins · _${input.createdDate} (${input.age})_`,
    `┃ *Structure:* *${report.strictnessLabel}*`,
  ];

  if (report.communityLabel) {
    lines.push(`┃ *Community:* ${report.communityLabel}`);
  }
  if (input.inviteLink) {
    lines.push(`┃ *Invite Link:* ${input.inviteLink}`);
  } else if (input.inviteLinkUnavailable) {
    lines.push(`┃ *Invite Link:* _Restricted by group settings_`);
  }
  const freshnessParts: string[] = [];
  if (report.nameUpdatedLabel) freshnessParts.push(`Name ${report.nameUpdatedLabel}`);
  if (report.descUpdatedLabel) freshnessParts.push(`Bio ${report.descUpdatedLabel}`);
  if (freshnessParts.length > 0) {
    lines.push(`┃ *Updated:* _${freshnessParts.join(' · ')}_`);
  }
  if (report.extractedRules.length > 0) {
    lines.push(`┃ *Rules:* ${report.extractedRules.join(' · ')}`);
  } else if (input.desc?.trim()) {
    lines.push(`┃ *Bio:* _"${input.desc.trim().replace(/\s+/g, ' ').slice(0, 180)}${input.desc.trim().length > 180 ? '…' : ''}"_`);
  }

  const photoBadge =
    report.photoMatch === 'match'
      ? 'Matches name & theme ✅'
      : report.photoMatch === 'contrast'
      ? 'Differs from name & theme ⚠️'
      : report.photoMatch === 'non_person'
      ? 'Logo / graphic'
      : null;
  if (photoBadge || report.photoNote) {
    lines.push(
      '',
      '▸ *GROUP PHOTO*',
      ...(photoBadge ? [`┃ *Match:* ${photoBadge}`] : []),
      ...(report.photoNote ? [`┃ _${report.photoNote}_`] : [])
    );
  }

  lines.push(
    '',
    '▸ *AUDIENCE*',
    `┃ *Mix:* *${report.malePercent}%* Male · *${report.femalePercent}%* Female`,
    `┃ *Profile:* *${report.audienceLabel}*`,
    `┃ *Confidence:* ${report.confidence} _(${report.namedMembersCount} named)_`
  );

  if (report.topCountries.length > 0 || report.languageRegionHint) {
    lines.push('', '▸ *REGIONS & LANGUAGE*');
    if (report.topCountries.length > 0) {
      lines.push(
        `┃ *Countries:* ${report.topCountries
          .map((c) => `${c.flag} *${c.name}* ${c.percent}% _(${c.count})_`)
          .join(' · ')}`
      );
    }
    if (report.languageRegionHint) {
      lines.push(`┃ *Language:* ${report.languageRegionHint}`);
    }
  }

  lines.push('', '▸ *ACTIVITY & TOPICS*');
  if (report.totalMessages > 0) {
    lines.push(
      `┃ *Energy:* *${report.energyLabel || 'Active'}* · *${report.uniqueSenders}* active senders`,
      `┃ *Breakdown:* ${report.activityLine}`,
      ...(report.activityStyle ? [`┃ *Style:* ${report.activityStyle}`] : []),
      ...(report.peakWindow ? [`┃ *Peak Hours:* *${report.peakWindow}*`] : []),
      `┃ *Links:* *${input.linkSharePercent}%* of recent messages`
    );
  } else {
    lines.push('┃ *Energy:* _Quiet — no recent messages recorded yet_');
  }
  if (report.topics.length > 0) {
    lines.push(`┃ *Topics:* *${report.topics.join(', ')}*`);
  }

  lines.push(
    '',
    '▸ *MODERATION & SAFETY*',
    `┃ *Admin Ratio:* *${report.moderationRatioLabel}*${
      input.formerAdminCount > 0 ? ` · _${input.formerAdminCount} former admin(s)_` : ''
    }`,
    ...(input.showPhantomStatus
      ? [
          `┃ *Shields:* Link *${input.antiLink ? 'ON' : 'OFF'}* · Spam *${input.antiSpam ? 'ON' : 'OFF'}* · Bot *${input.antiBot ? 'ON' : 'OFF'}* · Status *${input.antiStatus ? 'ON' : 'OFF'}* · Del *${input.antiDelete ? 'ON' : 'OFF'}* · Edit *${input.antiEdit ? 'ON' : 'OFF'}*`,
        ]
      : []),
    ...(report.safetyNote ? [`┃ *Status:* _${report.safetyNote}_`] : [])
  );

  lines.push(
    '',
    '▸ *SUMMARY*',
    `┃ ${(report.deepSummary || report.reportSummary).trim()}`,
    ...(report.recommendation ? [`┃ _${report.recommendation.trim()}_`] : []),
    '',
    `_Signals: ${report.checkedSignals.join(' · ')}_`
  );

  return lines.join('\n');
}

export type ProfileConfidence = 'High' | 'Medium' | 'Low';
export type ProfileLocationSource =
  | 'business_address'
  | 'shared_pin'
  | 'bio'
  | 'mutual_groups'
  | 'recent_chats'
  | 'photo'
  | 'country_only'
  | 'unknown';

export interface MutualGroupSummary {
  subject: string;
  role: 'Owner' | 'Admin' | 'Member';
}

export interface ProfileActivityStats {
  totalMessages: number;
  textCount: number;
  stickerCount: number;
  mediaCount: number;
  voiceCount: number;
  docCount: number;
  linkCount: number;
  locationPinCount: number;
  peakWindow: string | null;
  styleLabel: string;
  energyLabel: string;
}

export interface ProfileLocationEstimate {
  label: string;
  confidence: ProfileConfidence;
  source: ProfileLocationSource;
  basis: string;
  clues: string[];
}

export interface ProfileAssessment {
  source: 'ai' | 'local';
  malePercent: number;
  femalePercent: number;
  winner: AvatarGender;
  confidence?: ProfileConfidence;
  checkedSignals: string[];
  photoMatch?: 'match' | 'contrast' | 'non_person' | 'none';
  summary?: string | null;
  personaHint?: string | null;
  likelyLocation?: string | null;
  locationConfidence?: ProfileConfidence | null;
  locationBasis?: string | null;
  deepSummary?: string | null;
}

const DIAL_CODE_TIMEZONES: Array<{ dialCode: string; tzLabel: string; offsetHours: number }> = [
  { dialCode: '+234', tzLabel: 'WAT', offsetHours: 1 },
  { dialCode: '+233', tzLabel: 'GMT', offsetHours: 0 },
  { dialCode: '+237', tzLabel: 'WAT', offsetHours: 1 },
  { dialCode: '+229', tzLabel: 'WAT', offsetHours: 1 },
  { dialCode: '+228', tzLabel: 'GMT', offsetHours: 0 },
  { dialCode: '+225', tzLabel: 'GMT', offsetHours: 0 },
  { dialCode: '+221', tzLabel: 'GMT', offsetHours: 0 },
  { dialCode: '+254', tzLabel: 'EAT', offsetHours: 3 },
  { dialCode: '+255', tzLabel: 'EAT', offsetHours: 3 },
  { dialCode: '+256', tzLabel: 'EAT', offsetHours: 3 },
  { dialCode: '+251', tzLabel: 'EAT', offsetHours: 3 },
  { dialCode: '+250', tzLabel: 'CAT', offsetHours: 2 },
  { dialCode: '+27', tzLabel: 'SAST', offsetHours: 2 },
  { dialCode: '+20', tzLabel: 'EET', offsetHours: 2 },
  { dialCode: '+212', tzLabel: 'WET', offsetHours: 1 },
  { dialCode: '+213', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+216', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+44', tzLabel: 'GMT/BST', offsetHours: 0 },
  { dialCode: '+353', tzLabel: 'GMT/IST', offsetHours: 0 },
  { dialCode: '+49', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+33', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+39', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+34', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+31', tzLabel: 'CET', offsetHours: 1 },
  { dialCode: '+971', tzLabel: 'GST', offsetHours: 4 },
  { dialCode: '+966', tzLabel: 'AST', offsetHours: 3 },
  { dialCode: '+91', tzLabel: 'IST', offsetHours: 5.5 },
  { dialCode: '+92', tzLabel: 'PKT', offsetHours: 5 },
  { dialCode: '+880', tzLabel: 'BST', offsetHours: 6 },
  { dialCode: '+63', tzLabel: 'PHT', offsetHours: 8 },
  { dialCode: '+62', tzLabel: 'WIB', offsetHours: 7 },
  { dialCode: '+60', tzLabel: 'MYT', offsetHours: 8 },
  { dialCode: '+86', tzLabel: 'CST', offsetHours: 8 },
  { dialCode: '+81', tzLabel: 'JST', offsetHours: 9 },
  { dialCode: '+82', tzLabel: 'KST', offsetHours: 9 },
  { dialCode: '+61', tzLabel: 'AEST', offsetHours: 10 },
  { dialCode: '+55', tzLabel: 'BRT', offsetHours: -3 },
  { dialCode: '+52', tzLabel: 'CST', offsetHours: -6 },
  { dialCode: '+1', tzLabel: 'US/CA', offsetHours: -5 },
];

export function getLocalTimeHintFromDialCode(
  dialCode?: string | null,
  nowMs = Date.now()
): { tzLabel: string; localTime: string } | null {
  if (!dialCode) return null;
  const hit = DIAL_CODE_TIMEZONES.find((z) => z.dialCode === dialCode);
  if (!hit) return null;
  const shifted = new Date(nowMs + hit.offsetHours * 3_600_000);
  const hh = shifted.getUTCHours();
  const mm = shifted.getUTCMinutes();
  const suffix = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return {
    tzLabel: hit.tzLabel,
    localTime: `${h12}:${String(mm).padStart(2, '0')} ${suffix}`,
  };
}

const KNOWN_PLACE_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  // Lagos areas, markets, campuses & landmarks
  { label: 'Lagos (Lekki)', pattern: /\blekki\b/i },
  { label: 'Lagos (Ikeja)', pattern: /\bikeja\b|\bcomputer\s+village\b|\balausa\b/i },
  { label: 'Lagos (Yaba)', pattern: /\byaba\b|\byabatech\b/i },
  { label: 'Lagos (Surulere)', pattern: /\bsurulere\b|\boju[-\s]?elegba\b/i },
  { label: 'Lagos (Ikorodu)', pattern: /\bikorodu\b/i },
  { label: 'Lagos (Ajah)', pattern: /\bajah\b|\bsangotedo\b|\babijo\b/i },
  { label: 'Lagos (Victoria Island)', pattern: /\bvictoria\s+island\b|\bv\.?i\.?\s+lagos\b/i },
  { label: 'Lagos (Ikoyi)', pattern: /\bikoyi\b/i },
  { label: 'Lagos (UNILAG)', pattern: /\bunilag\b|\bakoka\b/i },
  { label: 'Lagos (LASU)', pattern: /\blasu\b|\bojo\s+lagos\b/i },
  { label: 'Lagos (Festac)', pattern: /\bfestac\b|\bamuwo[-\s]?odofin\b/i },
  { label: 'Lagos (Oshodi)', pattern: /\boshodi\b|\bmushin\b|\bisolo\b/i },
  { label: 'Lagos (Gbagada)', pattern: /\bgbagada\b|\bojota\b|\bketu\b|\bmile\s*12\b/i },
  { label: 'Lagos (Agege)', pattern: /\bagege\b|\balimosho\b|\begbeda\b|\biyana\s+ipaja\b/i },
  { label: 'Lagos (Ogba)', pattern: /\bogba\b|\bberger\b|\bojodu\b/i },
  { label: 'Lagos (Lagos Island)', pattern: /\bbalogun\s+market\b|\bobalende\b|\blagos\s+island\b/i },
  { label: 'Lagos (Epe)', pattern: /\bepe\b|\bibeju[-\s]?lekki\b|\bbadagry\b/i },
  { label: 'Lagos', pattern: /\blagos\b/i },
  // Oyo State & Ibadan areas/campus
  { label: 'Ibadan (UI)', pattern: /\buniversity\s+of\s+ibadan\b|\bbodija\b|\bsamonda\b|\bagbowo\b/i },
  { label: 'Ibadan (Challenge)', pattern: /\bchallenge\s+ibadan\b|\bring\s+road\s+ibadan\b|\bdugbe\b|\bmokola\b|\bapata\b|\boluyole\b|\biwo\s+road\b/i },
  { label: 'Ibadan, Oyo State', pattern: /\bibadan\b|\boyo\s+state\b|\bife\s+road\b/i },
  { label: 'Ogbomosho, Oyo State', pattern: /\bogbomos(?:h)?o\b|\blautech\b/i },
  // Abuja / FCT
  { label: 'Abuja (Wuse)', pattern: /\bwuse\b|\bmaitama\b|\basokoro\b|\bgarki\b/i },
  { label: 'Abuja (Gwarinpa)', pattern: /\bgwarinpa\b|\bjabi\b|\butako\b|\blife\s*camp\b/i },
  { label: 'Abuja (Kubwa)', pattern: /\bkubwa\b|\bnyanya\b|\blugbe\b|\bbwari\b|\bkaru\b|\bmararaba\b/i },
  { label: 'Abuja, FCT', pattern: /\babuja\b|\bfct\b|\buniabuja\b/i },
  // Rivers, Delta, Edo, Akwa Ibom, Cross River, Bayelsa
  { label: 'Port Harcourt, Rivers', pattern: /\bport\s*harcourt\b|\bp\.?h\.?\s+city\b|\buniport\b|\brivers\s+state\b|\bchoba\b|\brumuokoro\b|\bobio[-\s]?akpor\b/i },
  { label: 'Warri, Delta State', pattern: /\bwarri\b|\bfupre\b|\beffurun\b|\bdelta\s+state\b/i },
  { label: 'Asaba, Delta State', pattern: /\basaba\b|\babraka\b|\bdelsu\b|\bsapele\b|\bughelli\b/i },
  { label: 'Benin City, Edo State', pattern: /\bbenin\s+city\b|\buniben\b|\bedo\s+state\b|\bugbowo\b|\bekpoma\b|\baau\b/i },
  { label: 'Uyo, Akwa Ibom', pattern: /\buyo\b|\buniuyo\b|\bakwa\s+ibom\b|\biket\b|\beket\b|\bikot\s+ekpene\b/i },
  { label: 'Calabar, Cross River', pattern: /\bcalabar\b|\bunical\b|\bcross\s+river\b/i },
  { label: 'Yenagoa, Bayelsa', pattern: /\byenagoa\b|\bbayelsa\b/i },
  // South-East (Enugu, Anambra, Imo, Abia, Ebonyi)
  { label: 'Enugu State', pattern: /\benugu\b|\bunn\b|\bnsukka\b/i },
  { label: 'Awka, Anambra State', pattern: /\bawka\b|\bunizik\b|\banambra\b/i },
  { label: 'Onitsha, Anambra State', pattern: /\bonitsha\b|\bnnewi\b/i },
  { label: 'Owerri, Imo State', pattern: /\bowerri\b|\bfuto\b|\bimsu\b|\bimo\s+state\b/i },
  { label: 'Aba, Abia State', pattern: /\baba\s+abia\b|\baria\s*ria\b|\baba\s+city\b/i },
  { label: 'Umuahia, Abia State', pattern: /\bumuahia\b|\bmouau\b|\babia\s+state\b|\babs(?:u)?\b/i },
  { label: 'Abakaliki, Ebonyi State', pattern: /\babakaliki\b|\bebonyi\b|\bebsu\b/i },
  // South-West (Ogun, Osun, Ondo, Ekiti)
  { label: 'Matogun, Ogun State', pattern: /\bmatogun\b/i },
  { label: 'Akute, Ogun State', pattern: /\bakute\b|\balagbole\b|\blambe\b|\bajuwon\b/i },
  { label: 'Magboro, Ogun State', pattern: /\bmagboro\b|\barepo\b|\bwawa\b|\bibafo\b|\bmowe\b/i },
  { label: 'Abeokuta, Ogun State', pattern: /\babeokuta\b|\bfunaab\b|\bogun\s+state\b|\bshagamu\b|\bsagamu\b|\bijebu[-\s]?ode\b|\bago[-\s]?iwoye\b|\boou\b/i },
  { label: 'Ota, Ogun State', pattern: /\bcovenant\s+uni|\bota\b|\bsango[-\s]?ota\b|\bifo\b/i },
  { label: 'Ile-Ife, Osun State', pattern: /\bile[-\s]?ife\b|\boau\b/i },
  { label: 'Osogbo, Osun State', pattern: /\bosogbo\b|\boshogbo\b|\bosun\s+state\b|\bilesa\b|\bede\b/i },
  { label: 'Akure, Ondo State', pattern: /\bakure\b|\bfuta\b|\bondo\s+state\b|\bonde\s+city\b|\bowo\b/i },
  { label: 'Ado-Ekiti, Ekiti State', pattern: /\bado[-\s]?ekiti\b|\bekiti\s+state\b|\beksu\b|\bfuoye\b/i },
  // North-Central (Kwara, Kogi, Niger, Benue, Plateau, Nasarawa)
  { label: 'Ilorin, Kwara State', pattern: /\bilorin\b|\bunilorin\b|\bkwara\b|\boffa\b/i },
  { label: 'Lokoja, Kogi State', pattern: /\blokoja\b|\bkogi\s+state\b|\banyigba\b|\bokene\b/i },
  { label: 'Minna, Niger State', pattern: /\bminna\b|\bfutminna\b|\bniger\s+state\b|\bbida\b|\bsuleja\b/i },
  { label: 'Makurdi, Benue State', pattern: /\bmakurdi\b|\bbenue\s+state\b|\bgboko\b/i },
  { label: 'Jos, Plateau State', pattern: /\bjos\b|\bunijos\b|\bplateau\s+state\b/i },
  { label: 'Lafia, Nasarawa State', pattern: /\blafia\b|\bnasarawa\b|\bkeffi\b/i },
  // North-West (Kano, Kaduna, Katsina, Sokoto, Kebbi, Zamfara, Jigawa)
  { label: 'Kano State', pattern: /\bkano\b|\bbuk\s+kano\b|\bsabon\s+gari\s+kano\b/i },
  { label: 'Kaduna State', pattern: /\bkaduna\b|\bzaria\b|\babu\s+zaria\b/i },
  { label: 'Katsina State', pattern: /\bkatsina\b|\bdaura\b/i },
  { label: 'Sokoto State', pattern: /\bsokoto\b|\budus\b/i },
  { label: 'Birnin Kebbi, Kebbi', pattern: /\bbirnin\s+kebbi\b|\bkebbi\s+state\b/i },
  { label: 'Gusau, Zamfara State', pattern: /\bgusau\b|\bzamfara\b/i },
  { label: 'Dutse, Jigawa State', pattern: /\bdutse\b|\bjigawa\b/i },
  // North-East (Borno, Yobe, Adamawa, Taraba, Bauchi, Gombe)
  { label: 'Maiduguri, Borno State', pattern: /\bmaiduguri\b|\bborno\s+state\b|\bunimaid\b/i },
  { label: 'Damaturu, Yobe State', pattern: /\bdamaturu\b|\byobe\s+state\b/i },
  { label: 'Yola, Adamawa State', pattern: /\byola\b|\badamawa\b/i },
  { label: 'Jalingo, Taraba State', pattern: /\bjalingo\b|\btaraba\s+state\b/i },
  { label: 'Bauchi State', pattern: /\bbauchi\b|\batbu\b/i },
  { label: 'Gombe State', pattern: /\bgombe\b/i },
  // Ghana / Kenya / South Africa / Egypt
  { label: 'Accra, Ghana', pattern: /\baccra\b|\blegon\b|\btema\b|\beastern\s+region\b|\bmadina\s+ghana\b/i },
  { label: 'Kumasi, Ghana', pattern: /\bkumasi\b|\bknust\b/i },
  { label: 'Nairobi, Kenya', pattern: /\bnairobi\b|\bwestlands\b|\bkilimani\b|\bkasarani\b/i },
  { label: 'Mombasa, Kenya', pattern: /\bmombasa\b|\bkisumu\b|\bnakuru\b/i },
  { label: 'Johannesburg, SA', pattern: /\bjohannesburg\b|\bjoburg\b|\bsandton\b|\bsoweto\b/i },
  { label: 'Cape Town, SA', pattern: /\bcape\s+town\b/i },
  { label: 'Durban, SA', pattern: /\bdurban\b/i },
  { label: 'Pretoria, SA', pattern: /\bpretoria\b/i },
  { label: 'Cairo, Egypt', pattern: /\bcairo\b/i },
  // UK / US / Canada / Middle East / South Asia
  { label: 'London', pattern: /\blondon\b/i },
  { label: 'Manchester', pattern: /\bmanchester\b/i },
  { label: 'Birmingham', pattern: /\bbirmingham\b/i },
  { label: 'Toronto', pattern: /\btoronto\b/i },
  { label: 'New York', pattern: /\bnew\s+york\b|\bbrooklyn\b|\bnyc\b/i },
  { label: 'Houston', pattern: /\bhouston\b/i },
  { label: 'Atlanta', pattern: /\batlanta\b/i },
  { label: 'Dubai', pattern: /\bdubai\b/i },
  { label: 'Mumbai', pattern: /\bmumbai\b/i },
  { label: 'Delhi', pattern: /\bdelhi\b/i },
  { label: 'Bangalore', pattern: /\bbangalore\b|\bbengaluru\b/i },
  { label: 'Karachi', pattern: /\bkarachi\b/i },
  { label: 'Lahore', pattern: /\blahore\b/i },
];

function findPlacesInText(text: string): string[] {
  const hits: string[] = [];
  for (const entry of KNOWN_PLACE_PATTERNS) {
    if (entry.pattern.test(text) && !hits.includes(entry.label)) {
      hits.push(entry.label);
    }
    if (hits.length >= 4) break;
  }
  return hits;
}

export function extractProfileLocationClues(params: {
  businessAddress?: string | null;
  bio?: string | null;
  businessDescription?: string | null;
  businessWebsite?: string | null;
  mutualGroupNames?: string[];
  chatSnippets?: string[];
  sharedPinDetails?: string[];
  locationPinCount?: number;
  country?: CountryInfo | null;
}): ProfileLocationEstimate {
  const clues: string[] = [];
  const cleanAddr = params.businessAddress?.trim() || '';
  if (cleanAddr) {
    const cityHits = findPlacesInText(cleanAddr);
    const label = cityHits[0] || cleanAddr.slice(0, 48);
    clues.push(`Public Business address: ${cleanAddr.slice(0, 56)}`);
    return {
      label,
      confidence: 'High',
      source: 'business_address',
      basis: 'Public WhatsApp Business address',
      clues,
    };
  }

  // Real shared WhatsApp map pin metadata (name / address) from chat history
  const cleanPinDetails = (params.sharedPinDetails || [])
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  if (cleanPinDetails.length > 0) {
    const topPin = cleanPinDetails[0].slice(0, 56);
    const pinPlaceHits = findPlacesInText(cleanPinDetails.join(' '));
    clues.push(`Shared WhatsApp pin: ${topPin}`);
    return {
      label: pinPlaceHits[0] || topPin,
      confidence: 'High',
      source: 'shared_pin',
      basis: 'Shared WhatsApp map pin in chat history',
      clues,
    };
  }

  const bioCombined = [params.bio && params.bio !== 'Unavailable' ? params.bio : '', params.businessDescription || '', params.businessWebsite || '']
    .join(' ')
    .trim();
  const bioPlaces = bioCombined ? findPlacesInText(bioCombined) : [];
  if (bioPlaces.length > 0) {
    clues.push(`Profile/bio mentions: ${bioPlaces.join(', ')}`);
  }

  const groupPlaces = new Map<string, number>();
  for (const gName of params.mutualGroupNames || []) {
    for (const p of findPlacesInText(gName)) {
      groupPlaces.set(p, (groupPlaces.get(p) || 0) + 1);
    }
  }
  const topGroupPlaces = Array.from(groupPlaces.entries()).sort((a, b) => b[1] - a[1]);
  if (topGroupPlaces.length > 0) {
    clues.push(
      `Mutual group names: ${topGroupPlaces
        .slice(0, 2)
        .map(([place, cnt]) => (cnt > 1 ? `${place} (${cnt})` : place))
        .join(', ')}`
    );
  }

  const chatPlaces = new Map<string, number>();
  for (const snip of params.chatSnippets || []) {
    for (const p of findPlacesInText(snip)) {
      chatPlaces.set(p, (chatPlaces.get(p) || 0) + 1);
    }
  }
  const topChatPlaces = Array.from(chatPlaces.entries()).sort((a, b) => b[1] - a[1]);
  if (topChatPlaces.length > 0) {
    clues.push(`Chat mentions: ${topChatPlaces.slice(0, 2).map(([p]) => p).join(', ')}`);
  }

  if (params.locationPinCount && params.locationPinCount > 0) {
    clues.push(`${params.locationPinCount} location pin(s) shared in recent chat`);
    const pinPlace = bioPlaces[0] || topGroupPlaces[0]?.[0] || topChatPlaces[0]?.[0];
    return {
      label: pinPlace || (params.country ? params.country.name : 'Pinned location shared'),
      confidence: pinPlace ? 'High' : 'Medium',
      source: 'shared_pin',
      basis: 'Shared location pin in chat history',
      clues,
    };
  }

  if (bioPlaces.length > 0) {
    return {
      label: bioPlaces[0],
      confidence: topGroupPlaces.some(([p]) => p === bioPlaces[0]) ? 'High' : 'Medium',
      source: 'bio',
      basis: topGroupPlaces.some(([p]) => p === bioPlaces[0])
        ? 'Bio + mutual group names'
        : 'Bio / Business text mention',
      clues,
    };
  }

  if (topGroupPlaces.length > 0) {
    return {
      label: topGroupPlaces[0][0],
      confidence: topGroupPlaces[0][1] >= 2 ? 'High' : 'Medium',
      source: 'mutual_groups',
      basis: `Mutual group name clue${topGroupPlaces[0][1] >= 2 ? 's' : ''}`,
      clues,
    };
  }

  if (topChatPlaces.length > 0) {
    return {
      label: topChatPlaces[0][0],
      confidence: topChatPlaces[0][1] >= 2 ? 'Medium' : 'Low',
      source: 'recent_chats',
      basis: 'Recent chat mention(s)',
      clues,
    };
  }

  if (params.country) {
    return {
      label: params.country.name,
      confidence: 'Low',
      source: 'country_only',
      basis: `${params.country.dialCode} region`,
      clues: [`Country code ${params.country.dialCode}`],
    };
  }

  return {
    label: 'Unknown',
    confidence: 'Low',
    source: 'unknown',
    basis: 'Insufficient location details',
    clues: [],
  };
}

export function inferUserPersonaHint(params: {
  bio?: string | null;
  businessCategory?: string | null;
  businessDescription?: string | null;
  mutualGroupNames?: string[];
  displayName?: string | null;
  savedName?: string | null;
}): string {
  const biz = [params.businessCategory || '', params.businessDescription || ''].join(' ').trim();
  if (biz) {
    return params.businessCategory?.trim()
      ? `Business / ${params.businessCategory.trim().slice(0, 26)}`
      : 'Business / Vendor';
  }
  const text = [
    params.bio && params.bio !== 'Unavailable' ? params.bio : '',
    params.displayName || '',
    params.savedName || '',
    ...(params.mutualGroupNames || []).slice(0, 5),
  ]
    .join(' ')
    .toLowerCase();

  if (/\b(student|uni|university|college|campus|200l|300l|400l|500l|100l|exam|unilag|oau|uniben|ui\b|lasu|futa|unilorin|nursing|medical|cohort|class of)\b/.test(text)) {
    return 'Student / Academic';
  }
  if (/\b(dev|developer|coding|code|software|engineer|designer|ui\/ux|tech|programmer|cyber|ai\b|startup|founder)\b/.test(text)) {
    return 'Tech / Creator';
  }
  if (/\b(shop|store|vendor|orders?|dm to buy|delivery|sales|ceo|brand|plug|fashion|hair|cakes|thrift|gadgets|phones)\b/.test(text)) {
    return 'Vendor / Entrepreneur';
  }
  if (/\b(pastor|minister|prayer|bible|quran|islam|muslim|christian|church|fellowship|faith|gospel)\b/.test(text)) {
    return 'Faith / Community';
  }
  if (/\b(doctor|nurse|pharmacist|med|clinic|health|fitness|coach)\b/.test(text)) {
    return 'Health / Wellness';
  }
  if (/\b(photographer|videographer|music|artist|dj|content|creator|media|blog|editor)\b/.test(text)) {
    return 'Media / Creative';
  }
  return 'Everyday User';
}

export function computeUserActivityStats(params: {
  totalMessages: number;
  textCount: number;
  stickerCount: number;
  mediaCount: number;
  voiceCount: number;
  docCount: number;
  linkCount: number;
  locationPinCount: number;
  timestampsSec: number[];
}): ProfileActivityStats {
  if (params.totalMessages <= 0) {
    return {
      totalMessages: 0,
      textCount: 0,
      stickerCount: 0,
      mediaCount: 0,
      voiceCount: 0,
      docCount: 0,
      linkCount: 0,
      locationPinCount: 0,
      peakWindow: null,
      styleLabel: 'No recent messages cached',
      energyLabel: 'Quiet / not seen recently',
    };
  }
  const { peakWindow } = computePeakWindowAndEnergy(params.timestampsSec, 1, 1);
  let styleLabel = 'Text-focused';
  if (params.stickerCount / params.totalMessages >= 0.35) styleLabel = 'Sticker lover';
  else if (params.mediaCount / params.totalMessages >= 0.35) styleLabel = 'Media sharer';
  else if (params.voiceCount / params.totalMessages >= 0.25) styleLabel = 'Voice note talker';
  else if (params.docCount / params.totalMessages >= 0.25) styleLabel = 'Document sharer';
  else if (params.linkCount / params.totalMessages >= 0.3) styleLabel = 'Link sharer';

  const energyLabel =
    params.totalMessages >= 25
      ? 'Very active'
      : params.totalMessages >= 10
      ? 'Active'
      : params.totalMessages >= 3
      ? 'Moderate'
      : 'Occasional';

  return {
    totalMessages: params.totalMessages,
    textCount: params.textCount,
    stickerCount: params.stickerCount,
    mediaCount: params.mediaCount,
    voiceCount: params.voiceCount,
    docCount: params.docCount,
    linkCount: params.linkCount,
    locationPinCount: params.locationPinCount,
    peakWindow,
    styleLabel,
    energyLabel,
  };
}

export function normalizeAssessmentPercentages(
  maleRaw: unknown,
  femaleRaw: unknown
): { malePercent: number; femalePercent: number; winner: AvatarGender } {
  let m = typeof maleRaw === 'number' && Number.isFinite(maleRaw) ? Math.max(0, maleRaw) : NaN;
  let f = typeof femaleRaw === 'number' && Number.isFinite(femaleRaw) ? Math.max(0, femaleRaw) : NaN;

  if (Number.isNaN(m) && Number.isNaN(f)) {
    return { malePercent: 50, femalePercent: 50, winner: 'neutral' };
  }
  if (Number.isNaN(m)) m = Math.max(0, 100 - f);
  if (Number.isNaN(f)) f = Math.max(0, 100 - m);

  const total = m + f;
  if (total <= 0) {
    return { malePercent: 50, femalePercent: 50, winner: 'neutral' };
  }

  const malePercent = Math.min(100, Math.max(0, Math.round((m / total) * 100)));
  const femalePercent = 100 - malePercent;
  const winner: AvatarGender =
    malePercent > femalePercent ? 'male' : femalePercent > malePercent ? 'female' : 'neutral';
  return { malePercent, femalePercent, winner };
}

export function buildLocalProfileAssessment(params: {
  name?: string | null;
  savedName?: string | null;
  country?: string | null;
  dialCode?: string | null;
  about?: string | null;
  businessCategory?: string | null;
  hasPhoto?: boolean;
  locationEstimate?: ProfileLocationEstimate | null;
  personaHint?: string | null;
}): ProfileAssessment {
  const checkedSignals: string[] = [];
  if (params.name?.trim()) checkedSignals.push('Name');
  if (
    params.savedName?.trim() &&
    params.savedName.trim().toLowerCase() !== (params.name || '').trim().toLowerCase()
  ) {
    checkedSignals.push('Saved Name');
  }
  if (params.country || params.dialCode) {
    checkedSignals.push(
      params.dialCode ? `Dial Code (${params.dialCode})` : `Country (${params.country})`
    );
  }
  if (params.about && params.about !== 'Unavailable' && params.about !== '—') {
    checkedSignals.push('Bio');
  }
  if (params.businessCategory?.trim()) {
    checkedSignals.push('Business');
  }

  let gender = inferAvatarGenderHeuristic({
    name: params.name,
    country: params.country,
    businessCategory: params.businessCategory,
  });
  if (gender === 'neutral' && params.savedName) {
    gender = inferAvatarGenderHeuristic({
      name: params.savedName,
      country: params.country,
      businessCategory: params.businessCategory,
    });
  }

  // Light bio pronoun hint when name alone is ambiguous
  const bioText = (params.about || '').toLowerCase();
  if (gender === 'neutral' && bioText && bioText !== 'unavailable') {
    const maleBio = /\b(husband|father|dad|brother|boyfriend|gentleman|king|his|him|he's|son|guy|man of god)\b/.test(bioText);
    const femaleBio = /\b(wife|mother|mom|mum|sister|girlfriend|lady|queen|her|she's|daughter|girl|woman of god)\b/.test(bioText);
    if (maleBio && !femaleBio) gender = 'male';
    else if (femaleBio && !maleBio) gender = 'female';
  }

  const hasCountry = Boolean(params.country || params.dialCode);
  const malePercent = gender === 'male' ? (hasCountry ? 68 : 62) : gender === 'female' ? (hasCountry ? 32 : 38) : 50;
  const femalePercent = 100 - malePercent;
  const confidence: ProfileConfidence =
    gender !== 'neutral' && hasCountry && params.name?.trim() ? 'Medium' : 'Low';
  const loc = params.locationEstimate;

  return {
    source: 'local',
    malePercent,
    femalePercent,
    winner: gender,
    confidence,
    checkedSignals: checkedSignals.length > 0 ? checkedSignals : ['Basic Profile'],
    photoMatch: 'none',
    summary:
      gender === 'neutral'
        ? 'Balanced profile signals.'
        : `Derived from ${params.country ? `${params.country} ` : ''}name and bio signals.`,
    personaHint: params.personaHint || null,
    likelyLocation: loc?.label || params.country?.trim() || 'Unknown',
    locationConfidence: loc?.confidence || 'Low',
    locationBasis: loc?.basis || (params.dialCode ? `${params.dialCode} region` : ''),
    deepSummary: `Profile indicates ${params.personaHint || 'a standard user'}${
      loc && loc.source !== 'unknown' ? ` associated with ${loc.label}` : ''
    }. Gender leans ${gender === 'neutral' ? 'balanced (50/50)' : `${gender} (${Math.max(malePercent, femalePercent)}%)`} with ${confidence.toLowerCase()} confidence.`,
  };
}

export interface ProfileCardInput {
  displayName: string;
  savedName?: string | null;
  tag: string;
  phoneReadable: string;
  country: CountryInfo | null;
  carrier?: CarrierInfo | null;
  localTimeHint?: { tzLabel: string; localTime: string } | null;
  isBusiness: boolean;
  businessCategory?: string | null;
  businessDescription?: string | null;
  businessWebsite?: string | null;
  businessEmail?: string | null;
  businessAddress?: string | null;
  bio: string;
  bioSetAt?: string | null;
  isGroup: boolean;
  roleText?: string | null;
  isFormerAdminHere?: boolean;
  showAdminModeration: boolean;
  warnCount?: number;
  warnLimit?: number;
  muteLabel?: string | null;
  mutualGroupsCount?: number | null;
  mutualGroups?: MutualGroupSummary[];
  activity?: ProfileActivityStats | null;
  locationEstimate?: ProfileLocationEstimate | null;
  personaHint?: string | null;
  usingFallbackAvatar: boolean;
  avatarKind?: AvatarGender | null;
  assessment?: ProfileAssessment | null;
}

function formatVerdictBadgeLine(assessment: ProfileAssessment): string {
  const { malePercent, femalePercent, winner } = normalizeAssessmentPercentages(
    assessment.malePercent,
    assessment.femalePercent
  );
  const confTag = assessment.confidence ? ` · *${assessment.confidence}* conf` : '';
  if (winner === 'male') {
    return `┃ *Male* ✅  (*${malePercent}%* M · *${femalePercent}%* F${confTag})`;
  }
  if (winner === 'female') {
    return `┃ *Female* ✅  (*${femalePercent}%* F · *${malePercent}%* M${confTag})`;
  }
  return `┃ *Neutral* (50/50 tie${confTag})`;
}

export function formatProfileAssessmentLines(
  assessment: ProfileAssessment,
  options?: { omitVerdictLine?: boolean }
): string[] {
  const lines: string[] = ['▸ *PROFILE INSIGHT*'];
  const { malePercent, femalePercent, winner } = normalizeAssessmentPercentages(
    assessment.malePercent,
    assessment.femalePercent
  );

  if (!options?.omitVerdictLine) {
    lines.push(formatVerdictBadgeLine(assessment));
    if (!assessment.confidence) {
      if (winner === 'male') {
        lines.push(`┃ ${malePercent}% likely Male · ${femalePercent}% likely Female`);
      } else if (winner === 'female') {
        lines.push(`┃ ${femalePercent}% likely Female · ${malePercent}% likely Male`);
      } else {
        lines.push(`┃ 50% likely Male · 50% likely Female`);
      }
    }
  }

  if (assessment.personaHint?.trim()) {
    lines.push(`┃ Vibe: *${assessment.personaHint.trim()}*`);
  }
  if (assessment.likelyLocation?.trim()) {
    const locConf = assessment.locationConfidence ? ` (*${assessment.locationConfidence}*)` : '';
    lines.push(`┃ Region: *${assessment.likelyLocation.trim()}*${locConf}`);
  }
  if (assessment.checkedSignals.length > 0) {
    lines.push(`┃ Checked: ${assessment.checkedSignals.slice(0, 6).join(' · ')}`);
  }

  const contrastBadge =
    assessment.photoMatch === 'contrast'
      ? '⚠️ Photo vs name contrast'
      : assessment.photoMatch === 'match'
      ? 'Photo matches name clues'
      : null;
  const note = (assessment.summary || '').trim().replace(/\s+/g, ' ').slice(0, 90);
  if (note && contrastBadge && !note.toLowerCase().includes('contrast') && !note.toLowerCase().includes('match')) {
    lines.push(`┃ _${contrastBadge} — ${note}_`);
  } else if (note) {
    lines.push(`┃ _${note}_`);
  } else if (contrastBadge) {
    lines.push(`┃ _${contrastBadge}_`);
  }

  return lines;
}

export function formatProfileCard(input: ProfileCardInput): string {
  const safeName = input.displayName.trim() || input.phoneReadable || 'WhatsApp User';
  const lines: string[] = [
    `╭━━━ *${safeName}* ━━━╮`,
    `┃ _User Profile · Live Snapshot_`,
    `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
  ];

  // Put Male/Female verdict immediately right under the username
  if (input.assessment) {
    lines.push(formatVerdictBadgeLine(input.assessment));
  }

  lines.push(
    '',
    '▸ *IDENTITY*',
    `┃ Name: *${safeName}*`
  );

  if (
    input.savedName &&
    input.savedName.trim() &&
    input.savedName.trim().toLowerCase() !== safeName.toLowerCase()
  ) {
    lines.push(`┃ Saved As: *${input.savedName.trim()}*`);
  }

  lines.push(`┃ Tag: ${input.tag}`, `┃ Phone: *${input.phoneReadable}*`);

  if (input.country) {
    const tzPart = input.localTimeHint
      ? ` · ${input.localTimeHint.tzLabel} ${input.localTimeHint.localTime}`
      : '';
    lines.push(`┃ Country: ${input.country.flag} *${input.country.name}* (${input.country.dialCode})${tzPart}`);
  }
  if (input.carrier?.name) {
    lines.push(`┃ *Network:* *${input.carrier.name}*`);
  }

  lines.push(`┃ Account: *${input.isBusiness ? 'WhatsApp Business' : 'Personal'}*`);

  if (input.isBusiness) {
    lines.push('', '▸ *BUSINESS*');
    if (input.businessCategory) lines.push(`┃ Category: *${input.businessCategory}*`);
    if (input.businessDescription) {
      const d = input.businessDescription.trim().replace(/\s+/g, ' ').slice(0, 56);
      lines.push(`┃ Info: _${d}${input.businessDescription.trim().length > 56 ? '…' : ''}_`);
    }
    if (input.businessWebsite && input.businessEmail) {
      lines.push(`┃ Web: ${input.businessWebsite.slice(0, 32)} · ${input.businessEmail.slice(0, 28)}`);
    } else if (input.businessWebsite) {
      lines.push(`┃ Web: ${input.businessWebsite}`);
    } else if (input.businessEmail) {
      lines.push(`┃ Email: ${input.businessEmail}`);
    }
    if (input.businessAddress) lines.push(`┃ Address: ${input.businessAddress.slice(0, 48)}`);
  }

  lines.push(
    '',
    '▸ *ABOUT*',
    `┃ _${(input.bio || 'Unavailable').trim().slice(0, 72)}_${input.bioSetAt ? ` (${input.bioSetAt})` : ''}`
  );

  if (input.isGroup) {
    lines.push('', '▸ *IN THIS GROUP*');
    if (input.roleText) {
      lines.push(
        `┃ Role: *${input.roleText}*${input.isFormerAdminHere ? ' · Former Admin' : ''}`
      );
    }
    if (input.showAdminModeration) {
      lines.push(`┃ Warnings: *${input.warnCount ?? 0}/${input.warnLimit ?? 3}* · ${input.muteLabel || 'Not muted'}`);
    }
  }

  if (typeof input.mutualGroupsCount === 'number' && input.mutualGroupsCount >= 0) {
    lines.push(
      '',
      '▸ *CONNECTIONS*',
      `┃ Mutual Groups: *${input.mutualGroupsCount}*`,
      ...(input.mutualGroupsCount > 0 ? ['┃ _Use .profile group to list all groups_'] : [])
    );
  }

  if (input.assessment) {
    lines.push('', ...formatProfileAssessmentLines(input.assessment, { omitVerdictLine: true }));
  }

  const avatarNote = input.usingFallbackAvatar
    ? `_Showing ${
        input.avatarKind === 'female'
          ? 'female'
          : input.avatarKind === 'male'
          ? 'male'
          : 'neutral'
      } avatar · .profilereport for full report_`
    : '_Live · .profilereport for full report_';
  lines.push('', avatarNote);

  return truncateCaptionSafely(lines.join('\n'));
}

export function formatFullProfileReportMessage(input: ProfileCardInput): string {
  const safeName = input.displayName.trim() || input.phoneReadable || 'WhatsApp User';
  const a = input.assessment;
  const { malePercent, femalePercent, winner } = normalizeAssessmentPercentages(
    a?.malePercent ?? 50,
    a?.femalePercent ?? 50
  );
  const loc = input.locationEstimate;
  const likelyLocLabel = (a?.likelyLocation || loc?.label || 'Unknown').replace(/\s*\(country only\)\s*$/i, '').trim();
  const locConf = a?.locationConfidence || loc?.confidence || 'Low';
  const locBasis = a?.locationBasis || loc?.basis || '';

  const lines: string[] = [
    `╭━━━ *${safeName}* ━━━╮`,
    `┃ _Full Profile Report_`,
    `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
  ];

  // Put Male/Female verdict immediately right under the username banner
  if (a) {
    lines.push(formatVerdictBadgeLine(a));
  }

  lines.push(
    '',
    '▸ *IDENTITY*',
    `┃ *Name:* *${safeName}*`,
    `┃ *Contact:* ${
      input.savedName && input.savedName.trim()
        ? `Saved as *${input.savedName.trim()}*`
        : '_Not saved_'
    }`,
    `┃ *Phone:* *${input.phoneReadable}*`,
    ...(input.country
      ? [
          `┃ *Country:* ${input.country.flag} *${input.country.name}* _(${input.country.dialCode})_${
            input.localTimeHint ? ` · *${input.localTimeHint.localTime}* _${input.localTimeHint.tzLabel}_` : ''
          }`,
        ]
      : []),
    ...(input.carrier?.name ? [`┃ *Network:* *${input.carrier.name}*`] : []),
    `┃ *Account:* *${input.isBusiness ? 'WhatsApp Business' : 'Personal'}*`,
    `┃ *Bio:* _"${(input.bio || '—').trim().slice(0, 180)}"_${
      input.bioSetAt ? ` _(${input.bioSetAt})_` : ''
    }`
  );

  lines.push(
    '',
    '▸ *LOCATION*',
    `┃ *Location:* *${likelyLocLabel}*`,
    `┃ *Confidence:* ${locConf}`,
    ...(locBasis ? [`┃ *Source:* _${locBasis}_`] : []),
    ...(loc && loc.clues.length > 0 ? [`┃ *Details:* ${loc.clues.join(' · ')}`] : [])
  );

  const photoBadge =
    a?.photoMatch === 'match'
      ? 'Matches profile ✅'
      : a?.photoMatch === 'contrast'
      ? 'Differs from name ⚠️'
      : a?.photoMatch === 'non_person'
      ? 'Logo / graphic'
      : null;
  const winnerLabel =
    winner === 'male' ? '*Male* ✅' : winner === 'female' ? '*Female* ✅' : '*Neutral*';

  lines.push(
    '',
    '▸ *PROFILE & VIBE*',
    `┃ *Gender:* ${winnerLabel} _(${malePercent}% M · ${femalePercent}% F)_`,
    `┃ *Confidence:* ${a?.confidence || 'Low'}`,
    ...(photoBadge ? [`┃ *Photo:* ${photoBadge}`] : []),
    `┃ *Role / Vibe:* *${a?.personaHint || input.personaHint || 'Everyday User'}*`,
    ...(a?.summary ? [`┃ _${a.summary}_`] : [])
  );

  if (input.isBusiness) {
    const bizFieldsCount = [
      input.businessCategory,
      input.businessDescription,
      input.businessWebsite,
      input.businessEmail,
      input.businessAddress,
    ].filter(Boolean).length;
    const trustNote =
      bizFieldsCount >= 4
        ? 'Complete public Business profile.'
        : bizFieldsCount >= 2
        ? 'Partial Business profile.'
        : 'Minimal Business profile.';
    lines.push(
      '',
      '▸ *BUSINESS*',
      ...(input.businessCategory ? [`┃ *Category:* *${input.businessCategory}*`] : []),
      ...(input.businessDescription ? [`┃ *Info:* ${input.businessDescription.trim().slice(0, 180)}`] : []),
      ...(input.businessWebsite ? [`┃ *Website:* ${input.businessWebsite}`] : []),
      ...(input.businessEmail ? [`┃ *Email:* ${input.businessEmail}`] : []),
      ...(input.businessAddress ? [`┃ *Address:* *${input.businessAddress}*`] : []),
      `┃ *Status:* _${trustNote}_`
    );
  }

  lines.push('', '▸ *MUTUAL GROUPS*');
  if (typeof input.mutualGroupsCount === 'number' && input.mutualGroupsCount > 0) {
    lines.push(
      `┃ *Shared:* *${input.mutualGroupsCount}*`,
      '┃ _Use .profile group to list all groups_'
    );
  } else {
    lines.push('┃ *Shared:* *0*');
  }

  if (input.activity && input.activity.totalMessages > 0) {
    lines.push(
      '',
      '▸ *ACTIVITY*',
      `┃ *Energy:* *${input.activity.energyLabel}* _(${input.activity.totalMessages} msgs)_`,
      `┃ *Style:* *${input.activity.styleLabel}*`,
      `┃ *Mix:* Text ${input.activity.textCount} · Stickers ${input.activity.stickerCount} · Media ${input.activity.mediaCount} · Voice ${input.activity.voiceCount}`,
      ...(input.activity.peakWindow ? [`┃ *Peak Hours:* *${input.activity.peakWindow}*`] : []),
      ...(input.activity.locationPinCount > 0
        ? [`┃ *Map Pins:* *${input.activity.locationPinCount}*`]
        : [])
    );
  }

  if (input.isGroup) {
    lines.push(
      '',
      '▸ *GROUP STATUS*',
      `┃ *Role:* *${input.roleText || 'Member'}*${input.isFormerAdminHere ? ' · _Former Admin_' : ''}`,
      ...(input.showAdminModeration
        ? [
            `┃ *Warnings:* *${input.warnCount ?? 0}/${input.warnLimit ?? 3}*`,
            `┃ *Mute:* *${input.muteLabel || 'None'}*`,
          ]
        : [])
    );
  }

  const execSummary = (a?.deepSummary || a?.summary || '').trim();
  if (execSummary) {
    lines.push('', '▸ *SUMMARY*', `┃ ${execSummary}`);
  }
  if (a?.checkedSignals && a.checkedSignals.length > 0) {
    lines.push('', `_Signals: ${a.checkedSignals.join(' · ')}_`);
  }

  return lines.join('\n');
}

export const PROFILE_GROUP_BATCH_SIZE = 200;
export const PROFILE_GROUP_MAX_BATCH_CHARS = 12_000;

export interface ProfileGroupEntry {
  groupJid: string;
  subject: string;
  role: MutualGroupSummary['role'];
}

export interface ProfileGroupBatchItem extends ProfileGroupEntry {
  number: number;
}

export interface ProfileGroupBatch {
  batchIndex: number;
  totalBatches: number;
  startNumber: number;
  endNumber: number;
  items: ProfileGroupBatchItem[];
  text: string;
}

/**
 * Sorts a user's groups strictly A→Z, deduplicates by JID, assigns continuous
 * global 1-based numbering (1–200, 201–400, ...), and splits into WhatsApp-safe
 * name-only batches.
 */
export function buildProfileGroupBatches(params: {
  targetLabel: string;
  groups: ProfileGroupEntry[];
  maxPerBatch?: number;
  maxChars?: number;
}): ProfileGroupBatch[] {
  const maxPerBatch = Math.max(1, Math.min(200, Math.floor(params.maxPerBatch ?? PROFILE_GROUP_BATCH_SIZE)));
  const maxChars = Math.max(500, Math.floor(params.maxChars ?? PROFILE_GROUP_MAX_BATCH_CHARS));

  const deduped = new Map<string, ProfileGroupEntry>();
  for (const g of params.groups) {
    if (!g.groupJid) continue;
    const cleanSubject = g.subject.trim().replace(/\s+/g, ' ') || g.groupJid;
    if (!deduped.has(g.groupJid)) {
      deduped.set(g.groupJid, {
        groupJid: g.groupJid,
        subject: cleanSubject,
        role: g.role,
      });
    }
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => {
    const cmp = a.subject.localeCompare(b.subject, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return a.groupJid.localeCompare(b.groupJid);
  });

  if (sorted.length === 0) return [];

  const numbered: ProfileGroupBatchItem[] = sorted.map((entry, idx) => ({
    ...entry,
    number: idx + 1,
  }));

  const rawChunks: ProfileGroupBatchItem[][] = [];
  let current: ProfileGroupBatchItem[] = [];
  let currentChars = 0;

  for (const item of numbered) {
    const line = `${item.number}. ${item.subject}`;
    const nextChars = currentChars + line.length + 1;
    if (current.length > 0 && (current.length >= maxPerBatch || nextChars > maxChars)) {
      rawChunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += line.length + 1;
  }
  if (current.length > 0) {
    rawChunks.push(current);
  }

  const safeLabel = (params.targetLabel || 'WhatsApp User').trim().slice(0, 48);
  const totalBatches = rawChunks.length;
  const totalCount = numbered.length;

  return rawChunks.map((items, idx) => {
    const batchIndex = idx + 1;
    const startNumber = items[0].number;
    const endNumber = items[items.length - 1].number;
    const rangeLabel = startNumber === endNumber ? `${startNumber}` : `${startNumber}–${endNumber}`;
    const lines = [
      `╭━━━ *${safeLabel}* ━━━╮`,
      `┃ _Groups · Batch ${batchIndex}/${totalBatches} (${rangeLabel} of ${totalCount})_`,
      `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
      '',
      ...items.map((it) => `${it.number}. ${it.subject}`),
      '',
      '_Reply to this batch with .profile group <number> for full info & link._',
    ];
    return {
      batchIndex,
      totalBatches,
      startNumber,
      endNumber,
      items,
      text: lines.join('\n'),
    };
  });
}
