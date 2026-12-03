# Változásfüggő CI és MySQL 8.4

A támogatott adatbázis minden futó környezetben **MySQL 8.4**: a Docker Compose, a devcontainer, a Google Cloud SQL és a CI is ezt használja. A .NET és a Pomelo csomagverziói ettől függetlenek. A meglévő helyi adatbázis biztonságos frissítését a [fejlesztői útmutató](DEVELOPMENT.md) írja le; a változtatás nem töröl Docker-kötetet vagy adatbázist.

## Melyik változtatás mit tesztel?

A **Build and integration tests** minden PR-frissítéskor és a `main` / `codex/google-cloud-test` push-eseményeinél elindul. A teljes workflow helyett a benne lévő tesztcsoportokat választjuk ki. Így a kötelező összesített ellenőrzés mindig megjelenik, a szándékosan kihagyott csoport pedig megkülönböztethető a hibás vagy megszakított teszttől.

A pontos, verziókezelt függőségi szabályok a `scripts/ci/select-tests.mjs` fájlban vannak. Példák:

| Változtatás | Ellenőrzés |
| --- | --- |
| Dokumentáció | Statikus és szerződésellenőrzések; nincs böngésző vagy MySQL |
| Térkép stílusa | Statikus ellenőrzések és az érintett térképes / onboarding böngészőcsoportok |
| `location-map.js` | Statikus ellenőrzések és mind a négy böngészőcsoport: a modul a demo térbeli illesztésében is szerepel |
| Általános stíluslap | Statikus ellenőrzések és a négy böngészőcsoport; nincs adatbázis-migrációs futás |
| Közös alkalmazásvezérlő | Böngészőcsoportok és a valódi API-val futó, kapcsolódó integrációk |
| Ismert böngészős vagy .NET-teszt módosítása | Az adott tesztet futtató csoport és a használt tesztsegédek összes fogyasztója |
| Backend, közös adat-/API-szerződés, generátor, konfiguráció, CI vagy ismeretlen új fájl | Teljes tesztkészlet MySQL 8.4-en |

Vegyes változtatásnál a szükséges csoportok uniója fut. Egy korábban nem besorolt fájl teljes ellenőrzést kér, ezért új függőséget nem lehet véletlenül teszt nélkül bevezetni. A meglévő tesztesetek megmaradnak.

Az egyszerűbb felületi változtatásoknál nem indul feleslegesen Docker API-build, MySQL-szolgáltatás, sémafrissítés vagy a hitelesítési korlátokra váró opcionális adatimportáló. A közös alkalmazáskód módosítása szélesebb tesztelést indokol, mint egy különálló stíluslapé.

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

A teljes térképes teszt így a többi helyszínes teszttel párhuzamosan fut. A valódi frontend–API kapcsolatot ellenőrző hosted tesztek és minden séma-, hitelesítési, kredit-, versenyhelyzet- és adatmegőrzési ellenőrzés továbbra is szerepel a MySQL 8.4-es integrációban. Az opcionális API-importáló saját ideiglenes adatbázist kap; a tényleges hitelesítési várakozásait nem rövidítjük.

Az utcaindex külön teljesítménymérése az index, a hozzá tartozó build/generátor, adatforrás és mérőprogram változtatásainál fut. Egy másik backend-funkció vagy egy adatbázisteszt módosítása önmagában nem indítja el ezt a katalógusbetöltési mérést.

## A Node-os felülettesztek futásideje

A `tests/frontend.test.mjs` saját DOM-utánzattal ellenőrzi az alkalmazás felületi folyamatait. Az összesített HTML-t a két gyökérelem (`app`, `modal-root`) aktuális szövege alapján gyorsítótárazza. Így az elem- és szülőkeresések nem állítják elő újra ugyanazt a nagy HTML-szöveget. A cache a gyökér tartalmának változásakor frissül, beleértve a beágyazott `innerHTML` és az `insertAdjacentHTML` közvetlen írásait is. A mezőértékek, kijelölések, láthatóság és eseménykezelők továbbra is az élő tesztelemekből származnak.

A 2026. december 3-i, Node 24.19.0-val végzett helyi mérésben ugyanaz a kert/légkondi teszt 13,34 másodpercről 0,713 másodpercre gyorsult. A teljes csomag 230 tesztje 19,5 másodperc alatt, kihagyás nélkül sikerült. Az eredeti 229 eset és meglévő segédfüggvényeik változatlanok; az új regresszió a gyorsítótár érvénytelenítését ellenőrzi gyökércsere, beágyazott módosítás és modáltörlés után.

A normál futtatási parancs továbbra is `node tests/frontend.test.mjs`. A gyorsítás a tesztsegédkódot érinti; az alkalmazás működését, a tesztkiválasztás szabályait és a CI időkorlátjait nem változtatja meg.

## Merge és eredmény-újrafelhasználás

A `main` új commitja saját CI-futást kap. Azonos **teljes Git-fa** esetén legfeljebb 24 órás sikeres tesztfutás eredménye újrafelhasználható. A munkafolyamat ellenőrzi a tárolót, workflow-t, a teszttervező kódot, a tényleges checkoutot, a legutóbbi futási kísérletet és az összes szükséges feladat sikerét.

A bizonylat kifejezetten megőrzi, hogy teljes vagy kiválasztott tesztelés történt, és felsorolja az elvégzett csoportokat. Kiválasztott futás nem igazolhat teljes tesztelést. Csak az új változtatási tervhez megfelelő lefedettségű eredmény használható fel; egy részleges forrásnak ugyanazokat a csoportokat kell igazolnia. Újrafelhasznált futás nem készít új bizonylatot, így az érvényességi idő nem hosszabbítható láncolással.

Ha nincs megfelelő bizonyíték, a frissen meghatározott szükséges csoportok futnak le. Ha maga a változtatási kör nem állapítható meg biztonságosan, teljes tesztelés történik.

A **CI validation** és **Guided forms and discovery controls** kapuk mindig lefutnak. A kiválasztott csoport hibája, megszakítása vagy váratlan kihagyása sikertelen CI-t eredményez.

## Kézi indítás és telepítés

Az **Actions → Build and integration tests → Run workflow** oldalon a **Run every test group regardless of changed paths** jelölőnégyzettel bármikor kikényszeríthető a teljes tesztkészlet. Enélkül egy feature-ág a sikeresen tesztelt aktuális `main`-hez képest választ csoportokat. A `main` kézi futtatása megbízható push-előzmény hiányában teljes ellenőrzést végez.

1. A PR-nél várd meg a kiválasztott ellenőrzések sikerét.
2. Merge után várd meg az új `main` CI-jét; egyező tartalom és megfelelő bizonylat esetén ez rövid ellenőrzés.
3. Indíts **Deploy Google Cloud test** futást a `main` ágon.

A telepítés továbbra is a kiválasztott commit sikeres, megbízható `ci.yml` push-/kézi eredménye után kér Google-hitelesítést. A PR zöld eredménye vagy egy külső bizonylat önmagában nem jogosít telepítésre.

A checkout továbbra is kihagyja a kutatási archívumot, és megőrzi a szükséges kanonikus adatokat. A NuGet, Playwright és Docker függőségi cache-ek nem alkalmazás-buildet vagy privát naplót tárolnak. A GitHub ágak közötti cache-korlátai miatt az első futás nem feltétlenül talál cache-t. Új cloud-erőforrásra vagy API-kulcsra nincs szükség.
