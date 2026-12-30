# Változásfüggő CI és MySQL 8.4

A támogatott adatbázis minden futó környezetben **MySQL 8.4**: a Docker Compose, a devcontainer, a Google Cloud SQL és a CI is ezt használja. A .NET és a Pomelo csomagverziói ettől függetlenek. A meglévő helyi adatbázis biztonságos frissítését a [fejlesztői útmutató](DEVELOPMENT.md) írja le; a változtatás nem töröl Docker-kötetet vagy adatbázist.

## Melyik változtatás mit tesztel?

A kapcsolatfelvételi felület regressziói közül a `connection-requests.test.mjs` és a `match-score-badges.test.mjs` a statikus csoportban fut. A `connection-requests-browser.test.mjs` egyszer, a `workspace` böngészőcsoportban ellenőrzi a felfedezésből és adatlapról megnyitott kérelmeket, a valódi egér-/érintéses válaszadást, az időbélyegeket, a személyadatok védelmét és a Kimenő almenüt asztali, táblagépes és mobil méreten. Ezekhez nincs szükség MySQL-re; az új szerveroldali kimenőlista-szerződés valódi API-ellenőrzése a meglévő `backend/interaction-smoke.mjs` része.

A **Build and integration tests** minden PR-frissítéskor és a `main` / `codex/google-cloud-test` push-eseményeinél elindul. A teljes workflow helyett a benne lévő tesztcsoportokat választjuk ki. Így a kötelező összesített ellenőrzés mindig megjelenik, a szándékosan kihagyott csoport pedig megkülönböztethető a hibás vagy megszakított teszttől.

A pontos, verziókezelt függőségi szabályok a `scripts/ci/select-tests.mjs` fájlban vannak. Példák:

| Változtatás | Ellenőrzés |
| --- | --- |
| `AGENTS.md`, beágyazott útmutatók | Egyetlen alkalmazás-tesztcsoport sem; csak a tervező és összesítő metaadat-kapuk futnak |
| Dokumentáció | Statikus és szerződésellenőrzések; nincs böngésző vagy MySQL |
| Kizárólag emailes backend (`AccountEmail.cs`, `EmailDelivery.cs`, `TransactionalEmail.cs`) és `TransactionalEmailTests.cs` | Backend-egységtesztek; nem indul MySQL, API-példány vagy böngésző |
| `scripts/gcp/bootstrap-dev.py`, `prepare-run.mjs`, `prepare-site.mjs` | Statikus konfigurációs és csomagolási ellenőrzések szimulált cloud-parancsokkal; nincs valódi MySQL, böngésző vagy cloud-művelet |
| Térkép stílusa | Statikus ellenőrzések és az érintett térképes / onboarding böngészőcsoportok |
| `location-map.js` | Statikus ellenőrzések és mind a négy böngészőcsoport: a modul a demo térbeli illesztésében is szerepel |
| Általános stíluslap | Statikus ellenőrzések és a négy böngészőcsoport; nincs adatbázis-migrációs futás |
| Kampányoldalak szövege és stílusa (`campaign-pages.js`, `campaign-pages.css`) | Statikus, előállított HTML-/Hosting- és onboarding böngészős ellenőrzések; nincs MySQL |
| Közös alkalmazásvezérlő (`app.js`) | Statikus ellenőrzések és a négy böngészőcsoport; nincs API-/MySQL-integráció |
| Böngészős API-kliens (`api.js`), modell-, piszkozat-, illesztési és egyéb közös felületi segédek | Statikus ellenőrzések és a négy böngészőcsoport; nincs API-/MySQL-integráció |
| Besorolt, generált böngészős JavaScript-adatmodulok | Statikus kanonikusadat-/generátor-/paritásellenőrzések és a négy böngészőcsoport; nincs MySQL |
| Érdeklődési gombok és illusztrációk (`interest.js`, `attribute-card-art.js`) | Statikus ellenőrzések és az érintett böngészőcsoportok; nincs API-/MySQL-integráció |
| Ismert böngészős vagy .NET-teszt módosítása | Az adott tesztet futtató csoport és a használt tesztsegédek összes fogyasztója |
| Más közös backend, szerver által használt kanonikus JSON/GZ, generátor, szerveroldali API-szerződés, Hosting-konfiguráció (`runtime-config.js`, `index.html`), végrehajtható CI-szabály vagy ismeretlen új fájl | Teljes tesztkészlet MySQL 8.4-en |

Vegyes változtatásnál a szükséges csoportok uniója fut. Egy korábban nem besorolt fájl továbbra is teljes ellenőrzést kér, ezért új függőséget nem lehet véletlenül teszt nélkül bevezetni. A meglévő tesztesetek megmaradnak.

A backend lefedettségét a terv `backendMode` mezője külön jelzi: `none`, `unit` vagy `integration`. Egy emailes és egy adatbázisos változtatás együtt `integration` módot kér; az útmutatófájl nem bővíti és nem csökkenti a többi fájl követelményeit. Az új, kizárólag emailes backendfájlt is a hozzáadásakor kell a unitréteghez besorolni. Az emailes kivétel nem fájlnév-részlet alapján kapcsol be: a felülvizsgált útvonalak pontos listáját használjuk.

Új fájl vagy átnevezés esetén ugyanabban a PR-ben felül kell vizsgálni és rögzíteni a tesztbesorolást is. Az elkülönített felületi fájl megkapja az összes érintett csoportját; a közös backend-, adat- vagy konfigurációs fájl kifejezetten teljes ellenőrzést tarthat meg. A fájlkiterjesztés önmagában nem alap a tesztek kihagyására.

A statikus készletellenőrzés az aktív felületi és tesztfájlok között jelzi a hiányzó besorolást. A workflow tesztjeinek ellenőrzése külön figyel arra, hogy egy hiányzó bejegyzést ne lehessen a „teljes tesztelés mindent tartalmaz” tartalékszabállyal elfedni. A végrehajtható CI-szabályok változtatása — beleértve ezt az átszervezést — teljes tesztfutást igényel; az `AGENTS.md` szövege nem ilyen szabály. A kifejezetten kért kézi teljes futás vagy a megbízhatatlan változtatási metaadat továbbra is teljes ellenőrzést választ.

A besorolt felületi változtatások statikus ellenőrzéseket és az összes érintett böngészős esetet kapják. Az `app.js` önálló módosítása sem indít API-buildet, MySQL-szolgáltatást vagy integrációs tesztet. Ugyanez vonatkozik a besorolt, közös böngészős modulokra: a modellre, piszkozatkezelésre, illesztésre, fiók-/attribútumkezelésre, telefonszám-, név- és elérhetőség-segédekre, valamint a generált böngészős JavaScript-adatmodulokra.

A `dist/api.js` a böngészőben futó API-kliensadapter: HTTP-kéréseket és válaszokat kezel. A C# API-szerver nem olvassa ezt a fájlt vagy a fenti böngészős modulokat. A szerver közös kódjának, adatszerződéseinek vagy általa használt kanonikus adatainak változtatása továbbra is elindítja a megfelelő valódi API-/adattárolási integrációkat, illetve a teljes tesztkészletet. A fent felsorolt, kizárólag emailes backendfájlok a külön unitbesorolást használják.

A statikus kanonikusadat-, generátor- és paritásellenőrzések minden érintett felületi futásban megmaradnak. Ha például egy attribútum-normalizálás módosítja az előállítandó tesztadatokat, az `export-demo-data.mjs --check` hibát jelez a kanonikus backend JSON újragenerálásáig. A JSON módosítása már teljes ellenőrzést választ. A szerver által használt JSON/GZ, a generátorok és a Hosting indítási konfigurációi szintén teljes tesztelést tartanak meg.

## A változtatási lista megbízhatósága

A `scripts/ci/change-scope.mjs` a ténylegesen tesztelt commitból és hiteles GitHub-metaadatokból állapítja meg a különbséget. PR-nél a merge-checkout szülőit, pushnál az esemény korábbi commitját használja. Több commit egyszerre történő pusholása is teljes egészében szerepel a különbségben. Átnevezésnél a régi és az új fájlnév is számít, törlésnél a törölt útvonal is.

Részleges teszteléshez a kiinduló commitnak sikeres, megbízható CI-eredménnyel kell rendelkeznie. Hiányzó vagy hibás metaadat, sikertelen / még futó kiinduló CI, átírt előzmény, fork, API-hiba vagy csonkolhatóan nagy fájllista teljes ellenőrzést eredményez. A GitHub compare API 300 fájlos korlátjánál is teljes tesztelésre váltunk. A tervezés hibája nem lehet zöld CI-eredmény.

A kiválasztott mód, csoportok és az indoklás az Actions futás **CI test plan** összesítőjében, illetve a **Plan CI validation** naplójában látható.

## Párhuzamosítás

A statikus ellenőrzések és a Docker/proxy csomagolás külön feladatok. A demo és szimulált API böngészőtesztjei négy párhuzamos csoportot alkotnak:

- `map`: a valódi MapLibre térkép, mozgatás, zoom, címkék és kiválasztás;
- `locations`: helyszín-, utca-, városrész- és attribútuműrlapok;
- `workspace`: profilok, döntések, párosítások, visszajelzések és üzenetek;
- `onboarding`: landing, publikus adatlapok, piszkozatok, értesítések és tab-visszatérés.

A teljes térképes teszt így a többi helyszínes teszttel párhuzamosan fut. A valódi felület–API integráció külön, az `onboarding-integration` feladatban marad: a meglévő API-/adatmegőrzési ellenőrzések után a `tests/hosted-browser.test.mjs` valódi regisztrációt, bejelentkezést, mentést, aktiválást és újratöltés utáni adatmegőrzést ellenőriz, majd a `tests/feedback-scenario-browser.test.mjs` a valódi visszajelzési folyamatot járja végig. Ehhez külön ideiglenes MySQL 8.4-adatbázis tartozik. Ezt a feladatot a kapcsolódó backend-/adatszerződés-változás, a teljes és a megfelelő kézi futtatás választja ki; az `app.js` önálló változása nem.

Ezek a böngészős esetek a nagy `build-and-test` feladatból kerültek át, és továbbra is pontosan egyszer futnak. A séma-, hitelesítési, kredit-, versenyhelyzet-, illesztési és tesztadat-életciklus-ellenőrzések megmaradnak a backend integrációs csoportjaiban. Az opcionális API-importáló saját ideiglenes adatbázist kap; a tényleges hitelesítési várakozásait nem rövidítjük.

Az átszervezés meglévő eseteket helyez át, ismételt tesztfutásokat nem ad hozzá. A futásidő megőrzését vagy javulását tényleges, befejezett Actions-futásokon kell ellenőrizni: a teljes CI idejét és az áthelyezett csoportok idejét is össze kell vetni a korábbi teljes futással. A statikus terv és a helyi tesztek sikere önmagában nem igazol rövidebb teljes CI-időt.

Az utcaindex külön teljesítménymérése az index, a hozzá tartozó build/generátor, adatforrás és mérőprogram változtatásainál fut. Egy másik backend-funkció vagy egy adatbázisteszt módosítása önmagában nem indítja el ezt a katalógusbetöltési mérést.

## A .NET unit- és adatbázisos tesztréteg

A `build-and-test` feladatnak két módja van. `unit` módban a MySQL-szolgáltatás képe üres, ezért a GitHub nem indít adatbáziskonténert; ez a [feltételes szolgáltatások dokumentált működése](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idservicesservice_idimage). Nincs Node-/emailrögzítő-/API-indítás vagy integrációs lépés; a backend egyszer lefordul, majd csak a `Layer!=Database` szűrő fut, tényleges MySQL-kapcsolati és hitelesítési környezeti változók nélkül. A megjelenő feladat neve **Backend unit tests (no MySQL)**.

`integration` módban ugyanaz a már lefordított tesztassembly két, egymást kiegészítő szűrővel fut: először a `Layer!=Database`, utána a `Layer=Database` az ideiglenes adatbázis beállításaival. A meglévő valódi API-, séma- és életciklus-ellenőrzések is megmaradnak. Ez ugyanaz a CI-feladat: teljes futásnál nem hoz létre új futtatógépet vagy szolgáltatást, nem fordítja újra az assemblyt, és nem futtatja duplán a unitréteget.

A valódi adatbázist használó `[Fact]` metódusok kötelező jelölése `[Trait("Layer", "Database")]`. Jelenleg hét ilyen eset van: egy-egy a `LocationRelationshipConcurrencyTests`, `CloudSqlProxyAuthenticationTests`, `MatchingGeographyTests`, `PropertyPhotosTests`, `PropertyPhotoTermsTests`, `PropertyDuplicateDatabaseTests` és `TestEmailScenariosTests` osztályban. A `MatchingGeographyTests` öt tiszta számítási esete a unitrétegben marad. Új adatbázisos esetnél a jelölést és az ellenőrzött készletet együtt kell frissíteni.

A TRX-eredmények ellenőrzése mindkét módban megköveteli a unitréteg nem üres, kihagyások nélküli sikerét. Unit módban adatbázisos TRX sem keletkezhet. Integrációs módban mind a hat adatbázisos esetnek sikerülnie kell, kihagyás és a unitréteggel való átfedés nélkül. A meglévő esetek így továbbra is egyszer futnak. A teljes CI futásidejére vonatkozó következtetést ennél a szétválasztásnál is a befejezett Actions-mérés alapján kell levonni.

## A Node-os felülettesztek futásideje

A `tests/frontend.test.mjs` saját DOM-utánzattal ellenőrzi az alkalmazás felületi folyamatait. Az összesített HTML-t a két gyökérelem (`app`, `modal-root`) aktuális szövege alapján gyorsítótárazza. Így az elem- és szülőkeresések nem állítják elő újra ugyanazt a nagy HTML-szöveget. A cache a gyökér tartalmának változásakor frissül, beleértve a beágyazott `innerHTML` és az `insertAdjacentHTML` közvetlen írásait is. A mezőértékek, kijelölések, láthatóság és eseménykezelők továbbra is az élő tesztelemekből származnak.

A 2026. december 3-i, Node 24.19.0-val végzett helyi mérésben ugyanaz a kert/légkondi teszt 13,34 másodpercről 0,713 másodpercre gyorsult. A teljes csomag 230 tesztje 19,5 másodperc alatt, kihagyás nélkül sikerült. Az eredeti 229 eset és meglévő segédfüggvényeik változatlanok; az új regresszió a gyorsítótár érvénytelenítését ellenőrzi gyökércsere, beágyazott módosítás és modáltörlés után.

A normál futtatási parancs továbbra is `node tests/frontend.test.mjs`. A gyorsítás a tesztsegédkódot érinti; az alkalmazás működését, a tesztkiválasztás szabályait és a CI időkorlátjait nem változtatja meg.

## Merge és eredmény-újrafelhasználás

A `main` új commitja saját CI-futást kap. Azonos **teljes Git-fa** esetén legfeljebb 24 órás sikeres tesztfutás eredménye újrafelhasználható. A munkafolyamat ellenőrzi a tárolót, workflow-t, a teszttervező kódot, a tényleges checkoutot, a legutóbbi futási kísérletet és az összes szükséges feladat sikerét.

A v3 bizonylat kifejezetten megőrzi, hogy teljes vagy kiválasztott tesztelés történt, felsorolja az elvégzett csoportokat és a backend módját is. Unitfutás nem igazolhat adatbázisos integrációt, kiválasztott futás nem igazolhat teljes tesztelést. Csak az új változtatási tervhez megfelelő lefedettségű eredmény használható fel; egy részleges forrásnak ugyanazokat a csoportokat és backendmódot kell igazolnia. Teljes integrációs eredmény a unitréteget is lefedi. Az üres, csak útmutatófájlos lefedettség nem igazol alkalmazásteszteket. Régi v2 bizonylat helyett friss ellenőrzés készül. Újrafelhasznált futás nem készít új bizonylatot, így az érvényességi idő nem hosszabbítható láncolással.

Ha nincs megfelelő bizonyíték, a frissen meghatározott szükséges csoportok futnak le. Ha maga a változtatási kör nem állapítható meg biztonságosan, teljes tesztelés történik.

A **CI validation** és **Guided forms and discovery controls** kapuk mindig lefutnak. A kiválasztott csoport hibája, megszakítása vagy váratlan kihagyása sikertelen CI-t eredményez.

## Kézi indítás és telepítés

Az **Actions → Build and integration tests → Run workflow** oldalon a **Run every test group regardless of changed paths** jelölőnégyzettel bármikor kikényszeríthető a teljes tesztkészlet. Enélkül egy feature-ág a sikeresen tesztelt aktuális `main`-hez képest választ csoportokat. A `main` kézi futtatása megbízható push-előzmény hiányában teljes ellenőrzést végez.

1. A PR-nél várd meg a kiválasztott ellenőrzések sikerét.
2. Merge után várd meg az új `main` CI-jét; egyező tartalom és megfelelő bizonylat esetén ez rövid ellenőrzés.
3. Indíts **Deploy Google Cloud test** futást a `main` ágon.

A telepítés továbbra is a kiválasztott commit sikeres, megbízható `ci.yml` push-/kézi eredménye után kér Google-hitelesítést. A PR zöld eredménye vagy egy külső bizonylat önmagában nem jogosít telepítésre.

A checkout továbbra is kihagyja a kutatási archívumot, és megőrzi a szükséges kanonikus adatokat. A NuGet, Playwright és Docker függőségi cache-ek nem alkalmazás-buildet vagy privát naplót tárolnak. A GitHub ágak közötti cache-korlátai miatt az első futás nem feltétlenül talál cache-t. Új cloud-erőforrásra vagy API-kulcsra nincs szükség.
