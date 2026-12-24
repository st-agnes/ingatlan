# Adatbázis-előkészítés telepítéskor

A Google Cloud teszttelepítés a sémafrissítéseket, katalógusimportokat, régi adatok kiegészítését és a tesztadatok létrehozását az új API kiadása előtt végzi el. Az új Cloud Run-példányok indulásakor ezek nem ismétlődnek meg.

## A telepítés menete

1. Elkészül a digesttel rögzített API-kép és az új szolgáltatás tervezett revízióazonosítója.
2. A telepítő ugyanezzel a képpel lefuttatja az `otthonra-initialize-dev` Cloud Run Jobot. Egy feladat fut, egyidejűsége 1, automatikus újrapróbálkozása 0; időkerete 900 másodperc, memóriája 1 GiB.
3. Az inicializáló módban futó API elindítja a képbe csomagolt, rögzített 2.26.3 Cloud SQL Auth Proxyt. A kapcsolat ugyanazon szolgáltatásfiókkal, helyi TCP-n és a proxy távoli IAM/TLS-védelmével működik. A folyamat végén a proxy is leáll.
4. Egy adatbázisszintű zárolás alatt lefut a séma, a városrész- és településhatárok, a földrajzi keresőtáblák, az utcák és címkapcsolatok előkészítése. A tesztkörnyezetben ezután elkészülnek a tesztadatok és a történeti értesítések.
5. Csak az összes lépés után kerül be a befejezést igazoló rekord a `__OtthonraDeploymentInitializations` táblába. A rekord a tervezett revízióhoz, képhez és az alkalmazás inicializálási szerződéséhez tartozik.
6. A telepítő ellenőrzi a konkrét Job-végrehajtás sikerét, majd frissíti az API-szolgáltatást és a Hostingot. Az ellenőrzés mindkét útvonalon a várt telepítés azonosítóját is megköveteli.

Az inicializáló hibája megállítja a kiadást az API-szolgáltatás és a Hosting átállítása előtt. Az addig elvégzett adatbázis-módosításokat ez nem vonja vissza automatikusan: a sémafrissítések ismételhetők, a tesztadatok visszaállítása pedig a tesztkörnyezet engedélyezett működése.

## Mi marad példányinduláskor?

A kiszolgáló `Database:InitializationMode=deployment` módban rövid, csak olvasó ellenőrzést végez. Az adott telepítéshez tartozó elkészült rekordnak és a szükséges adatverzióknak egyezniük kell. Hiányzó vagy eltérő állapotnál a példány nem válik késszé; nem indít helyreállító importot vagy tesztadatfeltöltést.

A `/api/health` nem épít Entity Framework-modellt, nem számolja végig az utcákat és nem tölti be az utcaindexet. A válasz a lefordított katalógus-metaadatokat és az ellenőrzött telepítési állapotot tartalmazza. A normál üzleti kérésekhez szükséges folyamaton belüli adatszerkezetek betöltése továbbra is az adott API-példány feladata; az inicializáló külön folyamatának memóriája nem adható át neki.

A hitelesített Cloud Scheduler-konfigurációval futó API nem indít külön, minden új példánynál azonnal végigfutó visszatérítési munkást. Az óránkénti Scheduler és a felhasználói kérésekhez kötött visszatérítés megmarad.

## Ismétlés és párhuzamosság

Az inicializáló és az API ugyanazt az előre megadott telepítési azonosítót használja; a Job nem támaszkodik a szolgáltatások számára biztosított `K_REVISION` környezeti változóra. Azonos elkészült telepítés ismétlése megőrzi a közben végzett tesztelést. Egy új teszttelepítés egyszer állítja vissza a példakészletet. Egy korábbi elkészült telepítés újraindítása nem törli az újabb tesztállapotot.

A teljes előkészítés közös adatbáziszára külön indított Job-végrehajtások között is érvényes. Egy még nem alkalmazott, az utolsó elkészült telepítésnél korábbi időpontú inicializálási kérés elutasításra kerül. Az elkészült rekordok és a tesztfeltöltések előzményei megmaradnak.

## R2-képek takarítása a TEST visszaállításakor

Bekapcsolt R2 mellett az új, tesztadat-visszaállítással járó TEST telepítés az előző képfeltöltéseket is eltávolítja. A SQL-reset tranzakciója az ismert képek azonosítóit a tartós `__PropertyPhotoGarbage` sorban megőrzi, és a `__OtthonraTestPhotoCleanup` táblában rögzíti az aktuális revíziót, a takarítás időhatárát és a függőben levő állapotot. Ez a két natív tábla túléli a tesztadatok törlését.

Az inicializáló a tranzakció után, a visszaállítás zárolását megtartva megvárja az R2-takarítást. Legfeljebb 1000 objektumos lapokban listázza a `property-photos/` előtagot, és kötegelt kérésekkel törli a szabályos képazonosító alatti `gallery.webp`, `thumb.webp` és `preview.jpg` fájlokat. Így a korábbi visszaállítások során SQL-azonosító nélkül maradt képek is eltűnnek. Más prefix, ismeretlen fájlnév vagy a visszaállítás időhatárát követő feltöltés nem törlődik. A szolgáltató másodperc pontosságú időbélyege miatt az időhatár másodpercében készült fájlokat is megőrzi ez a kör.

Ez a teljes prefixet érintő takarítás csak kifejezetten `Deployment:Environment=test`, engedélyezett tesztadat-visszaállítás és `-dev` végű tárolónév esetén hívható. Az éles telepítés nem futtatja. Ugyanannak a sikeres revíziónak az ismétlése és egy régebbi, már alkalmazott revízió indítása sem töröl újra képeket. Félbeszakított takarításnál ugyanaz a revízió az eredeti időhatárral folytatható; nem állítja vissza újra a közben létrehozott SQL-adatokat.

R2-hiba, hibás válasz vagy akár HTTP 200 válaszon belüli egyedi törlési hiba esetén a függő jelölés megmarad, és **nem készül sikeres telepítési bizonylat**. Az API és a Hosting átállítása megáll. R2 nélküli, képek nélküli új teszttelepítés továbbra is működik. Ismert képek vagy korábbi törlési sor mellett az R2-hozzáférés kikapcsolása nem kerülheti meg a függő feladatot; az eredeti hozzáféréssel ismételt inicializálás folytatja. Ha nincs konfigurált R2 és ismert SQL-képsor sem, a tároló nem vizsgálható: az esetleges régi, ismeretlen maradványokat a következő R2-vel végzett új teszttelepítés gyűjti össze.

A generációs törlési sort az azonnali takarítás után is megőrizzük: egy régi példányon már megkezdett feltöltés még befejezheti a PUT-kérését. A meglévő feldolgozó öt perc után újra törli az ilyen képek mindhárom változatát, és csak siker után veszi ki a sort. Emiatt nincs ötperces várakozás a deployban, és az éppen folyamatban lévő régi feltöltésből sem marad tartósan árva fájl. Új kulcs, tároló vagy cloud erőforrás nem kell; az inicializáló a meglévő, objektumolvasásra és -írásra jogosult R2-kulcsokat használja.

A normál alkalmazásbeli képtörlés ettől különböző: a hirdetés mentése azonnal leveszi a képet a hirdetésről, de a feltöltés hét napos átmeneti megőrzést kap; ezután a takarító az R2-ből is törli mindhárom képváltozatot. A fizetett képhely lejáratakor a kép nyilvánosan azonnal elrejtődik, a tulajdonosnak 14 napig újravásárolható marad, majd a takarító további hét nap hozzáadása nélkül végleg eltávolítja. Hálózati hiba esetén a SQL-törlési állapot megmarad, és a következő feldolgozás újrapróbálja. A meglévő ütemezett feldolgozás miatt a fizikai törlés a határidő utáni sikeres futáskor történik.

## Meglévő Google Cloud-környezet frissítése

Az új Jobot és a hozzá tartozó jogosultságot egyszer a projektet kezelő fiókkal kell előkészíteni. A normál GitHub-deploy identitása ezután csak ezt a név és tulajdonosi címkék alapján ellenőrzött Jobot módosíthatja és futtathatja. Nem kap projektszintű Job-létrehozási jogot.

A frissített kód letöltése után a már ismert Cloud Shell-mappában futtasd:

```sh
cd ~/ingatlan-cloud-test && bash scripts/gcp/bootstrap-dev.sh --project ingatlan-513620
```

Ezután a szokásos **Deploy Google Cloud test** workflow használható. A `GCP_DEV_CONFIG` formátuma nem változik, és új API-kulcs vagy secret-tartalom nem szükséges. A bootstrap nem futtatja az inicializáló helyőrzőjét; a tényleges munkát a telepítő csak az új kép beállítása után indítja.

A Job tárolt konfigurációja nem tart fenn folyamatosan futó példányt. A végrehajtás erőforrás-használata számlázódik, a Cloud Run Jobs legalább egyperces elszámolásával. A Cloud SQL meglévő folyamatos díja változatlan.

## Fejlesztés és ellenőrzés

A helyi fejlesztői környezet meglévő automatikus inicializálása megmarad. A telepítési módot külön teszteljük: konfiguráció- és verzióhibák, sikertelen előkészítés, párhuzamos futások, ismétlés, régi telepítések, valamint csak SELECT-joggal induló API is szerepel a MySQL 8.4 ellenőrzéseiben. A Google Cloud saját jogosultságait és hálózati útvonalát a tényleges tesztdeploy ellenőrzi.

Az indulás várhatóan rövidebb lesz, de az új teljes Cloud Run-időt külön mérésből kell megállapítani.

## Egyszerűsített helyszínséma

A `20261129-single-source-location-storage` migráció a régi érvényes koordinátákat átemeli a kötelező, térben indexelt `Properties.Position` oszlopba. A kapcsolati JSON-listákat — a keresett helyek sorrendjével együtt — indexelt kapcsolótáblákba viszi, majd megszünteti a régi koordináta-/JSON-oszlopokat, elavult mezőket és a felesleges SQL-katalógusokat. A poligonok egyetlen tárolási helye `MatchingLocationAreas`.

A külön `20261130-derived-neighborhood-names` sémafrissítés ezután eltávolítja a megjelenítési nevet tároló, redundáns `Properties.Neighborhood` oszlopot. Új adatbázisban ez az oszlop eleve nem jön létre. Meglévő adatbázisnál a kapcsolati azonosítók megőrzése után, a telepítés inicializáló lépésében történik a törlés; ismétléskor a már hiányzó oszlopot kihagyja. A verziójelölés csak a sikeres törlés vagy az oszlop igazolt hiánya után készül el. Ha a folyamat a MySQL DDL implicit commitja után áll le, ugyanaz az előkészítés biztonságosan újrafuttatható. Ez a lépés nem módosít alkalmazássorokat, `Position` pontokat, kanonikus kapcsolatokat, megőrzött bizonylatokat vagy `sourceJson` pillanatképeket.

A kiszolgáló ugyanabban a rövid, csak olvasó ellenőrzésben mindkét helyszínséma-verziót megköveteli. A helyszínséma bevezetésekor az inicializálási szerződés verziója `20261130-deployment-initialization-v3-derived-neighborhood-names` volt; a korábbi képpel készült bizonylat nem igazolja az új séma előkészítését. Üzleti kérésenként nincs oszlopellenőrzés vagy migráció. A városrésznév a már betöltött kapcsolatokból és a memóriabeli katalógusból származik.

Koordinátára nem konvertálható régi rekordoknál az explicit, tesztadatfeltöltést engedélyező TEST környezet eldobhatja az alkalmazásadatokat és újratölti az ellenőrzött példakészletet. A törlés és az újratöltési kötelezettség jelölése egy tranzakció; az újratöltés sikeréig a jelölés megmarad. A régi seedelőzmények nem vesznek el. Normál produkcióban ilyen állapotnál a migráció adateldobás helyett javítást kérő hibával megáll.

Ez oszlopokat és táblákat eltávolító migráció. Az első frissítés közben a régi API-revízió már nem kompatibilis a megváltozott sémával; a tesztoldalon a váltás alatt átmeneti hiba lehetséges. Visszaállításhoz nem elég egy régi API-képet kiválasztani. Új kulcs, bootstrap vagy cloud erőforrás ehhez a változtatáshoz nem szükséges.


## Üzenetek olvasási állapota

A `20261212-conversation-message-read-state` sémafrissítés egy nullable `Messages.ReadAt` időbélyeget és a beszélgetés szerinti olvasatlanszámoláshoz szükséges indexet adja hozzá. A meglévő üzenetek, párosítások és értesítések megmaradnak. Korábbi olvasásról nincs megbízható adat, ezért a régi beérkező üzenetek kezdetben olvasatlannak számítanak. A saját elküldött üzenetek nem növelik az olvasatlanszámot.

A migráció a szokásos, ismételhető telepítési inicializálóban fut. Az aktuális inicializálási szerződés `20261214-deployment-initialization-v9-photo-terms`; a kiszolgáló a hozzá tartozó sémajelölést ugyanabban a rövid, csak olvasó indulási ellenőrzésben követeli meg. Új API-kulcs, secret, bootstrap vagy cloud erőforrás nem szükséges; a normál tesztdeploy előkészíti az új oszlopot.

Csak a jogosult résztvevő által ténylegesen megnyitott beszélgetésben megjelenített, beérkező üzenetazonosítók kapnak olvasási időbélyeget. Az egyszerre érkező új üzenetek kimaradnak ebből a nyugtázásból, ha még nem jelentek meg. A művelet ismételhető, más beszélgetést és az értesítések külön olvasási állapotát nem módosítja.

A `20261212-profile-activity-and-match-views` frissítés a `Matches.SellerSeenAt` és `Matches.BuyerSeenAt` nullable időbélyegeket, valamint a profilonkénti új párosításokhoz szükséges összetett indexeket hozza létre. A két fél egymástól függetlenül látja és nyugtázza a párosítást; csak a ténylegesen megjelenített párosítások explicit azonosítói nyugtázhatók. Ismeretlen korábbi megtekintéshez nem írunk kitalált időpontot. A frissítés adatvesztés nélküli és ismételhető; a normál deploy futtatja, a kiszolgáló induláskor csak a jelölését ellenőrzi.

A v8 szerződés a `20261213-profile-activity-statistics` frissítést is megköveteli. Ez a `Decisions.RecipientSeenAt` nullable első megtekintési időpontot és a keresések tényleges megjelenéseit tároló `SearchImpressions` táblát, valamint a kapcsolódó indexeket készíti elő. A korábbi kérelmek kezdetben nem látottnak számítanak; csak a valóban megjelenített kérelmek explicit nyugtázása tölti ki az időpontot. A keresésenként és megtekintő felhasználónként egyedi megjelenések mérése a frissítéstől indul, a korábbi kedvelésekből nem következtetünk megjelenésre. A frissítés megőrzi a meglévő döntéseket, párosításokat, üzeneteket és értesítéseket.

A görgetős párosításlista két további, profilon belüli `CreatedAt, Id` rendezést támogató indexét is a telepítési inicializáló készíti elő. Nincs új tábla vagy megkettőzött lejárati dátum: a kérelmek határideje a változatlan létrehozási időpontból számított 14 nap. A visszatérítéshez a határidőig meg nem tekintett és meg nem válaszolt kérelmek jogosultak. A lejárat előtti figyelmeztetéseket a meglévő óránkénti ütemezés és kiegészítő háttérfeldolgozás küldi, a határidőt megelőző 24 órás időablakban. A szokásos deploy előkészíti az indexeket; új API-kulcs vagy Cloud-erőforrás nem szükséges.


## Határozott idejű fényképhelyek

A v9 szerződés a `20261214-expiring-photo-slots` jelölést követeli meg. A `Properties.ImagesJson` marad az egyetlen rendezett képlista; a `Properties.PhotoSlotsJson` csak a fizetett helyek azonosítóját, hozzárendelt képét és lejáratát tárolja. A `Properties.PhotoWorkAt` indexelt következő feldolgozási időpont, így a lejáratokhoz nem kell az összes ingatlant átolvasni. A korábbi tartós `Properties.PhotoCapacity` oszlop adatai hat hónapos helyekké alakulnak, majd az oszlop megszűnik. Az átalakítás ismétlése nem indítja újra az érvényességi időt és nem von le kreditet.

A `PhotoRenewalReceipts` a tulajdonoshoz és egyedi kérésazonosítóhoz kötött újravásárlási nyugta. A kreditnapló, a hely érvényesítése és a nyugta egy tranzakcióban készül, a tulajdonos és az ingatlan zárolásával. A lejárati értesítés, a 14 napos türelmi idő és a fájltakarítás a meglévő feldolgozást használja. A nyilvános válaszok a lejáratot közvetlenül figyelembe veszik; nem várják meg a háttérfeldolgozót. A kiszolgáló induláskor továbbra is csak a rövid, olvasási készültségellenőrzést végzi.
