# Cloud Run indulási diagnosztika merge nélkül

Ez az átmeneti diagnosztika a meglévő **TESZT** szolgáltatásra vonatkozik: `ingatlan-513620` projekt, `europe-west1` régió, `otthonra-api-dev` szolgáltatás. Nem hoz létre új Cloud SQL-t, szolgáltatásfiókot, domaint vagy kulcsot. A diagnosztikai változtatásokat nem kell a `main` ágba mergelni.

A diagnosztikai backend `OTTHONRA_STARTUP_DIAGNOSTICS=true` mellett egyetlen JSON-sorban naplózza az indulási fázisok kezdetét/végét, az eltelt és CPU-időt, valamint a memória állapotát. Nem írja ki a konfigurációt, jelszót, kapcsolati karakterláncot, hirdetési adatokat vagy a kivételek szabad szöveges üzenetét. A diagnosztika nélkül a szokásos alkalmazásviselkedés marad érvényes.

## A diagnosztikai verzió telepítése

Az erre előkészített kód a GitHubon külön ágon marad. A meglévő OIDC-engedélyezés a `main` és a `codex/google-cloud-test` ágra korlátozott; a vizsgálat miatt nem kell ezt bővíteni. Az előkészített, CI-vel ellenőrzött diagnosztikai commit a `codex/google-cloud-test` ágról telepíthető a meglévő **Deploy Google Cloud test** folyamattal. A futtatás előtt ennek a pontos commitnak a **Build and integration tests** ellenőrzése legyen zöld. A `main` változatlan marad.

Egy új diagnosztikai revízió telepítése a meglévő TEST-szabály szerint egyszer visszaállíthatja a tesztadatokat. A lent végrehajtott ismételt hidegindítás viszont **ugyanazt a revíziót** használja, nem új deploy: a tartós revíziójelölő miatt nem tölti újra a tesztadatokat. Az éles környezetet ez az eljárás nem érinti.

## Cloud Shell: rövid előkészítés

A meglévő Cloud Shell-tárolóban töltsd le az előkészített ág legfrissebb változatát. A következő parancs nem ír át helyi ágat vagy helyi módosítást; ütközés esetén megáll. A `.local` könyvtárban levő korábbi mérés és konfiguráció megmarad:

```sh
cd ~/ingatlan-cloud-test && git fetch origin codex/google-cloud-test && git switch --detach FETCH_HEAD
```

Ellenőrizd, hogy a `.local/gcp/dev-config.json` a korábban előkészített tesztprojekt konfigurációja. Nem kell API-kulcsot bemásolni vagy JSON-t szerkeszteni.

Az opcionális, csak olvasó ellenőrzés:

```sh
node scripts/gcp/cold-start-dev.mjs --inspect
```

Ez nem küld API-kérést, nem melegíti fel a backendet és nem módosít felhőbeállítást. Csak az elvárt tulajdonosi címkékkel, bekapcsolt diagnosztikával, automatikus skálázással, nulla minimum példánnyal és egyetlen, 100%-os, kész legújabb célrevízióval engedi a vizsgálatot.

Az ellenőrzés a `.local/gcp/cold-start/inspection.json` fájlba is elmenti a jelenlegi, szűkített vezérlési állapotot: szolgáltatás/revízió, szolgáltatás- és revíziószintű minimum/maximum, skálázási mód, generáció, feldolgozott generáció és a Ready állapot. Környezeti változót, titkot, szabad szöveges hibát nem ment. A korábbi `report.json` és `snapshot.json` változatlan marad.

```sh
cloudshell download ~/ingatlan-cloud-test/.local/gcp/cold-start/inspection.json
```

## A hidegindítási mérés

Előtte zárd be az Otthonra böngészőfüleit, és a mérés alatt ne fusson másik deploy vagy felhasználói teszt. Más felhasználó, monitorozó vagy ütemezett API-kérés előre felmelegítheti a példányt; a script ezeket nem kapcsolja ki. A TESZT API rövid időre elérhetetlenné válik.

```sh
node scripts/gcp/cold-start-dev.mjs --run
```

A script:

1. Ellenőrzi a rögzített tesztcélt és egy rövid, időben korlátozott naplólekérés elérhetőségét, majd elmenti a skálázás/revízió/forgalmi címkék szűkített pillanatképét. Környezeti változókat és titkokat nem ment. Ha a naplóolvasás nem működik, még a szolgáltatás leállítása előtt megáll.
2. A Cloud Run Admin API részmezős PATCH kérésével kizárólag a `scaling.scalingMode` és `scaling.manualInstanceCount` mezőt módosítja: kézi skálázással 0 példányra állítja a szolgáltatást, majd tíz másodperc nyugalmi időt hagy. Ez a várakozás önmagában nem igazol hidegindítást. A nullázás utáni szűkített állapotot külön elmenti, hogy a közben megváltozó korlátok is láthatók legyenek.
3. Az automatikus mód visszaállításának ugyanabban a PATCH kérésében az **eredetileg rögzített szolgáltatási minimumot és maximumot** is kifejezetten visszaírja. Ehhez a maszk négy mezőt tartalmaz: `scaling.scalingMode`, `scaling.manualInstanceCount`, `scaling.minInstanceCount`, `scaling.maxInstanceCount`. Nem feltételezi, hogy a kihagyott mezők egy módváltás során változatlanok maradnak. Ha az automatikus mód után kizárólag a szolgáltatási korlátok térnek el, miközben a revízió, forgalmi útvonalak és revíziós korlátok változatlanok, legfeljebb egyszer megismétli a korlátok helyreállítását külön, csak a minimum/maximum mezőt tartalmazó PATCH-csel. Utána véges, kizárólag metaadatot olvasó ellenőrzéssel megvárja az aktuális generáció kész állapotát (`observedGeneration == generation`, `Ready=True`). Minden eredeti invariáns továbbra is kötelező: sikertelen helyreállítás esetén nem küldi el a mért HTTP-kérést. Nem töröl Firebase-címkét, nem módosít adatbázist és nem hoz létre új revíziót.
4. Egyetlen, egyedi mérési azonosítóval ellátott, olvasó `GET /api/health` kérést küld a közvetlen Cloud Run szolgáltatási címre, legfeljebb 55 másodperces időkerettel. A jelentés `request.httpResponse` mezőjében megőrzi a nyilvános válasz állapotát, méretét, néhány kiválasztott fejlécét és az első legfeljebb 2 KiB szövegét, a hibaválasznál is. A teljes olvasás legfeljebb 64 KiB; a készenlét ellenőrzése ebből a teljes, korlátozott JSON-ból történik. Nem küld hitelesítést, nem próbál bejelentkezni, és nem ismétli meg a mért kérést.
5. Legfeljebb kb. 30 másodpercnyi további várakozással megkeresi a kérés naplóját, az ahhoz tartozó példányt és az indulási jelölőket. Az automatikus skálázás visszaállítása előtt külön időbélyeget ment: így az is igazolható, ha a friss példány már a visszaállítás közben elindul, a mért GET előtt. A Google Cloud naplólekérdezések saját, véges időkorlátja ehhez hozzáadódhat.
6. A normál automatikus skálázást a hibakezelési ágban is visszaállítja, és elkészíti a jelentést.

A naplólekérdezések mindig a mért kéréshez tartozó, rögzített kezdő/záró időpontot használják, nem az aktuális időhöz képest számított frissességet. Ez azért is szükséges, mert a Google CLI `--freshness` beállítása `--order=asc` mellett nem érvényesül ([hivatalos referencia](https://docs.cloud.google.com/sdk/gcloud/reference/logging/read)). A példány naplóiból csak az indulási jelölőket, rendszereseményeket és a SQL proxy eseményeit kérjük le. A Google parancshibáinál az időkorlát, kimenetméret, jogosultság, bejelentkezés, formátum, hálózat, kvóta vagy hiányzó erőforrás kategóriája és a számszerű kilépési kód jelenik meg; nyers hibaüzenet nem kerül a jelentésbe.

A skálázási PATCH a Cloud Shellben már bejelentkezett Google-fiók rövid életű hozzáférési tokenjét használja, kizárólag memóriában. Nem írja fájlba, nem jeleníti meg, nem hoz létre kulcsot vagy új jogosultságot. A tokenkérést, a PATCH választ és a kizárólag ugyanahhoz a projekthez/régióhoz tartozó művelet ellenőrzését közös, legfeljebb 60 másodperces keret korlátozza. Átirányítást nem követ. A részmezős módosítás a [Cloud Run manual scaling útmutatót](https://docs.cloud.google.com/run/docs/configuring/services/manual-scaling) és a [v2 PATCH referencia](https://docs.cloud.google.com/run/docs/reference/rest/v2/projects.locations.services/patch) szerinti updateMask működést követi. A teljes szolgáltatást újraíró CLI-skálázási frissítés nem része a normál mérésnek.

A visszaállítás mindig a módváltás előtt rögzített, változtathatatlan példányszámhatárokat használja, a hibakezelési ágban is. Az effektív minimum 0; hiányzó, nulla, negatív vagy nem értelmezhető szolgáltatási maximum esetén még a nullázás előtt megáll, ahelyett hogy kitalálna egy alapértelmezést. A `template`, revíziós korlátok, `traffic` és `launchStage` soha nem részei a PATCH maszknak. Az új riport a mérőszkript verzióját, skálázási transzportját és forrásfájl-hashét is rögzíti; az utólagos gyűjtés ezeket megőrzi.

### A friss példány és a HTTP-várakozás külön mérése

A Cloud Run már az automatikus mód visszaállítása közben elindíthatja a példányt. Ilyenkor a teszt valódi új indulást mér, de a később elküldött HTTP-kérés csak az indulás hátralévő részére vár. A jelentés ezt külön kezeli:

- A `coldConfirmed` az eredeti, szűkebb bizonyíték: az új példány indulása a mért kérés kezdetéhez is illeszkedik.
- A `forcedFreshStartupConfirmed` az előre rögzített visszaállítási időablakban elindult, a mért kérést kiszolgáló új példányt igazolja. Ehhez ugyanahhoz a példányhoz és revízióhoz tartozó újindulási esemény, teljes alkalmazásindulás és sikeres API startup probe szükséges.
- Az `evidence.startupProof.totalStartupMs` az új példány rendszereseménye és az API startup probe kész állapota közötti teljes idő. A `request.clientElapsedMs` a kliens saját várakozása; a kettő nem feltétlenül azonos.

A Cloud Logging kéréslatenciája önmagában nem helyettesíti a kliens által mért időt: a mostani kézi mintában 55 ms szerepelt mellette, miközben a kliens 4,7 másodpercet várt. A friss indulás időablakát ezért a mentett kliensmérés befejezése határolja. A visszaállítás kezdete legfeljebb 300 másodperccel előzheti meg a kérést, és utólagos gyűjtéskor csak a kezdőidőpontot ténylegesen mentő, ismert szkriptverzió adata fogadható el. A script nem küld előmelegítő vagy ismételt kérést a sikeres minősítés érdekében. Régebbi jelentéshez nem talál ki utólag visszaállítási kezdőidőt; a naplóban megfigyelt teljes indulási idő ettől még feltüntethető.

## Ha a mérés utáni naplólekérdezés hibázott

### Gyors HTTP 500 indulási napló nélkül: csak olvasó kliensellenőrzés

Ha a skálázás és a korlátok rendben helyreálltak, de a mérési kérés néhány tíz milliszekundum alatt hibázik és nincs hozzá alkalmazásnapló, először ugyanabból a Cloud Shellből hasonlítsd össze a két HTTP-klienst. Ez nem hidegindítási mérés: nem vált skálázási módot, nem deployol, és nem kér Google Cloud-hitelesítést. Egyszer-egyszer meghívja a rögzített teszt API nyilvános `/api/health` végpontját a Node beépített `fetch` kliensével és a `curl` paranccsal. A szokásos hálózati/proxybeállításokat használja, TLS-ellenőrzést és hálózati védelmet nem kapcsol ki.

```sh
cd ~/ingatlan-cloud-test && git fetch origin codex/google-cloud-test && git switch --detach FETCH_HEAD && node scripts/gcp/http-check-dev.mjs
```

Az eredmény tartalmazza a HTTP-állapotot, az eltelt időt, néhány kiválasztott válaszfejlécet és a nyilvános health-válasz első legfeljebb 2 KiB-ját. Proxykörnyezeti változókból kizárólag a beállítás jelenlétét jelzi; értéket, címet vagy hitelesítési adatot nem ment. Nyers parancshibát és teljes környezetet nem ír ki. Mindkét kliens külön, véges időkorlátot kap; ha az egyik hibázik, a másik ellenőrzése még lefut. A kimenet a szkript helyéhez képest rögzített `.local/gcp/cold-start/http-check.json`, így nem írja felül a hidegindítási mérést és nem függ a terminál aktuális mappájától.

```sh
cloudshell download ~/ingatlan-cloud-test/.local/gcp/cold-start/http-check.json
```

Eltérő kliensválasz esetén először a kliens hálózati útját kell tisztázni. Ha mindkettő már kész API-t ér el, ez csak a normál elérhetőséget igazolja: a korábbi hidegindítás ideje vagy az eredeti gyors HTTP 500 oka ebből önmagában nem állapítható meg.

### A már megtörtént API-indítások fázisideje

Ha a diagnosztikai backend már fut, a korábbi indulási jelölők újabb leállítás nélkül is lekérhetők. Az alábbi, csak olvasó parancs a 2026. november 28-án telepített diagnosztikai revízióra vonatkozik; későbbi telepítésnél a revíziót és az időhatárt az aktuális diagnosztikai telepítéshez kell igazítani. A saját könyvtárba mentett fájl a Cloud Shellből tableten is letölthető:

```sh
gcloud logging read 'resource.labels.service_name="otthonra-api-dev" AND resource.labels.revision_name="otthonra-api-dev-dev-20261128214555-28549" AND timestamp>="2026-11-28T21:45:00Z" AND (jsonPayload.diagnostic="otthonra-startup-v1" OR textPayload:"otthonra-startup-v1" OR log_id("run.googleapis.com/varlog/system"))' --project=ingatlan-513620 --limit=2000 --order=desc --format=json > ~/otthonra-api-indulasok-20261129.json && cloudshell download ~/otthonra-api-indulasok-20261129.json
```

A JSON-ot példányazonosító és diagnosztikai `runId` szerint kell csoportosítani. Csak teljes kezdő/végjelölővel rendelkező fázist értékeljünk; a legutóbbi 2000 sorra korlátozás régebbi indítást félbevághat. A telepítéskori első feltöltést külön kell kezelni az azonos revízió későbbi hidegindításaitól. Ez a lekérés nem változtat skálázást, nem melegíti fel az API-t és nem igényel új deployt vagy merge-et. A hiányzó jelölőkből nem következtetünk indulási időre.

### A korábbi mérési naplók folytatása

Nem kell új deploy, és nem kell újra leállítani az API-t. Ha a HTTP-mérés már megtörtént, annak ideje és egyedi azonosítója a mentett jelentésben megmarad. A frissített helyi script ezekhez a korábbi naplókhoz tér vissza, akkor is, ha közben hosszabb idő telt el:

```sh
cd ~/ingatlan-cloud-test && git fetch origin codex/google-cloud-test && git switch --detach FETCH_HEAD
```

```sh
cd ~/ingatlan-cloud-test && node scripts/gcp/cold-start-dev.mjs --collect
```

A `--collect` kizárólag Cloud Logging olvasást végez: nem indít új HTTP-mérést, nem módosítja a skálázást, nem deployol és nem állítja vissza a tesztadatokat. A mérés eredeti készenléti HTTP-eredményét, időtartamát és visszaállítási állapotát megtartja; utóbbit nem ellenőrzi újra a jelenlegi szolgáltatáson. Ha az eredeti mérés már rögzítette a nyilvános HTTP-választ vagy a visszaállítás kezdőidőpontját, annak ellenőrzött, korlátozott adatait is megőrzi; régi riporthoz nem talál ki utólag ilyen adatot. A korábbi hibákból csak a kategória marad meg. Hibás vagy hiányos mentett cél/azonosító/időintervallum esetén naplólekérés előtt megáll. Hiányos napló továbbra sem számít igazolt hidegindításnak.

### HTTP 500 vagy eltérő példányszám-korlát a jelentésben

Egy gyors HTTP 500 önmagában nem API-indulási idő. Ha a mért kérés nem található meg a naplóban, nincs hozzárendelhető példányazonosító sem: az üres indulási listák ilyenkor nem bizonyítják, hogy egyáltalán nem indult példány. A `completed=true` kizárólag a naplógyűjtés befejezését jelöli, nem a HTTP-mérés sikerét; ehhez a `request.ready`, az egyik indulási bizonyíték és az összes visszaállítási ellenőrzés is szükséges.

Ha bármelyik visszaállítási invariáns hamis — például `maxInstancesUnchanged=false` —, először a fenti `--inspect` paranccsal készíts aktuális, csak olvasó állapotképet. A diagnosztikai telepítő jelenleg szolgáltatás- és revíziószinten is 2 maximális példányt állít be. Eltérő riportból konkrét előtte/utána értékek nélkül nem következtetünk az eltérés okára, és nem írunk át automatikusan korlátot vagy revíziót. A `--inspect` nem javítja át a konfigurációt és nem írja felül a korábbi mérést. Új `--run` előtt tisztázni kell az eltérést.

A frissített mérés elmenti a szűkített előtte/utána állapotot is; az utólagos gyűjtés megtartja az érvényes, engedélyezett technikai mezőket. Korábbi, ilyen mezők nélküli riporthoz nem találunk ki hiányzó értékeket. A szolgáltatás generációjának és Ready állapotának ellenőrzése a [Cloud Run v1 referencia](https://docs.cloud.google.com/run/docs/reference/rest/v1/namespaces.services) szerint történik; a kész régi revízió neve önmagában nem jelzi egy későbbi szolgáltatásmódosítás befejeződését.

Ha az aktuális állapotkép a korábbi mérés után szolgáltatásszinten 10-et, revíziószinten 2-t mutat, miközben a kívánt tesztbeállítás 2/2, a szolgáltatási korlát új revízió nélkül visszaállítható:

```sh
gcloud run services update otthonra-api-dev --project=ingatlan-513620 --region=europe-west1 --min=0 --max=2
```

A `--max` szolgáltatásszintű beállítás; itt nem a revíziót módosító `--max-instances` zászlót használjuk ([CLI referencia](https://docs.cloud.google.com/sdk/gcloud/reference/run/services/update)). Ez önmagában nem deploy és nem állítja vissza a tesztadatokat. A 10-es szolgáltatási és 2-es revíziós maximum együtt a forgalmat kapó revíziónál továbbra is legfeljebb 2-t jelent; a kisebb korlát érvényesül ([Google magyarázat](https://docs.cloud.google.com/run/docs/configuring/max-instances)). Az állapotkép nem bizonyítja, hogy mi állította át a szolgáltatási korlátot, vagy hogy ez okozta a korábbi gyors HTTP 500-at.

Az ismert beállítás helyreállítása és a frissített script letöltése után lehet új `--run` mérést indítani. A script megőrzi az induláskor olvasott korlátokat, és azok eltérése továbbra is leállítja a mérést. Új API-deploy és `main` merge ehhez sem kell.

```sh
cloudshell download ~/ingatlan-cloud-test/.local/gcp/cold-start/report.json
```

Ha maga a naplóhozzáférés hibázik, ez az egyetlen, csak olvasó parancs siker esetén kizárólag egy időpontot, hiba esetén a Google CLI hibaüzenetét mutatja (nem ír ki alkalmazásnapló-tartalmat):

```sh
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="otthonra-api-dev"' --project=ingatlan-513620 --freshness=30m --limit=1 --order=desc --format='value(timestamp)'
```

**IGAZOLT HIDEGINDÍTÁS** csak akkor jelenik meg, ha a mért HTTP-kérés, az új példány `AUTOSCALING` rendszereseménye és ugyanazon folyamat indulási jelölői összekapcsolhatók. A már korábban kész példány, egy másik revízió, pusztán az új beállítás vagy hiányzó/későn érkező napló nem számít sikeres bizonyítéknak. A kis időbélyeg-eltérésekre 250 ms toleranciát engedünk; a `host.started` jelölőnek a mért kérés kezdete után kell lennie.

## A jelentés megnyitása tableten is

Nem kell a terminál szövegét kijelölni. A fájlt nyisd meg az editorban:

```sh
cloudshell edit .local/gcp/cold-start/report.md
```

Az olvasható jelentés mellett a `.local/gcp/cold-start/report.json` csatolható további elemzéshez. A `snapshot.json` csak a fenti szűkített technikai pillanatképet tartalmazza. Ezek a fájlok figyelmen kívül hagyott helyi könyvtárban maradnak, nem kerülnek Gitbe. A következő mérés a legutóbbi jelentést felülírja; megőrzéshez töltsd le előtte.

A jelentés a platform/proxy eseményeket és az API belső fázisait külön mutatja. A beágyazott fázisok időtartama átfed, nem adható össze. A CPU-idő folyamat-szintű változás, a kumulatív allokáció pedig nem egyidejű RAM-fogyasztás. A nulla minimumra állítás és a szolgáltatási cím mérése nem reprodukálja a Firebase Hosting teljes kérési útját vagy a jelenlegi böngésző 20 másodperces timeoutját.

## Korlátok és visszaállítás

A Firebase `pinTag` egy konkrét revízióra rögzíti a weboldalt. A csak címke miatt aktív, normál forgalmat nem kapó más revíziókat a szolgáltatás nullára állítása nem feltétlenül állítja le. Ez a script ezért a közvetlen szolgáltatási cím ellenőrzött, 100%-os célrevízióját méri, a többi címet és címkét megőrzi. Ha a weboldal másik revízióra van rögzítve, ez külön, későbbi útvonalmérés.

A Ctrl+C, SIGTERM és SIGHUP megszakítást kezeljük, és megkíséreljük a visszaállítást. A Cloud Shell kényszerített leállítása, `kill -9`, hálózati vagy jogosultsági hiba mellett nincs szoftveres garancia a takarításra. Ha a jelentés szerint a visszaállítás nem igazolt, az eredeti normál skálázás helyreállítására szolgáló egyetlen parancs:

```sh
gcloud run services update otthonra-api-dev --project=ingatlan-513620 --region=europe-west1 --scaling=auto --min=0 --max=2
```

A diagnosztikai kód eltávolításához a szokásos **Deploy Google Cloud test** folyamatot a `main` ágról lehet lefuttatni. Ezzel visszakerül a normál backend és a hozzá illő Hosting-verzió; a diagnosztikai ágat továbbra sem kell mergelni. Ez ismét új TEST-telepítés, így az adat-visszaállítás szokásos szabálya érvényes.
