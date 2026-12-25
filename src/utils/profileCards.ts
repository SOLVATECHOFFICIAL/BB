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
}

export function formatGroupInfoCard(input: GroupInfoCardInput): string {
  const regularMembers = Math.max(0, input.totalMembers - input.adminCount);
  const lines: string[] = [
    `╭━━━ *${input.subject.trim() || 'WhatsApp Group'}* ━━━╮`,
    `┃ _Group Info · Live Snapshot_`,
    `╰━━━━━━━━━━━━━━━━━━━━━━╯`,
  ];

  if (input.desc?.trim()) {
    const cleanDesc = input.desc.trim().replace(/\s+/g, ' ').slice(0, 140);
    lines.push(`_${cleanDesc}${input.desc.trim().length > 140 ? '…' : ''}_`);
  }

  lines.push(
    '',
    '▸ *OVERVIEW*',
    `┃ Members: *${input.totalMembers}* (${regularMembers} regular · ${input.adminCount} admins)`,
    `┃ Created: *${input.createdDate}* (${input.age})`,
    `┃ ID: \`${input.id}\``,
    '',
    '▸ *LEADERSHIP*'
  );

  if (input.ownerTag) {
    lines.push(`┃ Owner: ${input.ownerTag}`);
  }

  if (input.adminTags.length > 0) {
    const suffix = input.extraAdminsCount > 0 ? ` +${input.extraAdminsCount} more` : '';
    lines.push(`┃ Admins: ${input.adminTags.join(' ')}${suffix}`);
  } else {
    lines.push('┃ Admins: _None listed_');
  }

  if (input.formerAdminTags.length > 0) {
    lines.push(`┃ Former Admins: ${input.formerAdminTags.join(', ')}`);
  }

  lines.push(
    '',
    '▸ *RULES & FEATURES*',
    `┃ Send Messages: *${input.messagingAdminsOnly ? 'Admins only' : 'All members'}*`,
    `┃ Edit Info: *${input.editInfoAdminsOnly ? 'Admins only' : 'All members'}*`,
    `┃ Join Approval: *${input.joinApproval ? 'ON' : 'OFF'}* · Disappearing: *${input.ephemeralLabel}*`
  );
  if (input.memberAddMode) {
    lines.push(`┃ Add Members: *${input.memberAddMode}*`);
  }

  if (input.showPhantomStatus) {
    lines.push(
      '',
      '▸ *PHANTOM STATUS*',
      `┃ Shield: Link *${input.antiLink ? 'ON' : 'OFF'}* · Spam *${input.antiSpam ? 'ON' : 'OFF'}* · Bot *${input.antiBot ? 'ON' : 'OFF'}* · Status *${input.antiStatus ? 'ON' : 'OFF'}*`,
      `┃ Recovery: Delete *${input.antiDelete ? 'ON' : 'OFF'}* · Edit *${input.antiEdit ? 'ON' : 'OFF'}*`,
      `┃ Warnings: *${input.activeWarnings}* active (max *${input.warnLimit}*) · Muted: *${input.mutedCount}*`
    );
  }

  lines.push(
    '',
    input.usingFallbackAvatar
      ? '_No group photo set · Showing PHANTOM group avatar_'
      : '_Fetched live from WhatsApp_'
  );

  return truncateCaptionSafely(lines.join('\n'));
}

export interface ProfileAssessment {
  source: 'ai' | 'local';
  malePercent: number;
  femalePercent: number;
  winner: AvatarGender;
  checkedSignals: string[];
  photoMatch?: 'match' | 'contrast' | 'non_person' | 'none';
  summary?: string | null;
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

  return {
    source: 'local',
    malePercent,
    femalePercent,
    winner: gender,
    checkedSignals: checkedSignals.length > 0 ? checkedSignals : ['Basic Profile'],
    photoMatch: params.hasPhoto ? 'none' : 'none',
    summary:
      gender === 'neutral'
        ? 'Even split from local clues (50/50).'
        : params.hasPhoto
        ? 'Quick name/bio estimate (AI photo check unavailable).'
        : `Estimated from ${params.country ? `${params.country} ` : ''}name & bio clues.`,
  };
}

export interface ProfileCardInput {
  displayName: string;
  savedName?: string | null;
  tag: string;
  phoneReadable: string;
  country: CountryInfo | null;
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
  showAdminModeration: boolean;
  warnCount?: number;
  warnLimit?: number;
  muteLabel?: string | null;
  mutualGroupsCount?: number | null;
  usingFallbackAvatar: boolean;
  avatarKind?: AvatarGender | null;
  assessment?: ProfileAssessment | null;
}

export function formatProfileAssessmentLines(assessment: ProfileAssessment): string[] {
  const header = assessment.source === 'ai' ? '▸ *AI ASSESSMENT*' : '▸ *PROFILE ESTIMATE*';
  const lines: string[] = [header];
  const { malePercent, femalePercent, winner } = normalizeAssessmentPercentages(
    assessment.malePercent,
    assessment.femalePercent
  );

  if (winner === 'male') {
    lines.push(`┃ *Male* ✅  (*${malePercent}%* Male · *${femalePercent}%* Female)`);
    lines.push(`┃ ${malePercent}% likely Male · ${femalePercent}% likely Female`);
  } else if (winner === 'female') {
    lines.push(`┃ *Female* ✅  (*${femalePercent}%* Female · *${malePercent}%* Male)`);
    lines.push(`┃ ${femalePercent}% likely Female · ${malePercent}% likely Male`);
  } else {
    lines.push(`┃ *Neutral* (50/50 tie)`);
    lines.push(`┃ 50% likely Male · 50% likely Female`);
  }

  if (assessment.checkedSignals.length > 0) {
    lines.push(`┃ Checked: ${assessment.checkedSignals.join(' · ')}`);
  }

  const contrastBadge =
    assessment.photoMatch === 'contrast'
      ? '⚠️ Photo vs name contrast'
      : assessment.photoMatch === 'match'
      ? 'Photo matches name clues'
      : null;
  const note = (assessment.summary || '').trim().replace(/\s+/g, ' ').slice(0, 95);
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
    '',
    '▸ *IDENTITY*',
    `┃ Name: *${safeName}*`,
  ];

  if (
    input.savedName &&
    input.savedName.trim() &&
    input.savedName.trim().toLowerCase() !== safeName.toLowerCase()
  ) {
    lines.push(`┃ Saved As: *${input.savedName.trim()}*`);
  }

  lines.push(
    `┃ Tag: ${input.tag}`,
    `┃ Phone: *${input.phoneReadable}*`
  );

  if (input.country) {
    lines.push(`┃ Country: ${input.country.flag} *${input.country.name}* (${input.country.dialCode})`);
  }

  lines.push(
    `┃ Account: *${input.isBusiness ? 'WhatsApp Business' : 'Personal'}*`
  );

  if (input.isBusiness) {
    lines.push('', '▸ *BUSINESS*');
    if (input.businessCategory) lines.push(`┃ Category: *${input.businessCategory}*`);
    if (input.businessDescription) {
      const d = input.businessDescription.trim().replace(/\s+/g, ' ').slice(0, 80);
      lines.push(`┃ Info: _${d}${input.businessDescription.trim().length > 80 ? '…' : ''}_`);
    }
    if (input.businessWebsite) lines.push(`┃ Website: ${input.businessWebsite}`);
    if (input.businessEmail) lines.push(`┃ Email: ${input.businessEmail}`);
    if (input.businessAddress) lines.push(`┃ Address: ${input.businessAddress.slice(0, 60)}`);
  }

  lines.push(
    '',
    '▸ *ABOUT*',
    `┃ _${(input.bio || 'Unavailable').trim().slice(0, 120)}_`
  );
  if (input.bioSetAt) {
    lines.push(`┃ Updated: *${input.bioSetAt}*`);
  }

  if (input.isGroup) {
    lines.push('', '▸ *IN THIS GROUP*');
    if (input.roleText) lines.push(`┃ Role: *${input.roleText}*`);
    if (input.showAdminModeration) {
      lines.push(`┃ Warnings: *${input.warnCount ?? 0}/${input.warnLimit ?? 3}*`);
      lines.push(`┃ Mute: *${input.muteLabel || 'Not muted'}*`);
    }
  }

  if (typeof input.mutualGroupsCount === 'number' && input.mutualGroupsCount >= 0) {
    lines.push(
      '',
      '▸ *CONNECTIONS*',
      `┃ Mutual Groups: *${input.mutualGroupsCount}*`
    );
  }

  if (input.assessment) {
    lines.push('', ...formatProfileAssessmentLines(input.assessment));
  }

  const avatarNote = input.usingFallbackAvatar
    ? `_No profile photo visible · Showing ${
        input.avatarKind === 'female'
          ? 'female'
          : input.avatarKind === 'male'
          ? 'male'
          : 'neutral'
      } avatar_`
    : '_Fetched live from WhatsApp_';
  lines.push('', avatarNote);

  return truncateCaptionSafely(lines.join('\n'));
}
