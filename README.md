# Ingatlan · Otthonra

Magyar nyelvű ingatlanpárosító alkalmazás. Egy felhasználó több ingatlant és több keresési igényt kezelhet, majd egyet aktiválva fedezheti fel a hozzá illő ajánlásokat. Magánszemélyként a keresői kedvelés ingyenes, ingatlanközvetítőként 1 kredit; az eladói ajánlás mindkét fióktípusnál 2 kredit. Kölcsönös érdeklődéskor megnyílik az üzenetküldés és láthatóvá válnak az elérhetőségek. Ingatlanközvetítőnek mindkét szerepben csak magánszemély ajánlható; magánszemély mindkét fióktípust láthatja.

Az eladó ingatlanok és keresési igények felvétele, illetve szerkesztése hat témakörre bontott űrlapon történik. Az állapotsoron követhető az előrehaladás; a korábbi lépésekre az addigi adatok megtartásával lehet visszatérni. Felfedezéskor a döntési gombok görgetés közben is a képernyőn maradnak. A Szűrők gomb először az aktív keresés vagy ingatlan beállításainak témakörös összesítőjét mutatja; innen a Szerkesztés gomb nyitja meg az űrlapot.

A kezdőoldal legfeljebb 16 keresési igényt és 8 eladó ingatlant mutat változatos válogatásban. A hirdetésre kattintva bejelentkezés nélkül megnyitható a teljes, képekkel és ismert paraméterekkel kiegészített adatlap. Az eladó az utca és a házszám megjelenítéséről külön dönthet; a telefonszám és az e-mail-cím továbbra is csak párosítás után érhető el. A keresés adatlapjáról az „Én is ilyet keresek” gomb az összes keresési feltételt átveszi egy szerkeszthető piszkozatba. Részletek: [publikus hirdetések](docs/PUBLIC-LISTINGS.md).

A visszajelzés-csomagok a vásárlástól számított két hétig folyamatosan működnek, szüneteltetés nélkül. A lejáratkor hiányzó válaszok után továbbra is kreditet írunk jóvá.

## Google Cloud tesztkörnyezet

A `scripts/gcp/` telepítői az `ingatlan-513620` projekthez készítenek külön `-dev` szolgáltatásokat: Firebase Hosting webet, Cloud Run API-t külön Google Cloud SQL Auth Proxy konténerrel, valamint Cloud SQL for MySQL-adatbázist. Az első indítás a saját Google Cloud Shellből történik; a telepítő kiírja a Google által biztosított HTTPS-címet. A tesztoldal valódi regisztrációt és szerveres adatmentést használ, ingyenes tesztkreditekkel.

**Az alap tesztadatcsomag 17 felhasználót, 481 ingatlant és 499 keresést tartalmaz**, köztük 4 ingatlanközvetítőt. Minden példafiók közös jelszava: `OtthonraDemo2026!`.

A publikus árkeret kipróbálásához Bence (`bence@otthonra.local`) „Teszt · Alkupozíciót védő keresés Debrecenben” keresése 80 milliós tényleges és 70 milliós publikus kerettel szerepel. Dániel (`daniel.kozvetito@otthonra.local`) „Teszt · Publikus keretes debreceni lakás” ingatlana 75 milliós: a keresőnek tökéletes, az eladónak részleges találat. A többi teljes találat kifutása után engedélyezhetők a részleges ajánlások.

| Fióktípus | E-mail-címek |
|---|---|
| Alap magánszemélyek | `anna@otthonra.local`, `peter@otthonra.local`, `eszter@otthonra.local` |
| Ingatlanközvetítők | `daniel.kozvetito@otthonra.local`, `kata.kozvetito@otthonra.local`, `gabor.kozvetito@otthonra.local` |
| Visszajelzés-próba | `visszajelzes-kereso@otthonra.local`, `visszajelzes-elado@otthonra.local` |
| Kedvelések és értesítések próbája | `aktivitas-kereso@otthonra.local`, `aktivitas-elado@otthonra.local`, `aktivitas-ingatlanos@otthonra.local` |
| További magánszemélyek | `reka@otthonra.local`, `bence@otthonra.local`, `julia@otthonra.local`, `marton@otthonra.local`, `lilla@otthonra.local`, `balazs@otthonra.local` |

Minden fiókban van aktiválható keresés vagy ingatlan. Anna, Péter és Eszter változatlanul 100 tesztkredittel indulnak; a többi fióknál a kezdeti keretből már levontuk az előkészített fizetős érdeklődéseket. A közvetítők aktív kereséssel indulnak: például Dániellel rögtön kipróbálható az 1 kredites keresői érdeklődés. Anna, Péter és Eszter eredeti alapmintái mellett sok új, egymáshoz illő magánszemély- és közvetítői ajánlat szerepel. A példafiókok megosztott, kitalált tesztadatokhoz tartoznak. Mind a 19 vármegyében és Budapesten vannak lakások és házak, kisebb garzontól nagy családi házig, eltérő árakkal, méretekkel és szobaszámokkal. A keresések között nyitott korlátú példák is szerepelnek.

### Beérkező érdeklődések és értesítések kipróbálása

A következő fiókok a következő szokásos tesztdeploy után használhatók, a fenti közös jelszóval:

| E-mail-cím | Kezdő aktív profil | Tesztkredit |
|---|---|---|
| `aktivitas-kereso@otthonra.local` | Magánszemély keresése | 468 |
| `aktivitas-elado@otthonra.local` | Magánszemély eladó ingatlana | 438 |
| `aktivitas-ingatlanos@otthonra.local` | Ingatlanközvetítő keresése | 490 |

A **Kapcsolatfelvételi kérelmek** menüben a keresőnek **62**, az eladónak és a közvetítőnek **61–61**, még érvényes, megválaszolatlan érdeklődése van az aktív profilján; az 50-es lapozás is kipróbálható. Dóra és Áron aktív profilján a beérkező kérelmek **8 különböző felhasználótól** érkeznek, tökéletes és részleges találatokkal: a keresői oldalon 57–100%, az eladói oldalon 51–100% közötti értékekkel. Az aktív keresés 10, az aktív ingatlan 11 különböző embernek küldött érdeklődését is előkészítettük. A címek változatos, természetes megfogalmazásúak; a keresések egyes szám első személyben szólnak.

A viszonzott párok a **Párosítások** között szerepelnek. Dóra induló aktív kereséséhez Rékával, Bencével és Júliával, Áron induló aktív ingatlanához Mártonnal, Lillával és Balázzsal tartozik egy-egy előkészített beszélgetés. Így profilváltás nélkül három különböző ember chatje látható; mindkét aktív profilnak két olvasatlan bejövő üzenete van. Olvasott üzenet, eltérő utolsó üzenetidő és más saját profilokhoz tartozó olvasatlan beszélgetés is szerepel. Dórának 14 ingatlana és 15 keresése, Áronnak 14 ingatlana és két keresése, Nórának két ingatlana és két keresése van. Az **Értesítések** között beérkező érdeklődés, létrejött párosítás és új üzenet is szerepel, olvasott és még nem olvasott példákkal, inaktív profilokra vonatkozó eseményekkel. A menü jelvénye a legutóbbi megnyitás óta érkezett új eseményeket mutatja. Ezek a fiókok 500 tesztkredites induló keretet kapnak; a fenti egyenlegekből már levontuk a minták fizetős érdeklődéseit, és a kreditnapló ezeket is tartalmazza.

A **Kapcsolatfelvételi kérelmek → Bejövő** lista és a mellette látható szám mindig az **aktív profilhoz** tartozik. A **Kimenő** almenüben az aktív profil elküldött kérelmei láthatók a küldés időpontjával és az aktuális válaszállapottal. A felfedezésben és az adatlapon a piros kapcsolatfelvételi címkére kattintva megnyitható a küldő és a kérelem dátumai, majd közvetlenül elfogadható vagy elutasítható a kérelem. A küldő adatablakának bezárása visszavisz ugyanahhoz a kérelemhez; profil-, fiók- vagy oldalváltáskor nem hoz vissza régi ablakot. A küldésnél dátum, a lejáratnál az utolsó 24 órában időpont is látszik. Az aktivitási profilsáv a megadott helyet kitölti: az aktív profil után az új elemek, majd az összes elem száma szerint sorol, végül az üres profilokat is megjeleníti, ha van hely. A többi profil eseménye az **Értesítések** között is elérhető. A többprofilos működés kipróbálásához válts ezekre a saját profilokra:

| Fiók | Profil címe | Érvényes érdeklődés |
|---|---|---|
| `aktivitas-kereso` | Megtalálnám az otthonomat Budapest térségében · 65 m²-től, 3 szobától | 62 |
| `aktivitas-kereso` | Otthont váltanék: 2 szobára van szükségem · Budapest · 40 m²-től, 2 szobától | 2 |
| `aktivitas-kereso` | Tágasabb otthonra vágyom Budapest környékén · 40 m²-től, 2 szobától | 2 |
| `aktivitas-elado` | 3 szoba és egy új lehetőség Budapest környékén | 61 |
| `aktivitas-elado` | 68 m², ahol minden szobának megvan a helye | 2 |
| `aktivitas-elado` | Új lakóra vár ez a 3 szobás lakás · Budapest · 48 m², 3 szoba | 3 |
| `aktivitas-ingatlanos` | Hosszú távra keresek lakást Budapest térségében · 60 m²-től, 3 szobától | 61 |
| `aktivitas-ingatlanos` | 100 millióig keresek lakást | 5 |

A v20 mintakészletben Dóra és Áron fiókjához is négy-négy, 16–24 napja küldött, lejárt bejövő kérelem tartozik: kettő az induló aktív, kettő egy második saját profilhoz. A **Bejövő** listán görgess az érvényes kérelmek után a **Lejárt kérelmek** részhez. Megnézett és meg nem nézett lejárt példa is van; a fizetős, időben meg nem nézett kérelmek visszatérítése a kreditnaplóban és az értesítések között is szerepel. Az induló aktív listák teljes elemszáma így 64 és 63, ebből 62 és 61 még érvényes.

A sok további mintaprofil a hosszú beérkező listák ellenoldalát biztosítja. Ezekhez külön nem készítettünk mindenhol érdeklődést; a fenti profilokkal viszont a váltás, a különálló számlálók és a már meglévő párosítás melletti új érdeklődés is kipróbálható.

Azonos tesztrevízió újraindításakor az érdeklődések, beszélgetések és az értesítések olvasottsága megmarad. Új tesztrevízió telepítése a teljes mintakészlettel együtt ezeket is alaphelyzetbe állítja.

### Visszajelzés kipróbálása

1. Lépj be a `visszajelzes-kereso@otthonra.local` fiókkal, jelszó: `OtthonraDemo2026!`.
2. Kattints a **Teszt újraindítása** gombra, majd utasítsd el az első ingatlant. A kérdés azonnal megjelenik; válassz egy gombot.
3. Jelentkezz ki, és lépj be a `visszajelzes-elado@otthonra.local` fiókkal, ugyanazzal a jelszóval. A **Statisztikák és visszajelzések** oldalon látszik az egy beérkezett válasz.

A próba tetszőlegesen újraindítható a két kijelölt tesztfiókból. Az eladó előre megvett 10 válaszos csomaggal és 90 tesztkredittel indul, a kereső a következő elutasításnál kap kérdést. A gomb csak a külön előkészített tesztkörnyezetben érhető el, és csak a próba adatait állítja vissza; más tesztfiókok tevékenységét megőrzi.

A feltöltést a telepítéskor egyszer lefutó inicializáló Job végzi, az API frissítése előtt. Merge után a szokásos **Actions → Deploy Google Cloud test → Run workflow → main** telepítést indítsd: a backendbe beágyazott tesztadatcsomag automatikusan létrejön, külön adatfeltöltő parancs vagy workflow nélkül.

A workflow alapból beköti a már létrehozott `otthonra-geocoding-dev` Secret Manager-kulcsot a szerveroldali Google-címkereséshez; a meglévő `GCP_DEV_CONFIG` változót nem kell módosítani. Cloud Shellben ehhez `bash scripts/gcp/run-dev.sh --deploy-only --google-geocoding` használható. Kulcs nélküli teszttelepítésnél vedd ki a workflow `use_google_geocoding` jelölését. A kulcs és a futtatási jogosultság egyszeri beállítása a telepítési útmutatóban szerepel.

**Minden új teszt Cloud Run-revízió friss tesztállapotot kap:** az alkalmazásadatok törlődnek, majd visszaállnak a fenti példafiókok, ingatlanok, keresések és kezdő kreditek. Ez a tesztelés közben létrehozott saját fiókokat, döntéseket, párosításokat és üzeneteket is törli. Azonos revízió új példányának indulásakor vagy újraindításakor az adatok megmaradnak; egy korábban már feltöltött régi revízió újraindítása sem törli az újabb tesztállapotot.

Az automatikus tesztfeltöltés kizárólag `Deployment__Environment=test` és `Database__SeedTestFixtures=true` mellett fut. A csomag verziója `20261221-test-fixtures-v20`; a teszttelepítő bekapcsolja a megfelelő jelzőt. A példafiókok külön keresztnév- és vezetéknév-mezőket használnak; a nyilvános hirdetői név a keresztnév. A szokásos éles környezetben ez a törlés és feltöltés nem fut le.

**A visszatérítések ütemezésének első telepítésekor** a teljes `bash scripts/gcp/run-dev.sh` parancs szükséges a Cloud Shellben, a frissített tároló gyökeréből; ez létrehozza az új tesztütemezőt is. A későbbi kiadások a megszokott Actions workflow-val mennek.

Első telepítés, várható költség, Google-hitelesítés és későbbi GitHub-kiadások: **[docs/GOOGLE-CLOUD-TEST.md](docs/GOOGLE-CLOUD-TEST.md)**. A dokumentáció az előkészített telepítést írja le; az alkalmazás Google Cloudban történő tényleges indulását a helyszíni health-ellenőrzés igazolja. A saját dev aldomain később hozzáadható.

## Fejlesztőkörnyezet a felhőben

A tároló tartalmazza a fejlesztéshez szükséges .NET 8 SDK, Node.js 22 és MySQL 8.4 környezet konfigurációját a `.devcontainer/` alatt. Devcontainer-kompatibilis felhős környezetben (például GitHub Codespaces) a környezet automatikusan telepít, fordít és indít. A webes felület a továbbított **3000-es porton** érhető el, az API ugyanazon a címen, az `/api` útvonal alatt működik. Telefonon sem kell a távoli API localhost-címét kézzel megadni.

Az utcakereső indexét a .NET-build automatikusan előállítja és az API-ba csomagolja; az új példányok kész indexet töltenek be. Külön generáló parancs nem szükséges. Az indulási optimalizálás működése és ellenőrzése: [előállított utcakatalógus](docs/STREET-INDEX.md) és [telepítéskori adatbázis-előkészítés](docs/DEPLOYMENT-INITIALIZATION.md). Az új Job és erőforrásra szűkített jogosultsága egyszeri bootstrap-frissítést igényel; az API későbbi indulásai csak az elkészült állapotot ellenőrzik.

Más felhős fejlesztőkörnyezet előkészítésekor az installlépés: `bash scripts/cloud-setup.sh`; az indítás: `node scripts/dev.mjs --background`. A telepítő a hiányzó .NET 8 SDK-t a projekt saját, Gitből kizárt `.local/` könyvtárába telepíti. A MySQL-t a mellékelt konfiguráció indítja, vagy a `ConnectionStrings__MySql` változóval megadott szervert használja. A szükséges eszköz- és hálózati jogosultságokat a futtatókörnyezetnek biztosítania kell.

A pull requestek, a `main` és `codex/google-cloud-test` ág push-eseményei, valamint a kézi indítás elindítják a GitHub Actions ellenőrzést: .NET-fordítás, xUnit- és JavaScript-tesztek, böngészős próbák, valamint valódi MySQL-en végzett API-integrációs és sémafrissítési tesztek. A független tesztek párhuzamosan futnak. Merge után a CI pontosan egyező teljes Git-fára, ellenőrzött bizonylattal újra felhasználhat egy sikeres teljes futást; eltérésnél minden teszt újra lefut. Részletek: [CI és tesztfuttatás](docs/CI-TESTING.md). A tesztadatbázis ideiglenes; az alkalmazás fejlesztői adatbázisa Docker-kötetben marad meg.

Fejlesztői újraindítás: `node scripts/dev.mjs --restart`; állapotellenőrzés: `node scripts/dev.mjs --status`. A parancs kiírja a tényleges helyi és Codespaces-címet. A webes felület API-hibánál is elérhető marad, a leálló szolgáltatásokat a felügyelő újraindítja. A Codespace-hez történő visszacsatlakozáskor az indítás automatikusan lefut.

Részletes előkészítés és indítás: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Gyors indítás saját gépen

Szükséges: Docker Compose és Node.js 20+. A projekt gyökerében:

```sh
node scripts/setup-local.mjs
docker compose up --build -d
```

- Felület: **http://localhost:8080**
- API: **http://localhost:5080/api/health**
- A felület **Beállítások → Kapcsolódás a saját szerverhez** részében add meg a `http://localhost:8080` címet (a felülettel azonos címet).
- Helyi példafiókok: `anna@otthonra.local` és `peter@otthonra.local`, jelszó: `OtthonraDemo2026!`. Saját fiókot is regisztrálhatsz a kapcsolódási űrlapon. A felhős tesztoldal külön feltöltött példáit a fenti Google Cloud szakasz írja le.

A webes felület önmagában böngészős demóként is használható. Demómódban a módosítások csak az adott böngészőben tárolódnak, az üzenetek nem jutnak el valódi emberekhez, a kreditfeltöltés nem jár fizetéssel. API-kapcsolat esetén a .NET backend és a MySQL tárolja az adatokat. A demó és a valós API adatai külön maradnak.

Korábbi MySQL 8.0-s fejlesztői kötet esetén az első 8.4-es indítás előtt kövesd a [mentési és frissítési lépéseket](docs/DEVELOPMENT.md#meglévő-mysql-80-fejlesztői-kötet-frissítése). A verzióváltáshoz nem kell törölni az adatbázist vagy a Docker-kötetet.

## Mi készült el?

- Ingatlanonkénti eladói statisztikák: egyedi elért keresők, kedvelő emberek, az ingatlannal kedvelt keresések és a párosítási arány. A mérés a ténylegesen megjelenő kártyákat számolja, keresőnként egyszer.
- Eladói visszajelzéskérés 10/20/50 válaszos csomagokban, válaszonként 1 kreditért. A csomag két hétig tart; a hiányzó válaszok kreditje automatikusan visszajár, értesítéssel. A keresők legfeljebb körülbelül minden huszadik elutasítás után kapnak egykattintásos kérdést. A „Nem szeretnék válaszolni” nem fizetett visszajelzés. A válaszok név nélkül, ingatlanonként gyűlnek össze.

- Kétlépcsős ajánló: minden feltételt teljesítő találat 100%, a részlegesek eltérésarányos súlyozott pontot kapnak és csak külön hozzájárulás után jelennek meg. A helyszín és típus kizáró feltétel. Keresőként azonos egyezésnél a beérkezett kedvelés és ár-érték arány, eladóként a beérkezett kedvelés, egyezés és keresési specializáltság rendezi az ajánlatokat. [Képletek és súlyok](docs/ARCHITECTURE.md#egyezési-százalék-és-rangsorolási-mutatók). A kártyák a teljesülő feltételeket röviden jelzik; eltérésnél csak a másik fél konkrét paraméterét mutatják, a saját feltételek ismétlése nélkül. A típust/helyszínt nem ismétlik az egyezési listában; a specializáltság százalékban látszik.

- Bejelentkezés nélküli, keresési igényekre épülő kezdőoldal néhány eladó ingatlannal. Hozzávetőleges, vármegye szintű IP-alapú ajánlás, helyhozzáférési engedélykérés nélkül; a régió kézzel is kiválasztható. Sikertelen becslésnél országos példák jelennek meg. A keresések és az ingatlanok már az első képernyőn megjelennek, külön eladói és otthonkereső csatlakozási gombbal. Az ajánló változatos típus-, ár-, méret- és helyszínmintát választ, oldalfrissítéskor új összeállítással. A hirdetések saját címét, a tulajdonos keresztnevét és strukturált adatokat közöl; az elérhetőségek és a pontos címmező rejtve maradnak. Az elérhetőséget tartalmazó nyilvános címek helyett biztonságos helyettesítő cím jelenik meg.
- A fizetett, 14 napig megválaszolatlan kedvelés eredeti kreditdíja egyszer visszajár, alkalmazáson belüli értesítéssel és kreditnapló-bejegyzéssel. A határidőn belüli kedvelés vagy elutasítás válasznak számít; későbbi válasz esetén a visszatérítés továbbra is jár. A felhőben óránkénti feldolgozás és belépéskori ellenőrzés kezeli az esedékes jóváírásokat.

- Regisztrációkor magánszemély vagy ingatlanközvetítő fiók választható. Mások ajánlatain a „Magánszemély” vagy „Ingatlanközvetítő” jelölés látszik; a saját ingatlanokon és kereséseken nincs ismételt fióktípusjelzés.
- Közvetítők mind keresőként, mind eladóként csak magánszemélyekkel kapnak ajánlást. A szerver a közvetítő–közvetítő döntést is elutasítja; a korábbi párosítások és beszélgetések megmaradnak.
- „Hirdetés jelentése” mások ajánlatainál: jelentés mások ingatlanainál és kereséseinél. Egy ok választható: „Ingatlanközvetítő” (csak magánhirdetésnél), „Hamis, megtévesztő tartalom”, „Egyéb szabálytalanság” vagy „Már nem aktuális”. A jelentés az adott entitáshoz és okhoz tartozik; az UTC-időbélyeg az adatbázisban marad, a felületen nem jelenik meg.
- Külön „Téged kedveltek” menüpont az éppen aktív ingatlant vagy keresést kedvelő profiloknak. A lista megtekintése ingyenes, a viszonzásra a szokásos kreditdíj vonatkozik. Látszik a korábbi saját döntés, a párosítás és az is, ha a pár jelenleg nem illeszkedik; elérhetőség továbbra is csak kölcsönös találatnál nyílik meg.
- Az „Értesítések” az összes saját profil eseményeit összegyűjti: kedvelések, párosítások, új üzenetek, névtelen visszajelzések, csomagesemények és kreditjóváírások. A megnyitás szükség esetén átvált a megfelelő saját profilra. Az olvasottság tartós, az olvasatlan eseményeket menü- és fejlécszámláló jelzi.
- Magyar, mobilméretre is alkalmazkodó felület, ingatlanfotókkal, kattintással, billentyűzettel és húzással kezelhető ajánlókártyákkal.
- Ingatlanok és keresési igények létrehozása, szerkesztése, törlése, aktív profil kiválasztása. A törléshez nincs visszaállítás a felületen; a korábbi párosítások és beszélgetések megmaradnak.
- Település-kiegészítés eladói és keresői oldalon, 3155 magyar település és Budapest 23 kerülete közös katalógusából. Mentéshez találatot kell választani.
- Egy keresésben több település és budapesti kerület is választható, például Budapest V. kerület, Budapest IX. kerület, Solymár és Pilisvörösvár. Bármely kiválasztott hely megfelelhet; a teljes Budapest választása minden kerületet elfogad.
- Térképes helyszínválasztó a kezdőoldali kereső és a keresési igények űrlapja alatt: szöveges választásra automatikus nagyítás, kattintható városrészek, több helyszín és átfedő területek választója. A térképen választott városrész az adott teljes város kijelölését szűkíti. A 4308 városrész megjelenítési rétegei csak a látható környékhez töltődnek be. [Működés és térképadatok](docs/MAP-SEARCH.md).
- 24 KSH szerinti városkörnyék is kiválasztható a keresésben, például „Budapest és környéke (81 település)” és „Debrecen és környéke (13 település)”. A szám a központot is tartalmazza; a csoportok konkrét településekkel és kerületekkel együtt használhatók. [Források és teljes lista](docs/LOCATION-DATA.md#város-és-környéke-csoportok).
- Regisztráció előtt is elkezdhető az adatlap: a kezdőoldali „Hol keresel?” mező és a mintakártyák ugyanabba a hat lépéses űrlapba vezetnek. A böngésző megőrzi a kitöltést; regisztráció vagy belépés után a befejezett keresés/ingatlan egyszer kerül a fiókba, automatikus, szerkeszthető címmel. [Működés és ellenőrzés](docs/GOOGLE-CLOUD-TEST.md#regisztráció-előtti-kitöltés).
- A helyszínlista a beviteli mező alatt jelenik meg, és máshová kattintva választás nélkül bezárható. Új keresés mentése után külön visszajelzés és „Ingatlanok felfedezése” gomb segít az aktiválásban.
- Keresésnél a minimumár, a maximum alapterület és a maximum szobaszám elhagyható; az üres mező valóban nyitott korlát. Házhoz kötelező telekméretet megadni; emeletet, erkélyt és liftet nem kérünk.
- Az űrlap bal oldalán elkülönített függőleges lépésmenü, mobilon kompakt, rögzített alsó lépéssáv segíti a kitöltést. A Tovább gomb a tartalom tetején és alján marad. A képes típuskártya csak kijelöl, az opcionális képes választások ismételt kattintással törölhetők. A falazatokhoz külön magyarázat nyitható.
- Magasföldszint és 8 vagy afölötti emeletcsoport; a korábbi pontos emeletek megőrzésével. Emelet/lift az ingatlanjellemzőknél, zárószint és földszint/szuterén kizárásával; eladóknál megadható az épület legfelső emelete. Kereshető légkondi és lakásnál saját kert, az adatok teljes mentésével és párosításával.
- Opcionális, több értéket elfogadó keresési feltételek: állapot, falazat, épületkor, kilátás, fűtéstípus és emelet; külön választható belmagasság. Az ingatlanon egy érték adható meg; az állapot kötelező.
- Képes főfűtés-választó a keresőkkel közös listából, több parkolóhely kijelölése; képes, háromállapotú választók erkélyhez, légkondihoz, saját kerthez, szigeteléshez és napelemhez. Évszámos építésiidő-csúszka pontos/körülbelüli jelöléssel, kereséskor dinamikus korkategóriával. Lifttel magasabb emelet engedélyezése és három finanszírozási választás. Energetikai tanúsítvány a jelenlegi magyar színskálán, keresői minimumszűrővel és tetőtér-feltételekkel. Az igen/nem mezők az ismeretlen értéket is megőrzik; kiegészítő fűtést az új űrlap már nem kér. Részletes értékek és API-mezők: [Ingatlanparaméterek](docs/PROPERTY-PARAMETERS.md).
- Külön egész- és félszobaszám az eladóknál, az összetétel megőrzésével. A keresési minimum és maximum szobaszám nem gépelhető mező, hanem plusz–mínusz gombokkal, 1-től egész szobánként állítható kijelzés; 1 alatt visszaáll a korlát nélküli állapotra. A számmezőkben a negatív érték bevitele blokkolt.
- Hely, típus, ár, alapterület, szobaszám és a megadott opcionális paraméterek szerinti megfelelés; a már elbírált párok kizárása.
- JWT-hitelesítés, sózott PBKDF2-jelszótárolás, tulajdonosi jogosultságok, rejtett elérhetőségek.
- Végleges, újraküldés esetén egyszer feldolgozott döntések; tranzakciós kreditlevonás, kreditnapló és kölcsönös párosítás.
- Párosításokhoz kötött kapcsolatfelvétel és üzenetküldés. A leírások elérhetőség-ellenőrzése a tagolt és betűvel kiírt telefonszámokat, valamint az álcázott e-mail-címeket is vizsgálja a felületen és a backendben.
- Stripe Checkout integráció szerveroldali csomagárakkal és aláírt, idempotens webhookos kreditjóváírással. A használatához saját Stripe-kulcsok és HTTPS-webhook szükségesek.
- Frontendtől független REST API későbbi mobilkliensekhez.

## Felépítés

```text
dist/                    Önálló webes frontend, natív JavaScript + CSS
  model.js               Böngészős demó és helyi adatmentés
  api.js                 Aszinkron adapter a .NET REST API-hoz
  locations.js           Település- és kerületválasztás, helyegyezés
  data/settlements.json  A frontend és backend közös településkatalógusa
backend/Otthonra.Api/     .NET 8, EF Core és Pomelo MySQL
backend/Otthonra.Tests/   Szerveroldali szabályok egységtesztjei
backend/smoke.mjs         API-integrációs ellenőrzés futó tesztszerverhez
tests/                   Böngészős üzleti tesztek
scripts/setup-local.mjs   Helyi titkok létrehozása értékek kiírása nélkül
docker-compose.yml       MySQL 8.4 + .NET API + Nginx frontend
```

A frontend nem igényel buildlépést. Helyi statikus kiszolgálás: `python3 -m http.server 8080 --directory dist`. A HTML-t HTTP-n nyisd meg, mert az ES-modulok fájlból való megnyitását a böngészők korlátozzák.

Részletes API-leírás és szerverindítás: [backend/README.md](backend/README.md). Frontend összekötése: [docs/API-INTEGRATION.md](docs/API-INTEGRATION.md). Fizetés: [docs/PAYMENTS.md](docs/PAYMENTS.md).

Az API egy ingatlan helyét `locationId`, egy keresés helyeit `locationIds` azonosítókkal kezeli; az olvasható adatokat a `location`, illetve `locations` mezőben adja vissza. A nyilvános `GET /api/locations?q=Budapest%20V&limit=8` végpont `{items:[...]}` választ ad. A katalógus forrása és frissítése: [docs/LOCATION-DATA.md](docs/LOCATION-DATA.md).

## Ellenőrzés

```sh
node tests/model.test.mjs
node tests/frontend.test.mjs
node tests/api.test.mjs
node tests/locations.test.mjs
node tests/areas.test.mjs
node tests/attributes.test.mjs
node tests/development.test.mjs
node tests/gcp-deployment.test.mjs
node tests/gcp-run-config.test.mjs
node tests/gcp-bootstrap.test.mjs
node tests/gcp-mysql.test.mjs
node tests/gcp-firebase.test.mjs
node tests/gcp-runner.test.mjs
node tests/gcp-push.test.mjs
node tests/gcp-status.test.mjs
node tests/gcp-seed.test.mjs
node tests/demo-data.test.mjs
node scripts/gcp/export-demo-data.mjs --check
dotnet test backend/Otthonra.Tests/Otthonra.Tests.csproj
node backend/smoke.mjs http://localhost:5080
```

A JavaScript-tesztek a katalógust, a modellt, az API-adaptert, az offline felületet, az indítási életciklust és a Google Cloud-telepítés előkészítését ellenőrzik. A CI .NET-fordítást, xUnit-teszteket, Docker-buildet, valódi MySQL-es API-próbákat és Chromium-teszteket futtat. Az offline felületi tesztek szimulált DOM-ot, az API-adapter tesztjei mock HTTP-válaszokat használnak. A telepítőtesztek nem helyettesítik a felhasználó Google Cloud-projektjének tényleges telepítését és külső elérésének ellenőrzését. Stripe-próbafizetéshez saját tesztkulcsok szükségesek. A korábbi bizonyított eredmények és futáslinkek: [docs/VALIDATION.md](docs/VALIDATION.md); az aktuális commit eredménye a pull request ellenőrzéseinél látható.

## Meglévő adatok frissítése

A normál additív sémafrissítés megőrzi a MySQL-adatokat és a böngészős demó mentett döntéseit, találatait. A felhős teszttelepítés külön, engedélyezett inicializáló Jobja az új Cloud Run-revízió kiadása előtt az alkalmazásadatokat alaphelyzetbe állítja a fenti tesztadatcsomagra. Helyi fejlesztésnél `Database__Initialize=true` esetén az indulás az EF `EnsureCreated` után lefuttatja a `SchemaUpgrade` additív, ismételhető frissítését (`20261102-locations-and-lot-area`): hozzáadja a helyazonosító- és telekméretmezőket. A meglévő helyadatokat a rendszer az ismert település- és kerületnevekből értelmezi. Frissítéshez indítsd újra az új verziót a meglévő kötettel; az adatbázist és a Docker-kötetet nem kell törölni.

A `20261123-floor-and-garden-amenities` a legfelső emelet, a kertadatok és az új keresési követelmények nyolc oszlopát adja hozzá adatvesztés nélkül. A szokásos új API-képes telepítés szükséges hozzá.

Az opcionális ingatlanparaméterekhez a `20261105-property-attributes` verzió új oszlopokat ad hozzá a meglévő sorok és kapcsolatok megőrzésével. A `20261106-seller-form-details` a szobabontást, kiegészítő fűtést, több parkolóhelyet és keresési fűtésszűrőt adja hozzá. A `20261107-account-types-and-reports` a felhasználói fióktípust és az időbélyegzett `UserReports` táblát vezeti be; a meglévő fiókok magánszemélyként maradnak használhatók. A `20261107-interactions-and-report-reasons` megőrzi a korábbi jelentéseket és időbélyegeiket, és a jelentések egyediségét bejelentő–entitás–ok szerint állítja be. A `20261108-public-landing-and-like-refunds` a visszatérítés egyszeri könyvelését és az olvasható értesítéseket adja hozzá. Ehhez az új backendképet kell telepíteni; a korábbi kép ismételt használata ezt a fejlesztést nem tartalmazza.

A backend Docker-buildjének kontextusa a tároló gyökere, mert a közös településkatalógust is beágyazza. A Compose ezt már beállítja; közvetlen buildhez a gyökérből használd a `docker build -f backend/Dockerfile .` parancsot.

## Élesítés

A Docker-alapbeállítások helyi kipróbálásra valók. Éles környezethez Production mód, HTTPS, saját titkok, pontos CORS-origin és kikapcsolt demóadatok szükségesek. A fizetési kulcsokat kizárólag a backend kapja meg. Sémafrissítés előtt készüljön adatbázismentés; az aktuális additív frissítéshez az inicializálásnak engedélyezettnek kell lennie, a további változásokhoz is verziózott frissítés szükséges. A képek jelenleg HTTPS-hivatkozásokkal adhatók meg. Közvetlen képfeltöltés, e-mail-megerősítés, jelszó-visszaállítás és üzemeltetési megfigyelés nincs ebben az első verzióban.

### Kapcsolatfelvételi kérelmek: kipróbálható állapotok (TEST v24)

A következő telepítés visszaállítja a tesztadatokat. Belépés: `aktivitas-kereso@otthonra.local` (Teszt Dóra) vagy `aktivitas-elado@otthonra.local` (Teszt Áron); jelszó: `OtthonraDemo2026!`.

| Mit próbálj ki? | Melyik profillal / hol? |
| --- | --- |
| Friss, még válaszra váró kérelem | A kezdetben aktív profil Kimenő menüjében nyisd meg a még érvényes kérelmet. |
| Lejárt kérelem újraküldése | Ugyanott van látott és nem látott lejárt kérelem; a részletes adatlapon az Újraküldés új, 14 napos kérelmet küld normál kreditáron. |
| A másik fél által elutasított kérelem | A kezdetben aktív profil Kimenő menüjében; az adatlapon nincs újraküldés, amíg a címzett nem oldja fel az elutasítást. |
| Saját elutasítás utáni meggondolás | Válts a **Kapcsolatkérés-próba · Elutasítás után újragondolható keresés** (Dóra), illetve **… lakás** (Áron) profilra. A Bejövő lista végén a **Még elfogadható…** hirdetés 5 napos: az adatlapon a Mégis elfogadom, vegyük fel a kapcsolatot! valódi pozitív választ küld; a bal oldali Elutasítottad gomb inaktív. |
| Lejárt kérelem elutasításának újragondolása | Ugyanezen a profilon a **Már felszabadítható…** hirdetés 18 napos: a Vegyük fel a kapcsolatot! az eredeti kezdeményező szándékát felhasználva kölcsönös kapcsolatot hoz létre. |
| Eleve nincs találat, értesítés be/ki | **Még nincs találat · Értesítés bekapcsolva/kikapcsolva** (Dóra), illetve **Még nincs kereső · Értesítés bekapcsolva/kikapcsolva** (Áron). |
| Minden ajánlat elbírálva, korábbi elutasítások újranézése | **Mindent végignéztem · Korábbi elutasítások újragondolása** (Dóra), illetve **Minden keresőt végignéztem · Korábbi elutasítások újragondolása** (Áron). Mindkettőn van egy korábban elutasított ajánlat. Felfedezésben a Lássuk a következőt! megtartja az elutasítást; a Vegyük fel a kapcsolatot! egyetlen művelettel kérelmet küld. Az adatlap bal oldali Nem az igazi gombja inaktív. |
| Értesítésből visszatérés a megfelelő profilhoz | Az utóbbi profilokhoz előkészített „Új ajánlások érkeztek” értesítés is tartozik; megnyitása a hozzá tartozó profil felfedezését nyitja. |
| Értesítések be- és kikapcsolása | Bármely saját profil Kereséseim / Saját ingatlanok kártyájának jobb felső csengőjével; meglévő ajánlatok mellett is. A szürke, áthúzott csengő kikapcsolt állapotot jelöl. |

Új ajánlásról szóló értesítés tényleges kiváltásához hozz létre a kiválasztott üres profilnak megfelelő, másik fiókhoz tartozó nyaralóhirdetést / nyaralókeresést. Az ellenőrzés háttérben, legfeljebb az ütemezett futáskor történik; nem minden oldalbetöltéskor. A kétféle üres állapothoz a katalógusban külön profilok tartoznak, így ezek kipróbálása nem módosítja a szokásos aktív tesztprofilok bejövő kérelmeit.
