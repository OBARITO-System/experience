// The only static interface copy: the brand beside the logo and the composer prompt.
// Each entry is [composer prompt, transliterated brand]; the brand defaults to OBARITO in Latin script.
// The brand is transliterated, never translated. Bengali, Hindi, Urdu and Japanese brand forms are owner-approved.
// Other entries are machine-drafted for every Google Translate language and need native review.
export const brand = Object.freeze({
  name:'OBARITO',
  // Set to '/assets/obarito/brand/logo.svg' after adding the approved file at apps/web/obarito/brand/logo.svg.
  logo:/** @type {string|null} */ (null),
});

const cyrillic = 'ОБАРИТО', devanagari = 'ओबारितो', perso = 'اوباریتو', arabic = 'اوباريتو', tibetan = 'ཨོ་བ་རི་ཏོ';
/** @type {Record<string,string|[string,string]>} */
export const lines = {
  aa:'Ayi-hay maxxagax yab hinnay OBARITO axcuk', ab:[`Иарбанзаалак иҩы ма иҳәа ${cyrillic}`,cyrillic],
  ace:'Tik peue mantong atawa peugah OBARITO', ach:'Coo gin mo keken onyo wac ni OBARITO',
  af:'Tik enigiets of sê OBARITO', ak:'Kyerɛw biribiara anaa ka OBARITO', alz:'Ndik gin moro je kunoke wac ni OBARITO',
  am:['ማንኛውንም ነገር ይተይቡ ወይም ኦባሪቶ ይበሉ','ኦባሪቶ'], ar:['اكتب أي شيء أو قل أوباريتو','أوباريتو'],
  as:['যিকোনো কথা লিখক বা অবাৰিত বুলি কওক','অবাৰিত'], av:[`Щибго хъвай яги абе ${cyrillic}`,cyrillic],
  awa:[`कुछौ लिखौ या ${devanagari} बोलौ`,devanagari], ay:'Kunsa qillqt’am jan ukax OBARITO sam',
  az:'İstənilən şeyi yazın və ya OBARITO deyin', ba:[`Теләһә нимә яҙығыҙ йәки ${cyrillic} тиегеҙ`,cyrillic],
  bal:[`هر چیزے بنویس یا ${perso} بگوش`,perso], ban:'Ketik napi gen utawi ucapang OBARITO',
  bbc:'Ketik aha pe manang dok OBARITO', bci:'Klɛ like kwlaa annzɛ se OBARITO',
  be:['Набярыце што заўгодна або скажыце АБАРЫТА','АБАРЫТА'], bem:'Lembeni icili conse nangu mweba ati OBARITO',
  bew:'Ketik apa aja atawa bilang OBARITO', bg:[`Напишете каквото и да е или кажете ${cyrillic}`,cyrillic],
  bho:[`कुछुओ लिखीं भा ${devanagari} बोलीं`,devanagari], bik:'Mag-type nin ano man o sabihon an OBARITO',
  bm:'Fɛn o fɛn sɛbɛn walima ko OBARITO', bn:['যা খুশি লিখুন বা বলুন অবারিত','অবারিত'],
  bo:[`ཅི་རིགས་ཡི་གེ་བྲིས་པའམ་${tibetan}ཟེར་རོགས།`,tibetan], br:'Skrivit forzh petra pe lavarit OBARITO',
  bs:'Upišite bilo šta ili recite OBARITO', bts:'Ketik aha pe atap hatahon OBARITO', btx:'Ketik kai pe atau kataken OBARITO',
  bua:[`Юу шье бэшэгты али ${cyrillic} гэжэ хэлэгты`,cyrillic], ca:'Escriu qualsevol cosa o digues OBARITO',
  ce:[`Хӏун а язде я ${cyrillic} ала`,cyrillic], ceb:'Pag-type og bisan unsa o isulti ang OBARITO',
  cgg:'Handiika ekintu kyona nainga ogambe OBARITO', ch:'Tuge’ maseha hafa pat sångan OBARITO',
  chk:'Mak met chok ika apasa OBARITO', chm:[`Мом гынат возыза але ${cyrillic} маныза`,cyrillic],
  ckb:['هەر شتێک بنووسە یان بڵێ ئۆباریتۆ','ئۆباریتۆ'], cnh:'Zeihmanh tial or OBARITO ti ah chim',
  co:'Scrivite ciò chì vulete o dite OBARITO', crh:'Er şeyni yazıñız ya da OBARITO deñiz',
  crs:'Tap nenport kwa ouswa dir OBARITO', cs:'Napište cokoli nebo řekněte OBARITO',
  cv:[`Мӗн те пулин ҫырӑр е ${cyrillic} тесе калӑр`,cyrillic], cy:'Teipiwch unrhyw beth neu dywedwch OBARITO',
  da:'Skriv hvad som helst, eller sig OBARITO', de:'Schreib irgendetwas oder sag OBARITO',
  din:'Gät kë cït ëke ka lueel OBARITO', doi:[`किश बी लिखो जां ${devanagari} आखो`,devanagari],
  dov:'Lemba chili choonse na kwamba OBARITO', dv:['ކޮންމެ އެއްޗެއް ލިޔުއްވާ ނުވަތަ އޯބާރިތޯ ބުނުއްވާ','އޯބާރިތޯ'],
  dyu:'Fɛn o fɛn sɛbɛn walima ko OBARITO', dz:[`ག་ཅི་ཡང་འབྲི་ ཡང་ན་ ${tibetan} ཟེར་ལབ།`,tibetan],
  ee:'Ŋlɔ nu sia nu alo gblɔ OBARITO', el:['Πληκτρολογήστε οτιδήποτε ή πείτε ΟΜΠΑΡΙΤΟ','ΟΜΠΑΡΙΤΟ'],
  en:'Type anywhere or say OBARITO', eo:'Tajpu ion ajn aŭ diru OBARITO', es:'Escribe lo que quieras o di OBARITO',
  et:'Kirjuta ükskõik mida või ütle OBARITO', eu:'Idatzi edozer edo esan OBARITO',
  fa:[`هر چیزی بنویسید یا بگویید ${perso}`,perso], 'fa-AF':[`هر چیزی را بنویسید یا بگویید ${perso}`,perso],
  ff:'Winndu kala huunde walla wiy OBARITO', fi:'Kirjoita mitä tahansa tai sano OBARITO',
  fil:'Mag-type ng kahit ano o sabihin ang OBARITO', fj:'Taipe e dua na ka se kaya OBARITO',
  fo:'Skriva hvat sum helst ella sig OBARITO', fon:'Wlan nǔ ɖebǔ alǒ ɖɔ OBARITO',
  fr:'Écrivez ce que vous voulez ou dites OBARITO', fur:'Scrîf alc o dîs OBARITO', fy:'Typ wat dan ek of sis OBARITO',
  ga:'Clóscríobh rud ar bith nó abair OBARITO', gaa:'Ŋmalaa nɔ fɛɛ nɔ loo okɛɛ OBARITO',
  gd:'Sgrìobh rud sam bith no abair OBARITO', gl:'Escribe calquera cousa ou di OBARITO',
  gn:'Ehai oimeraẽ mba’e térã ere OBARITO', kok:[`कितेंय बरयात वा ${devanagari} म्हणात`,devanagari],
  gu:['કંઈપણ લખો અથવા ઓબારિતો બોલો','ઓબારિતો'], gv:'Scrieu red erbee ny abbyr OBARITO',
  ha:'Rubuta komai ko ka ce OBARITO', haw:'E kikokiko i kekahi mea a i ʻole e ʻōlelo i ka OBARITO',
  he:['הקלידו כל דבר או אמרו אובריטו','אובריטו'], hi:[`कुछ भी लिखें या ${devanagari} बोलें`,devanagari],
  hil:'Mag-type sang bisan ano ukon silingon ang OBARITO', hmn:'Ntaus dab tsi los yog hais OBARITO',
  hr:'Upišite bilo što ili recite OBARITO', hrx:'Tipp irgentwas orrer saa OBARITO',
  ht:'Tape nenpòt bagay oswa di OBARITO', hu:'Írj be bármit, vagy mondd: OBARITO',
  hy:['Գրեք ցանկացած բան կամ ասեք ՕԲԱՐԻՏՈ','ՕԲԱՐԻՏՈ'], iba:'Taip nama-nama aja tauka sebut OBARITO',
  id:'Ketik apa saja atau ucapkan OBARITO', ig:'Pịnye ihe ọ bụla ma ọ bụ kwuo OBARITO',
  ilo:'Agtipa iti aniaman wenno ibagam ti OBARITO', is:'Skrifaðu hvað sem er eða segðu OBARITO',
  it:'Scrivi qualsiasi cosa o di’ OBARITO', ja:['何でも入力するか「オバリト」と話しかけてください','オバリト'],
  jam:'Tipe anyting or seh OBARITO', jv:'Ketik apa wae utawa ucapake OBARITO',
  ka:['აკრიფეთ ნებისმიერი რამ ან თქვით ობარიტო','ობარიტო'], kac:'Kaning re n rai timung ka u, nrai OBARITO ngu tsun u',
  kek:'Tz’iib’a k’aru naraj malaj ye OBARITO', kg:'Sonika kima yonso to tuba OBARITO', kha:'Thoh ei ei ruh lane ong OBARITO',
  kk:[`Кез келген нәрсені теріңіз немесе ${cyrillic} деңіз`,cyrillic], kl:'Sunaluunniit allaguk imaluunniit OBARITO oqaruk',
  km:['វាយអ្វីក៏បាន ឬនិយាយថា អូបារីតូ','អូបារីតូ'], kn:['ಏನನ್ನಾದರೂ ಬರೆಯಿರಿ ಅಥವಾ ಓಬಾರಿತೋ ಎಂದು ಹೇಳಿ','ಓಬಾರಿತೋ'],
  ko:['무엇이든 입력하거나 오바리토라고 말해 보세요','오바리토'], kr:'Awo samma rubuto au OBARITO gulo',
  kri:'Tayp ɛnitin ɔ se OBARITO', ktu:'Sonika kima yonso to tuba OBARITO',
  ku:'Her tiştî binivîse an jî bibêje OBARITO', kv:[`Гижӧй мый кӧсъянныд либӧ шуӧй ${cyrillic}`,cyrillic],
  ky:[`Каалаган нерсени териңиз же ${cyrillic} деңиз`,cyrillic], la:'Scribe quidlibet aut dic OBARITO',
  lb:'Tipp iergendeppes oder so OBARITO', lg:'Wandiika kyonna kyonna oba yogera OBARITO',
  li:'Tik get of zeg OBARITO', lij:'Scrivi quarcosa ò di OBARITO', lmo:'Scriv quaj robba o dì OBARITO',
  ln:'Koma eloko nyonso to loba OBARITO', lo:['ພິມຫຍັງກໍໄດ້ ຫຼື ເວົ້າວ່າ ໂອບາຣິໂຕ','ໂອບາຣິໂຕ'],
  lt:'Įveskite bet ką arba pasakykite OBARITO', ltg:'Raksti kū gribi voi soki OBARITO',
  lus:'Engpawh chhu rawh emaw OBARITO ti rawh', luo:'Ndik gimoro amora kata wach ni OBARITO',
  lv:'Ierakstiet jebko vai sakiet OBARITO', mad:'Ketik napa beih otaba ocapagi OBARITO',
  mai:[`किछुओ लिखू वा ${devanagari} बाजू`,devanagari], mak:'Ketik apa-apa atau kanai OBARITO',
  mam:'Tz’ib’in alkye taq’in mo tq’ma’n OBARITO', mfe:'Tap nenport ki zafer ouswa dir OBARITO',
  mg:'Manorata na inona na inona na lazao hoe OBARITO', mh:'Je jabdewōt ak ba OBARITO',
  mi:'Patohia tētahi mea, kīia rānei ko OBARITO', min:'Ketik apo sajo atau sabuik OBARITO',
  mk:[`Напишете што било или кажете ${cyrillic}`,cyrillic], ml:['എന്തും എഴുതൂ അല്ലെങ്കിൽ ഓബാരിതോ എന്ന് പറയൂ','ഓബാരിതോ'],
  mn:[`Юу ч хамаагүй бичих эсвэл ${cyrillic} гэж хэлээрэй`,cyrillic],
  'mni-Mtei':['ꯀꯔꯤꯒꯨꯝꯕ ꯑꯃꯠꯇꯥ ꯏꯌꯨ ꯅꯠꯇ꯭ꯔꯒꯥ ꯑꯣꯕꯥꯔꯤꯇꯣ ꯍꯥꯌꯕꯤꯌꯨ','ꯑꯣꯕꯥꯔꯤꯇꯣ'],
  mr:[`काहीही लिहा किंवा ${devanagari} म्हणा`,devanagari], ms:'Taip apa sahaja atau sebut OBARITO',
  'ms-Arab':[`تايڤ اڤ سهاج اتاو سبوت ${arabic}`,arabic], mt:'Ikteb kwalunkwe ħaġa jew għid OBARITO',
  mwr:[`कीं भी लिखो या ${devanagari} बोलो`,devanagari], my:['ဘာမဆို ရိုက်ထည့်ပါ သို့မဟုတ် အိုဘာရီတို ဟု ပြောပါ','အိုဘာရီတို'],
  nhe:'Xikijkuilo tlen yeskia o xikijto OBARITO', ndc:'Nyora cimweni cire cese kana kuti OBARITO',
  ne:[`जे पनि लेख्नुहोस् वा ${devanagari} भन्नुहोस्`,devanagari], new:[`छु नं च्वया दिसँ वा ${devanagari} धया दिसँ`,devanagari],
  nl:'Typ iets of zeg OBARITO', no:'Skriv hva som helst eller si OBARITO', nqo:['ߝߋ߲߫ ߛߓߍ߫ ߥߟߊ߫ ߞߏ߫ ߏߓߊߙߌߕߏ','ߏߓߊߙߌߕߏ'],
  nr:'Tlola nanyana yini namkha uthi OBARITO', nso:'Tlanya selo le ge e le sefe goba o re OBARITO',
  nus:'Gɔ̈ɔ̈r ŋu kä ɣöö lar OBARITO', ny:'Lembani chilichonse kapena nenani OBARITO',
  oc:'Escrivètz çò que volètz o disètz OBARITO', om:'Waan barbaadde barreessi ykn OBARITO jedhi',
  or:['ଯାହା ବି ଲେଖନ୍ତୁ କିମ୍ବା ଓବାରିତୋ କୁହନ୍ତୁ','ଓବାରିତୋ'], os:[`Ныффыс исты кӕнӕ зӕгъ ${cyrillic}`,cyrillic],
  pa:['ਕੁਝ ਵੀ ਲਿਖੋ ਜਾਂ ਓਬਾਰਿਤੋ ਕਹੋ','ਓਬਾਰਿਤੋ'], 'pa-Arab':[`کجھ وی لکھو یا ${perso} آکھو`,perso],
  pag:'Mangitype na anggan anto odino ibaga so OBARITO', pam:'Mag-type kang nanu man o sabian me ing OBARITO',
  pap:'Tek kualke kos òf bisa OBARITO', pl:'Wpisz cokolwiek lub powiedz OBARITO', ps:[`هر څه ولیکئ یا ${perso} ووایئ`,perso],
  pt:'Digite qualquer coisa ou diga OBARITO', 'pt-PT':'Escreva qualquer coisa ou diga OBARITO',
  qu:'Ima munasqaykitapas qillqay utaq OBARITO niy', rn:'Andika ico ari co cose canke uvuge OBARITO',
  ro:'Scrie orice sau spune OBARITO', rom:'Ramos vareso vaj phen OBARITO',
  ru:[`Напишите что угодно или скажите ${cyrillic}`,cyrillic], rw:'Andika icyo ari cyo cyose cyangwa uvuge OBARITO',
  sa:[`किमपि लिखतु अथवा ${devanagari} इति वदतु`,devanagari], sah:[`Тугу баҕарар суруй эбэтэр ${cyrillic} диэ`,cyrillic],
  sat:['ᱡᱟᱦᱟᱸ ᱜᱮ ᱚᱞ ᱢᱮ ᱥᱮ ᱳᱵᱟᱨᱤᱛᱳ ᱢᱮᱱ ᱢᱮ','ᱳᱵᱟᱨᱤᱛᱳ'], 'sat-Latn':'Jahan ge ol me se OBARITO men me',
  scn:'Scrivi qualunqui cosa o dici OBARITO', sd:[`ڪجھ به لکو يا ${arabic} چئو`,arabic],
  se:'Čális maid beare dahje daja OBARITO', sg:'Sû ye oko oko wala tene OBARITO',
  shn:'တႅမ်ႈလိၵ်ႈ သင်ႇဢၼ်လႂ်ၵေႃႈလႆႈ ဢမ်ႇၼၼ် ဝႃႈ OBARITO', si:['ඕනෑම දෙයක් ලියන්න හෝ ඕබාරිතෝ කියන්න','ඕබාරිතෝ'],
  sk:'Napíšte čokoľvek alebo povedzte OBARITO', sl:'Vnesite karkoli ali recite OBARITO',
  sm:'Taina so’o se mea pe fai atu OBARITO', sn:'Nyora chero chinhu kana kuti OBARITO', so:'Qor wax kasta ama dheh OBARITO',
  sq:'Shkruani çfarëdo ose thoni OBARITO', sr:[`Укуцајте било шта или реците ${cyrillic}`,cyrillic],
  'sr-Latn':'Ukucajte bilo šta ili recite OBARITO', ss:'Bhala noma yini noma utsi OBARITO',
  st:'Thaepa eng kapa eng kapa o re OBARITO', su:'Ketik naon waé atawa ucapkeun OBARITO',
  sus:'Se yo se sɛbɛ xa a fala OBARITO', sv:'Skriv vad som helst eller säg OBARITO',
  sw:'Andika chochote au sema OBARITO', szl:'Napisz cokolwiek abo pedz OBARITO',
  ta:['எதையும் எழுதுங்கள் அல்லது ஓபாரிதோ என்று சொல்லுங்கள்','ஓபாரிதோ'],
  tcy:['ದಾದಾಂಡಲ ಬರೆಲೆ ಅತ್ತಂಡ ಓಬಾರಿತೋ ಪನ್ಲೆ','ಓಬಾರಿತೋ'], te:['ఏదైనా రాయండి లేదా ఓబారితో అని చెప్పండి','ఓబారితో'],
  tet:'Hakerek buat ruma ka dehan OBARITO', tg:[`Ҳар чизе нависед ё ${cyrillic} гӯед`,cyrillic],
  th:['พิมพ์อะไรก็ได้ หรือพูดว่า โอบาริโต','โอบาริโต'], ti:['ዝኾነ ነገር ጽሓፉ ወይ ኦባሪቶ በሉ','ኦባሪቶ'],
  tiv:'Nger kwagh môm môm shin ôr ér OBARITO', tk:'Islän zadyňyzy ýazyň ýa-da OBARITO diýiň',
  tn:'Kwala sengwe le sengwe kgotsa o re OBARITO', to:'Tohi’i ha me’a pe lea’aki ‘a e OBARITO',
  tpi:'Raitim wanem samting o tok OBARITO', tr:'Herhangi bir şey yazın veya OBARITO deyin',
  trp:'Tamo sabo sui ba OBARITO sa', ts:'Thayipa xin’wana na xin’wana kumbe u vula OBARITO',
  tt:[`Теләсә нәрсә языгыз яки ${cyrillic} дип әйтегез`,cyrillic], tum:'Lembani chilichose panji kuti OBARITO',
  ty:'Pāpa’i i te mea ato’a e aore ra a parau OBARITO', tyv:[`Чүнү-даа бижиңер азы ${cyrillic} деп чугаалаңар`,cyrillic],
  tzm:'Ari kra n wayen tra niɣ ini OBARITO', udm:[`Мае гинэ но гожтэ яке ${cyrillic} шу`,cyrillic],
  ug:['خالىغان نەرسىنى يېزىڭ ياكى ئوبارىتو دەڭ','ئوبارىتو'], uk:['Введіть будь-що або скажіть ОБАРІТО','ОБАРІТО'],
  ur:[`کچھ بھی لکھیں یا ${perso} کہیں`,perso], uz:'Istalgan narsani yozing yoki OBARITO deng',
  ve:'Thaipha tshiṅwe na tshiṅwe kana ni ri OBARITO', vec:'Scrivi calsiasi roba o dì OBARITO',
  vi:'Nhập bất cứ điều gì hoặc nói OBARITO', war:'Pag-type hin bisan ano o sidngon an OBARITO',
  wo:'Bindal lu la neex walla nga ne OBARITO', xh:'Chwetheza nantoni na okanye uthi OBARITO',
  yi:['שרײַבט עפּעס אָדער זאָגט אָבאַריטאָ','אָבאַריטאָ'], yo:'Tẹ ohunkóhun tàbí sọ OBARITO',
  yua:'Ts’íib ba’ax a k’áat wa a wa’ak OBARITO', yue:['輸入任何嘢，或者講奧巴里托','奧巴里托'],
  zap:'Bichiá xiixa o gabi OBARITO', zgh:['ⴰⵔⵓ ⴽⵔⴰ ⵏ ⵡⴰⵢⵏ ⵜⵔⵉⴷ ⵏⵖ ⵉⵏⵉ ⵓⴱⴰⵔⵉⵜⵓ','ⵓⴱⴰⵔⵉⵜⵓ'],
  'zh-Hans':['输入任何内容，或说奥巴里托','奥巴里托'], 'zh-Hant':['輸入任何內容，或說奧巴里托','奧巴里托'],
  zu:'Thayipha noma yini noma uthi OBARITO',
};
// Google Translate and browser tags that name a registry language differently.
/** @type {Record<string,string>} */
const aliases = { iw:'he', jw:'jv', tl:'fil', nb:'no', nn:'no', prs:'fa-AF', kmr:'ku', gom:'kok', mni:'mni-Mtei', 'zh-CN':'zh-Hans',
  'zh-SG':'zh-Hans', 'zh-TW':'zh-Hant', 'zh-HK':'zh-Hant', 'zh-MO':'zh-Hant', zh:'zh-Hans', ber:'tzm' };
const known = new Map(Object.keys(lines).map(tag => [tag.toLowerCase(),tag]));

/** @param {string} value @returns {string|undefined} */
function lookup(value) {
  const tag = known.get(value.toLowerCase()) ?? aliases[value];
  return tag && known.get(tag.toLowerCase());
}

/** Resolves any BCP 47 tag to its registry language. @param {string|undefined|null} requested */
export function registryTag(requested) {
  if (!requested) return undefined;
  try {
    const locale = new Intl.Locale(requested), full = locale.maximize();
    return lookup(locale.baseName) ?? lookup(`${locale.language}-${locale.region ?? ''}`)
      ?? lookup(`${full.language}-${full.script ?? ''}`) ?? lookup(locale.language);
  } catch { return undefined; }
}

/** @param {string|undefined|null} requested */
export function interfaceLines(requested) {
  const tag = registryTag(requested) ?? 'en', entry = lines[tag];
  const [prompt,name] = Array.isArray(entry) ? entry : [entry,brand.name];
  return { tag, brand:name, prompt };
}

const typedLines = {
  bn:'যেকোনো জায়গায় লিখুন', en:'Type anywhere', ja:'どこでも入力してください', ur:'کہیں بھی لکھیں',
};

/** @param {string|undefined|null} requested */
export function typingLine(requested) {
  const tag = registryTag(requested) ?? 'en';
  return Reflect.get(typedLines,tag) ?? 'Type anywhere';
}
