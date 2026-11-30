globalThis.Cita = (() => {
  const START_URL = "https://icp.administracionelectronica.gob.es/icpplus/index.html";
  const MIN_INTERVAL = 5;
  const MAX_INTERVAL = 120;

  const PROCEDURES = {
    fingerprints: {
      label: "Fingerprints (toma de huellas)",
      text: "POLICÍA-TOMA DE HUELLAS (EXPEDICIÓN DE TARJETA) INICIAL, RENOVACIÓN, DUPLICADO Y LEY 14/2013",
      clave: true
    },
    dggm: {
      label: "Cards authorised by the DGGM",
      text: "POLICÍA-EXPEDICIÓN DE TARJETAS CUYA AUTORIZACIÓN RESUELVE LA DIRECCIÓN GENERAL DE GESTIÓN MIGRATORIA",
      clave: false
    }
  };

  const PROVINCES = ("A Coruña|Albacete|Alicante|Almería|Araba|Asturias|Ávila|Badajoz|Barcelona|Bizkaia|Burgos|" +
    "Cáceres|Cádiz|Cantabria|Castellón|Ceuta|Ciudad Real|Córdoba|Cuenca|Gipuzkoa|Girona|Granada|Guadalajara|" +
    "Huelva|Huesca|Illes Balears|Jaén|La Rioja|Las Palmas|León|Lleida|Lugo|Madrid|Málaga|Melilla|Murcia|Navarra|" +
    "Ourense|Palencia|Pontevedra|Salamanca|S.Cruz Tenerife|Segovia|Sevilla|Soria|Tarragona|Teruel|Toledo|" +
    "Valencia|Valladolid|Zamora|Zaragoza").split("|");

  // Spelled exactly as in the site's nationality list.
  const COUNTRIES = ("AFGANISTAN|ALBANIA|ALEMANIA|ANDORRA|ANGOLA|ANGUILLA|ANTIGUA Y BARBUDA|ANTILLAS NL.|APATRIDA|" +
    "ARABIA SAUDI|ARGELIA|ARGENTINA|ARMENIA|ARUBA|AUSTRALIA|AUSTRIA|AZERBAYAN|BAHAMAS|BAHREIN|BANGLADESH|BARBADOS|" +
    "BELGICA|BELICE|BENIN|BHUTAN|BIELORRUSIA O BELARUS|BOLIVIA|BOSNIA-HERZEGOVINA|BOTSWANA|BRASIL|BRUNEI DARUSSALAM|" +
    "BULGARIA|BURKINA FASO|BURUNDI|CABO VERDE|CAMBOYA|CAMERUN|CANADA|CENTROAFRICA REPUBLICA|CHAD|CHILE|CHINA|CHIPRE|" +
    "COLOMBIA|COMORES|CONGO BRAZZAVILLE|COREA, REP. POP. DEMOC.|COREA, REPUBLICA|COSTA DE MARFIL|COSTA RICA|CROACIA|" +
    "CUBA|DINAMARCA|DJIBOUTI|DOMINICA|DOMINICANA REPUBLICA|ECUADOR|EEUU|EGIPTO|EL SALVADOR|EL VATICANO|" +
    "EMIRATOS ARABES UNIDOS|ERITREA|ESLOVAQUIA|ESLOVENIA|ESPAÑA|ESTONIA|ETIOPIA|FIDJI|FILIPINAS|FINLANDIA|FRANCIA|" +
    "GABON|GAMBIA|GEORGIA|GHANA|GRANADA REPUBLICA|GRECIA|GUATEMALA|GUAYANA|GUINEA ECUATORIAL|GUINEA REPUBLICA|" +
    "GUINEA-BISSAU|HAITI|HOLANDA|HONDURAS|HUNGRIA|INDIA|INDONESIA|IRAK|IRAN|IRLANDA|ISLANDIA|ISLAS MARSCHALL|ISRAEL|" +
    "ITALIA|JAMAICA|JAPON|JORDANIA|KAZAJSTAN|KENIA|KIRGUISTAN|KIRIBATI|KUWAIT|LAOS|LAS MALDIVAS|LESOTHO|LETONIA|" +
    "LIBANO|LIBERIA|LIBIA|LIECHTENSTEIN|LITUANIA|LUXEMBURGO|MACAO|MACEDONIA|MADAGASCAR|MALASIA|" +
    "MALASIA - GRAN BRETAÑA|MALAWI|MALI|MALTA|MARRUECOS|MAURICIO|MAURITANIA|MEJICO|MICRONESIA|MOLDAVIA|MONACO|" +
    "MONGOLIA|MONTENEGRO|MOZAMBIQUE|MYANMAR|NAMIBIA|NAURU|NEPAL|NICARAGUA|NIGER|NIGERIA|NORUEGA|NUEVA ZELANDA|OMAN|" +
    "PAÍS NO RECONOCIDO|PAKISTAN|PALAOS|PALESTINA|PANAMA|PAPUA NUEVA GUINEA|PARAGUAY|PERU|POLONIA|PORTUGAL|" +
    "PUERTO RICO|QATAR|REINO UNIDO|REP. DEMOCRATICA DEL CONGO (EX-ZAIRE)|REPUBLICA CHECA|REUNION-COMO|RUANDA|" +
    "RUMANIA|RUSIA|SALOMON|SAMOA OCCIDENTAL|SAN CRISTOBAL Y NEVIS|SAN MARINO|SAN VICENTE|SANTA LUCIA|" +
    "SANTO TOME Y PRINCIPE|SEICHELLES|SENEGAL|SENEGAMBIA|SERBIA|SIERRA LEONA|SINGAPUR|SIRIA|SOMALIA|SRI LANKA|" +
    "SUDAFRICA|SUDAN|SUECIA|SUIZA|SURINAM|SWAZILANDIA|TADJIKISTAN|TAIWAN|TANZANIA|THAILANDIA|TIMOR ORIENTAL|TOGO|" +
    "TONGA|TRINIDAD Y TOBAGO|TUNEZ|TURKMENIA|TURQUIA|TUVALU|UCRANIA|UGANDA|URUGUAY|UZBEKISTAN|VANUATU|VENEZUELA|" +
    "VIETNAM|YEMEN|ZAMBIA|ZIMBABWE").split("|");

  const DEFAULTS = {
    enabled: false,
    people: [],
    currentId: null,
    province: "Madrid",
    procedure: "fingerprints",
    useClave: false,
    intervalMin: 7,
    sound: true,
    ntfyTopic: "",
    tabId: null,
    check: { active: false, startedAt: 0, steps: [] },
    attention: null,
    errors: 0,
    rejections: 0,
    nextAt: 0,
    last: null,
    log: []
  };

  function normaliseNie(value) {
    return String(value || "").toUpperCase().replace(/[\s.-]/g, "");
  }

  function validNie(value) {
    const match = /^([XYZ])(\d{7})([A-Z])$/.exec(normaliseNie(value));
    if (!match) return false;
    const number = Number("XYZ".indexOf(match[1]) + match[2]);
    return "TRWAGMYFPDXBNJZSQVHLCKE"[number % 23] === match[3];
  }

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim());
  }

  function clampInterval(value) {
    const minutes = Number(value) || DEFAULTS.intervalMin;
    return Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, minutes));
  }

  function currentPerson(state) {
    const waiting = state.people.filter((p) => !p.booked);
    return waiting.find((p) => p.id === state.currentId) || waiting[0] || null;
  }

  function usesClave(state) {
    return Boolean(state.useClave && PROCEDURES[state.procedure].clave);
  }

  return {
    START_URL, MIN_INTERVAL, MAX_INTERVAL, PROCEDURES, PROVINCES, COUNTRIES, DEFAULTS,
    normaliseNie, validNie, validEmail, clampInterval, currentPerson, usesClave
  };
})();
